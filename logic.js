// Pure budgeting logic: month math, totals, payoff math and recommendations.
// No DOM access here so it can be tested on its own.

export const TYPES = {
  credit: { label: 'Credit card', short: 'Card', debt: true },
  bnpl: { label: 'Pay later', short: 'Pay later', debt: true },
  loan: { label: 'Loan', short: 'Loan', debt: true },
  housing: { label: 'Housing', short: 'Housing', debt: false },
  bill: { label: 'Bill', short: 'Bill', debt: false },
  subscription: { label: 'Subscription', short: 'Sub', debt: false },
  savings: { label: 'Savings', short: 'Savings', debt: false },
  roth: { label: 'Roth IRA', short: 'Roth IRA', debt: false },
  other: { label: 'Other', short: 'Other', debt: false },
};

export const HAS_BALANCE = ['credit', 'loan'];

// Money you set aside rather than owe: optional, so never flagged as due or overdue.
export const OPTIONAL = ['roth', 'savings'];

// Interest a savings balance earns in a month at a given APY (APY already includes compounding).
export function monthlyInterest(balance, apy) {
  if (!(balance > 0) || !(apy > 0)) return 0;
  return Math.round(balance * (Math.pow(1 + apy / 100, 1 / 12) - 1) * 100) / 100;
}

/* ---------- Roth IRA ---------- */

// IRS yearly IRA contribution limit and age 50+ catch-up, by tax year.
// Add each new year when the IRS announces it (usually in November).
export const IRA_LIMITS = {
  2024: [7000, 1000],
  2025: [7000, 1000],
  2026: [7500, 1100],
  2027: [7500, 1100],
};

function iraLimits(year) {
  const years = Object.keys(IRA_LIMITS).map(Number);
  const y = Math.min(Math.max(year, Math.min(...years)), Math.max(...years));
  return IRA_LIMITS[IRA_LIMITS[year] ? year : y];
}

// Yearly limit for one person. `override` replaces the base limit when set.
export function rothLimit(year, catchUp = false, override = null) {
  const [base, extra] = iraLimits(Number(year));
  return (override > 0 ? override : base) + (catchUp ? extra : 0);
}

const yearMonths = (year) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);

// Planned contributions for a calendar year: scheduled months plus other contributions entered for that year.
export function rothYear(e, year, override = null) {
  const active = yearMonths(year).filter((m) => isActive(e, m)).length;
  const extra = Number(e.extra?.[year]) || 0;
  return {
    total: round2(active * e.payment + extra),
    months: active,
    limit: rothLimit(year, e.catchUp, override),
  };
}

// Monthly amount needed from month m through December to reach the limit.
export function rothToMax(e, m, override = null) {
  const year = Number(m.slice(0, 4));
  const months = yearMonths(year);
  const idx = months.indexOf(m);
  const before = months.slice(0, idx).filter((k) => isActive(e, k)).length * e.payment
    + (Number(e.extra?.[year]) || 0);
  const limit = rothLimit(year, e.catchUp, override);
  const monthsLeft = 12 - idx;
  return { perMonth: Math.max(0, (limit - before) / monthsLeft), monthsLeft, limit };
}

/* ---------- sorting ---------- */

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
const byDue = (a, b) => (a.dueDay || 99) - (b.dueDay || 99) || b.payment - a.payment || byName(a, b);

export const SORTS = {
  due: { label: 'Due date', cmp: byDue },
  'amount-desc': { label: 'Highest amount', cmp: (a, b) => b.payment - a.payment || byName(a, b) },
  'amount-asc': { label: 'Lowest amount', cmp: (a, b) => a.payment - b.payment || byName(a, b) },
  name: { label: 'Name, A to Z', cmp: byName },
  type: {
    label: 'Type',
    cmp: (a, b) => Object.keys(TYPES).indexOf(a.type) - Object.keys(TYPES).indexOf(b.type) || byDue(a, b),
  },
};

// With the budget starting on payday (startDay), bills due before payday sort last,
// since they fall in the next calendar month.
export function sortExpenses(list, key = 'due', paidMap = {}, paidLast = true, startDay = 1) {
  const cmp = (SORTS[key] || SORTS.due).cmp;
  const rank = (e) => (paidLast && paidMap[e.id] ? 1 : 0);
  const when = (e) => (startDay > 1 && e.dueDay && e.dueDay < startDay ? { ...e, dueDay: e.dueDay + 31 } : e);
  return [...list].sort((a, b) => rank(a) - rank(b) || cmp(when(a), when(b)));
}

/* ---------- months ---------- */

export const monthKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

const parts = (key) => key.split('-').map(Number);

export function addMonths(key, n) {
  const [y, m] = parts(key);
  return monthKey(new Date(y, m - 1 + n, 1));
}

// Number of months from a to b (positive when b is later).
export function monthDiff(a, b) {
  const [ay, am] = parts(a);
  const [by, bm] = parts(b);
  return (by - ay) * 12 + (bm - am);
}

export function monthLabel(key, short = false) {
  const [y, m] = parts(key);
  return new Date(y, m - 1, 1).toLocaleDateString(undefined, {
    month: short ? 'short' : 'long',
    year: 'numeric',
  });
}

export function daysInMonth(key) {
  const [y, m] = parts(key);
  return new Date(y, m, 0).getDate();
}

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/* ---------- budget months that start on payday ---------- */

// Dates are 'YYYY-MM-DD' strings. Day math runs in UTC so clock changes never shift a day.
const DAY = 864e5;
const pad2 = (n) => String(n).padStart(2, '0');
export const isoDate = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const utcOf = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const isoOfUTC = (t) => {
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
};
export const addDays = (iso, n) => isoOfUTC(utcOf(iso) + n * DAY);
export const daysBetween = (a, b) => Math.round((utcOf(b) - utcOf(a)) / DAY);
const asIso = (date) => (typeof date === 'string' ? date : isoDate(date));

// Paydays (day numbers) in calendar month m for a pay schedule, before any weekend move.
export function paydays(schedule, m) {
  if (!schedule) return [];
  const dim = daysInMonth(m);
  if (schedule.kind === 'semimonthly') {
    return [...new Set((schedule.days || []).map((d) => Math.min(Math.max(1, Number(d) || 1), dim)))].sort((a, b) => a - b);
  }
  if (schedule.kind === 'monthly') return [Math.min(Math.max(1, Number(schedule.days?.[0]) || 1), dim)];
  if ((schedule.kind === 'biweekly' || schedule.kind === 'weekly') && /^\d{4}-\d{2}-\d{2}$/.test(schedule.anchor || '')) {
    const step = schedule.kind === 'weekly' ? 7 : 14;
    const anchor = utcOf(schedule.anchor);
    const first = utcOf(`${m}-01`);
    const last = utcOf(`${m}-${pad2(dim)}`);
    let k = Math.ceil((first - anchor) / (step * DAY));
    const out = [];
    for (let t = anchor + k * step * DAY; t <= last; k += 1, t = anchor + k * step * DAY) {
      out.push(new Date(t).getUTCDate());
    }
    return out;
  }
  return [];
}

// A payday on a Saturday or Sunday moves to the Friday before or the Monday after, when set.
export function shiftForWeekend(iso, rule) {
  if (rule !== 'before' && rule !== 'after') return iso;
  const dow = new Date(utcOf(iso)).getUTCDay();
  if (dow === 6) return addDays(iso, rule === 'before' ? -1 : 2);
  if (dow === 0) return addDays(iso, rule === 'before' ? -2 : 1);
  return iso;
}

const fixedDays = (p) => p && (p.kind === 'monthly' || p.kind === 'semimonthly');

// Day of the month each budget month starts on. With a monthly or twice-a-month pay schedule
// and "Start my budget on payday" on, that is the first payday of the month. Otherwise the 1st.
export function budgetStartDay(state) {
  const p = state && state.paySchedule;
  if (!p || !p.startBudget || !fixedDays(p)) return 1;
  const days = (p.days || []).map(Number).filter((d) => d >= 1 && d <= 31);
  return days.length ? Math.min(...days) : 1;
}

function startOf(state, m) {
  const S = budgetStartDay(state);
  const p = state && state.paySchedule;
  // A payday on the 1st still moves for weekends, so only skip this without a payday start.
  if (!p || !p.startBudget || !fixedDays(p)) return `${m}-01`;
  return shiftForWeekend(`${m}-${pad2(Math.min(S, daysInMonth(m)))}`, p.weekend);
}

// The dates budget month m covers: from its first payday to the day before next month's.
// Without a payday start it is the calendar month.
export function periodRange(state, m) {
  const start = startOf(state, m);
  const end = addDays(startOf(state, addMonths(m, 1)), -1);
  return { start, end, days: daysBetween(start, end) + 1 };
}

// The budget month a date falls in.
export function periodOf(state, date = new Date()) {
  const iso = asIso(date);
  let m = iso.slice(0, 7);
  for (let i = 0; i < 3; i += 1) {
    const r = periodRange(state, m);
    if (iso < r.start) m = addMonths(m, -1);
    else if (iso > r.end) m = addMonths(m, 1);
    else break;
  }
  return m;
}

// The calendar month of the bill that falls in budget month m. A bill due before the budget
// starts (rent on the 1st when pay comes on the 5th) is paid from the paycheck before it,
// so it belongs to the budget month before its own.
export function billMonth(state, e, m) {
  const S = budgetStartDay(state);
  return S > 1 && e.dueDay && e.dueDay < S ? addMonths(m, 1) : m;
}

// The date a bill comes due within budget month m, or null when it has no due day.
export function dueDate(state, e, m) {
  if (!e.dueDay) return null;
  const bm = billMonth(state, e, m);
  return `${bm}-${pad2(Math.min(e.dueDay, daysInMonth(bm)))}`;
}

// Whether a bill in budget month m is marked paid. Paid marks are saved under the bill's own month.
export const isPaidIn = (state, e, m) => !!(state.paid && state.paid[billMonth(state, e, m)] || {})[e.id];

// Bills that come due during budget month m but belong to the budget month next to it. A payday
// moved for a weekend leaves a few: paid on Fri, Dec 4 instead of the 5th, a bill due on the 4th
// is still November's to pay, yet December has already started. Each is { e, due, month }.
export function crossingBills(state, m) {
  const r = periodRange(state, m);
  return [addMonths(m, -1), addMonths(m, 1)].flatMap((month) => (state.expenses || [])
    .filter((e) => e.dueDay && isActive(e, billMonth(state, e, month)))
    .map((e) => ({ e, due: dueDate(state, e, month), month }))
    .filter(({ due }) => due >= r.start && due <= r.end));
}

// Payday dates that land in budget month m, moved for weekends when set.
export function paydayDates(state, m, schedule = state && state.paySchedule) {
  if (!schedule) return [];
  const r = periodRange(state, m);
  const move = fixedDays(schedule) ? schedule.weekend : null;
  const out = new Set();
  for (const k of [addMonths(m, -1), m, addMonths(m, 1)]) {
    for (const d of paydays(schedule, k)) {
      const iso = shiftForWeekend(`${k}-${pad2(d)}`, move);
      if (iso >= r.start && iso <= r.end) out.add(iso);
    }
  }
  return [...out].sort();
}

// With "Ask me on payday" on, budget month m's budget is the paychecks that land in it:
// the amount entered for each payday, or until then an estimate from the paycheck before it.
// Before any paycheck is entered, the estimate is the usual take-home amount, or the
// monthly budget split across the paydays. With hours tracking on, a payday whose time
// cards closed before today is estimated from the hours logged on them instead.
export function payBudget(state, m, today = new Date()) {
  const sch = state && state.paySchedule;
  if (!sch || !sch.ask) return null;
  const dates = paydayDates(state, m, sch);
  const got = state.paychecks || {};
  const entered = Object.keys(got).filter((k) => Number.isFinite(Number(got[k]))).sort();
  const fallback = getBudget(state.budgets || {}, m).amount;
  const share = workOn(state) ? takeHomeShare(state) : null;
  const checks = dates.map((date) => {
    if (got[date] != null && Number.isFinite(Number(got[date]))) return { date, amount: round2(Number(got[date])), entered: true };
    // Once the time cards a payday pays have closed, the hours logged on them make the estimate.
    if (share) {
      const h = hoursPay(state, date, today, share);
      if (h && h.cards.length && !h.open && h.hours > 0 && h.net > 0) {
        return { date, amount: h.net, entered: false, estimate: true, fromHours: true, hours: h.hours };
      }
    }
    const before = entered.filter((k) => k < date).pop();
    let est = null;
    if (before) est = Number(got[before]);
    else if (sch.amount > 0) est = Number(sch.amount);
    else if (fallback > 0) est = fallback / dates.length;
    return { date, amount: round2(est || 0), entered: false, estimate: est != null };
  });
  return { amount: round2(checks.reduce((t, c) => t + c.amount, 0)), checks };
}

/* ---------- hours worked ---------- */

// With hours tracking on, state.work is { rate, close, tax } and state.hours maps a date
// ('YYYY-MM-DD') to the hours worked that day. A time card runs from the day after one
// close day to the next close day (the 16th to the 15th with close 15), and it is paid on
// the first payday after it closes. tax is the percent taken out, or null to learn it
// from the paychecks entered on payday.

export const workOn = (state) => !!(state && state.work && Number(state.work.rate) > 0);

const closeDay = (work) => Math.min(31, Math.max(1, Math.round(Number(work && work.close)) || 15));
const closeOf = (work, m) => `${m}-${pad2(Math.min(closeDay(work), daysInMonth(m)))}`;

// The time card a date falls in: { start, end }.
export function timeCard(work, date) {
  const iso = asIso(date);
  let m = iso.slice(0, 7);
  if (iso > closeOf(work, m)) m = addMonths(m, 1);
  return { start: addDays(closeOf(work, addMonths(m, -1)), 1), end: closeOf(work, m) };
}

export const cardBefore = (work, card) => timeCard(work, addDays(card.start, -1));
export const cardAfter = (work, card) => timeCard(work, addDays(card.end, 1));

// The first payday after a date, moved for weekends when set. null without a pay schedule.
export function paydayAfter(schedule, iso) {
  if (!schedule) return null;
  const move = fixedDays(schedule) ? schedule.weekend : null;
  let best = null;
  for (let i = 0; i < 3; i += 1) {
    const k = addMonths(iso.slice(0, 7), i);
    for (const d of paydays(schedule, k)) {
      const p = shiftForWeekend(`${k}-${pad2(d)}`, move);
      if (p > iso && (!best || p < best)) best = p;
    }
    if (best) return best;
  }
  return best;
}

// The time cards paid on a payday: those whose first payday after closing is that day.
export function cardsPaidOn(state, payday) {
  const work = state.work;
  const out = [];
  let c = timeCard(work, addDays(payday, -1));
  for (let i = 0; i < 6; i += 1) {
    if (c.end < payday) {
      const p = paydayAfter(state.paySchedule, c.end);
      if (p === payday) out.unshift(c);
      else if (p && p < payday) break;
    }
    c = cardBefore(work, c);
  }
  return out;
}

// The days with hours in a time card, in date order.
export function hoursIn(state, card) {
  const h = state.hours || {};
  return Object.keys(h)
    .filter((d) => d >= card.start && d <= card.end && Number(h[d]) > 0)
    .sort()
    .map((date) => ({ date, hours: Number(h[date]) }));
}

const hoursOf = (days) => Math.round(days.reduce((t, d) => t + d.hours, 0) * 100) / 100;

// The share of pay that is left after taxes and deductions: { keep, pct, from, date }.
// A percent that was set wins. Otherwise it is learned from the latest paycheck entered
// for a payday whose time cards have hours. null when neither is known.
export function takeHomeShare(state) {
  const work = state.work || {};
  const set = Number(work.tax);
  if (work.tax != null && work.tax !== '' && set >= 0 && set < 100) return { keep: 1 - set / 100, pct: set, from: 'set' };
  const rate = Number(work.rate);
  if (!(rate > 0) || !state.paySchedule) return null;
  const got = state.paychecks || {};
  const dates = Object.keys(got).filter((k) => Number(got[k]) > 0).sort().reverse();
  for (const date of dates.slice(0, 12)) {
    const gross = hoursOf(cardsPaidOn(state, date).flatMap((c) => hoursIn(state, c))) * rate;
    if (!(gross > 0)) continue;
    const keep = Number(got[date]) / gross;
    if (keep >= 0.3 && keep <= 1) return { keep, pct: Math.round((1 - keep) * 1000) / 10, from: 'paycheck', date };
  }
  return null;
}

// What the hours paid on a payday come to: the time cards, the days, the hours, the pay
// before taxes (gross) and the estimated take-home (net, null when the share is unknown).
// open is true while a card is still taking hours.
export function hoursPay(state, payday, today = new Date(), share = takeHomeShare(state)) {
  if (!workOn(state)) return null;
  const cards = cardsPaidOn(state, payday);
  const days = cards.flatMap((c) => hoursIn(state, c));
  const hours = hoursOf(days);
  const gross = Math.round(hours * Number(state.work.rate) * 100) / 100;
  return {
    payday,
    cards,
    days,
    hours,
    gross,
    net: share ? Math.round(gross * share.keep * 100) / 100 : null,
    open: cards.some((c) => c.end >= asIso(today)),
  };
}

// The next payday that pays a time card, with what it comes to. Today counts until its
// paycheck is entered.
export function nextHoursPay(state, today = new Date()) {
  if (!workOn(state) || !state.paySchedule) return null;
  const t = asIso(today);
  const got = state.paychecks || {};
  let p = paydayAfter(state.paySchedule, addDays(t, -1));
  for (let i = 0; p && i < 4; i += 1) {
    const paid = p === t && got[p] != null && Number.isFinite(Number(got[p]));
    if (!paid && cardsPaidOn(state, p).length) return hoursPay(state, p, today);
    p = paydayAfter(state.paySchedule, p);
  }
  return null;
}

// The time card a date falls in, with its hours, pay so far and the payday it is paid on.
export function cardPay(state, date = new Date(), share = takeHomeShare(state)) {
  if (!workOn(state)) return null;
  const card = timeCard(state.work, date);
  const days = hoursIn(state, card);
  const hours = hoursOf(days);
  const gross = Math.round(hours * Number(state.work.rate) * 100) / 100;
  return {
    card,
    days,
    hours,
    gross,
    net: share ? Math.round(gross * share.keep * 100) / 100 : null,
    payday: paydayAfter(state.paySchedule, card.end),
  };
}

// Paydays in the current budget month that have come and still need an amount.
export function paydaysToEnter(state, today = new Date()) {
  const pay = payBudget(state, periodOf(state, today), today);
  if (!pay) return [];
  const t = asIso(today);
  return pay.checks.filter((c) => !c.entered && c.date <= t);
}

/* ---------- expenses ---------- */

// A skipped month still lists the expense but leaves it out of that month's totals.
// For pay later plans a skipped month does not use up a payment, so the plan runs a month longer.
export const isSkipped = (e, m) => Array.isArray(e.skip) && e.skip.includes(m);

// Pay later payments counted in the months before m.
export function paymentsBefore(e, m) {
  const skips = (e.skip || []).filter((k) => monthDiff(e.start, k) >= 0 && monthDiff(k, m) > 0).length;
  return Math.max(0, monthDiff(e.start, m)) - skips;
}

// Whether the expense shows up in month m at all (counted or skipped).
export function isScheduled(e, m) {
  const since = monthDiff(e.start, m);
  if (since < 0) return false;
  if (e.end && monthDiff(e.end, m) > 0) return false;
  if (e.type === 'bnpl') return paymentsBefore(e, m) < (e.paymentsLeft || 1);
  if (isYearly(e)) return Number(m.slice(5)) === e.renewMonth;
  if (!e.recurring) return since === 0;
  return true;
}

// Subscriptions billed once a year count only in their renewal month.
export const isYearly = (e) => e.type === 'subscription' && e.billing === 'yearly' && e.renewMonth >= 1 && e.renewMonth <= 12;

// Month of the next renewal on or after month m.
export function nextRenewal(e, m) {
  return addMonths(m, (e.renewMonth - Number(m.slice(5)) + 12) % 12);
}

// Yearly subscriptions that exist in month m but renew in another month.
function upcomingYearly(state, m) {
  return state.expenses
    .filter((e) => isYearly(e) && monthDiff(e.start, m) >= 0 && !(e.end && monthDiff(e.end, m) > 0) && !isScheduled(e, billMonth(state, e, m)))
    .sort((a, b) => monthDiff(m, nextRenewal(a, m)) - monthDiff(m, nextRenewal(b, m)));
}

// Whether the expense counts toward month m's totals.
export const isActive = (e, m) => isScheduled(e, m) && !isSkipped(e, m);

// Payments left on a pay later plan as of month m, counting m's payment unless m is skipped.
export const bnplRemaining = (e, m) => (e.paymentsLeft || 1) - paymentsBefore(e, m);

// Month of the final pay later payment.
export function bnplEndMonth(e) {
  let left = e.paymentsLeft || 1;
  let k = e.start;
  for (let guard = 0; guard < 600; guard += 1) {
    if (!isSkipped(e, k)) {
      left -= 1;
      if (left <= 0) return k;
    }
    k = addMonths(k, 1);
  }
  return k;
}

// Budget for a month. Months without their own budget use the most recent earlier one.
export function getBudget(budgets, m) {
  if (budgets[m] != null) return { amount: budgets[m], from: m };
  const earlier = Object.keys(budgets)
    .filter((k) => monthDiff(k, m) > 0)
    .sort()
    .pop();
  return earlier ? { amount: budgets[earlier], from: earlier } : { amount: 0, from: null };
}

const sum = (list) => list.reduce((t, e) => t + (Number(e.payment) || 0), 0);
const round2 = (n) => Math.round(n * 100) / 100;

// Budget adjustments are one-time additions or subtractions for a single month.
export const adjustmentsFor = (state, m) => (state.adjustments && state.adjustments[m]) || [];

// Cash back a card earns in a month: its rate times the month's card spending,
// or times the payment when spending is not given (a card paid in full each month).
export function cashbackFor(e) {
  if (e.type !== 'credit' || !(e.cashback > 0)) return 0;
  const spend = e.cardSpend > 0 ? e.cardSpend : Number(e.payment) || 0;
  return round2((spend * e.cashback) / 100);
}

/* ---------- everyday spending ---------- */

export const DEFAULT_CATEGORIES = [
  { id: 'groceries', name: 'Groceries', limit: null },
  { id: 'dining', name: 'Dining', limit: null },
  { id: 'gas', name: 'Gas', limit: null },
  { id: 'shopping', name: 'Shopping', limit: null },
  { id: 'fun', name: 'Fun', limit: null },
  { id: 'other', name: 'Other', limit: null },
];

// Whether a purchase falls in budget month m.
const inRange = (p, r) => typeof p.date === 'string' && p.date >= r.start && p.date <= r.end;

// Purchases logged in budget month m, newest first.
export function purchasesIn(state, m) {
  const r = periodRange(state, m);
  return (state.purchases || [])
    .filter((p) => inRange(p, r))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.at || 0) - (a.at || 0));
}

// Spending per category in month m. Purchases whose category was removed count as Other.
export function categorySummary(state, m) {
  const cats = (state.categories && state.categories.length ? state.categories : DEFAULT_CATEGORIES);
  const known = new Set(cats.map((c) => c.id));
  const fallback = cats.find((c) => c.id === 'other') || cats[cats.length - 1];
  const totals = new Map(cats.map((c) => [c.id, { ...c, spent: 0, count: 0 }]));
  for (const p of purchasesIn(state, m)) {
    const row = totals.get(known.has(p.cat) ? p.cat : fallback.id);
    row.spent = round2(row.spent + (Number(p.amount) || 0));
    row.count += 1;
  }
  return [...totals.values()];
}

/* ---------- spending trends ---------- */

const monthOnly = (m) => {
  const [y, mo] = parts(m);
  return new Date(y, mo - 1, 1).toLocaleDateString(undefined, { month: 'long' });
};

// Spending per category in budget month m, counting only its first `through` days when given.
function spendingBy(state, m, through = null) {
  const cats = state.categories && state.categories.length ? state.categories : DEFAULT_CATEGORIES;
  const known = new Set(cats.map((c) => c.id));
  const fallback = (cats.find((c) => c.id === 'other') || cats[cats.length - 1]).id;
  const byCat = new Map(cats.map((c) => [c.id, 0]));
  const r = periodRange(state, m);
  const last = through != null ? addDays(r.start, through - 1) : r.end;
  let total = 0;
  for (const p of state.purchases || []) {
    if (!inRange(p, r) || p.date > last) continue;
    const id = known.has(p.cat) ? p.cat : fallback;
    const amt = Number(p.amount) || 0;
    byCat.set(id, byCat.get(id) + amt);
    total += amt;
  }
  return { cats, byCat, total: round2(total) };
}

const change = (now, before) => ({
  now: round2(now),
  before: round2(before),
  diff: round2(now - before),
  pct: before > 0 ? (now - before) / before : null,
});

// Spending in month m against the month before, by category. While m is the current month,
// both sides count only the days so far, so a half-finished month is compared fairly.
export function spendingTrend(state, m, today = new Date()) {
  const partial = m === periodOf(state, today);
  const day = partial ? daysBetween(periodRange(state, m).start, isoDate(today)) + 1 : null;
  const prev = addMonths(m, -1);
  const cur = spendingBy(state, m, day);
  const old = spendingBy(state, prev, day == null ? null : Math.min(day, periodRange(state, prev).days));
  const rows = cur.cats
    .map((c) => ({ id: c.id, name: c.name, limit: c.limit, ...change(cur.byCat.get(c.id) || 0, old.byCat.get(c.id) || 0) }))
    .filter((r) => r.now > 0 || r.before > 0)
    .sort((a, b) => b.now - a.now || b.before - a.before);
  return {
    month: m,
    prev,
    monthName: monthOnly(m),
    prevName: monthOnly(prev),
    partial,
    day,
    total: change(cur.total, old.total),
    rows,
  };
}

// Total spending for the n months ending with m. Leaves out months before Funds was in use.
export function spendingHistory(state, m, n = 6, today = new Date()) {
  const now = periodOf(state, today);
  const dates = (state.purchases || []).map((p) => p.date).filter((d) => typeof d === 'string').sort();
  const firsts = [
    ...Object.keys(state.budgets || {}),
    ...Object.keys(state.paychecks || {}).map((d) => periodOf(state, d)),
    ...(dates.length ? [periodOf(state, dates[0])] : []),
  ].sort();
  const first = firsts[0] || m;
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const k = addMonths(m, -i);
    if (monthDiff(first, k) < 0) continue;
    out.push({ month: k, total: spendingBy(state, k).total, partial: k === now });
  }
  return out;
}

// Budget and bills for month m, before any money carries in from the month before.
function monthCore(state, m) {
  const pay = payBudget(state, m);
  const base = pay ? { amount: pay.amount, from: pay.checks.some((c) => c.entered || c.estimate) ? m : null, pay } : getBudget(state.budgets, m);
  const adjust = round2(adjustmentsFor(state, m).reduce((t, a) => t + (Number(a.amount) || 0), 0));
  const items = state.expenses.filter((e) => isActive(e, billMonth(state, e, m)));
  // Cash back adds to the month's budget unless the card is set to leave it out.
  const rewards = round2(items.filter((e) => e.cashbackToBudget !== false).reduce((t, e) => t + cashbackFor(e), 0));
  return { base, adjust, rewards, items, own: round2(base.amount + adjust + rewards), total: round2(sum(items)) };
}

const spentIn = (state, m) => {
  const r = periodRange(state, m);
  return round2((state.purchases || []).reduce((t, p) => (inRange(p, r) ? t + (Number(p.amount) || 0) : t), 0));
};

/* ---------- month-end leftover ---------- */

// What happens to month m's leftover once the month is over:
// { to: 'next' } carries it (or the overspending) into the next month,
// { to: 'goal', goal, amount } moved that amount to a savings goal,
// { to: 'keep' } leaves it where it is. Null means nobody has chosen yet.
// With "Carry over" on in Settings, ended months nobody chose for carry over on their own.
export function rolloverChoice(state, m, now = periodOf(state)) {
  if (monthDiff(m, now) <= 0) return null;
  const own = state.rollovers && state.rollovers[m];
  if (own && ['next', 'goal', 'keep'].includes(own.to)) return own;
  const set = state.settings || {};
  if (set.rollover === 'carry' && (!set.rolloverFrom || monthDiff(set.rolloverFrom, m) >= 0)
    && monthCore(state, m).base.from) {
    return { to: 'next', auto: true };
  }
  return null;
}

// Money carried into month m from the months before it (negative when they ran over).
export function carryInto(state, m, now = periodOf(state)) {
  const chain = [];
  let k = addMonths(m, -1);
  for (let guard = 0; guard < 1200; guard += 1) {
    const c = rolloverChoice(state, k, now);
    if (!c || c.to !== 'next') break;
    chain.push(k);
    k = addMonths(k, -1);
  }
  let carry = 0;
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const c = monthCore(state, chain[i]);
    carry = round2(c.own + carry - c.total - spentIn(state, chain[i]));
  }
  return carry;
}

export function monthSummary(state, m, opts = {}) {
  const now = opts.now || periodOf(state);
  const core = monthCore(state, m);
  const carry = carryInto(state, m, now);
  const budget = {
    amount: round2(core.own + carry),
    base: core.base.amount,
    adjust: core.adjust,
    rewards: core.rewards,
    carry,
    from: core.base.from,
    pay: core.base.pay || null,
  };
  const { items, total } = core;
  const skipped = state.expenses.filter((e) => {
    const bm = billMonth(state, e, m);
    return isScheduled(e, bm) && isSkipped(e, bm);
  });
  // Paid marks for this budget month's bills, by id, each read from the bill's own month.
  const paidMap = {};
  for (const e of [...items, ...skipped]) if (isPaidIn(state, e, m)) paidMap[e.id] = true;
  const paid = round2(sum(items.filter((e) => paidMap[e.id])));
  const purchases = purchasesIn(state, m);
  const spent = round2(purchases.reduce((t, p) => t + (Number(p.amount) || 0), 0));
  // Money left after bills and everything logged, before anything moves out at month end.
  const leftover = round2(budget.amount - total - spent);
  const rollover = rolloverChoice(state, m, now);
  let moved = 0;
  if (rollover && rollover.to === 'next') moved = leftover;
  else if (rollover && rollover.to === 'goal') moved = round2(Number(rollover.amount) || 0);
  return {
    budget,
    items,
    skipped,
    upcoming: upcomingYearly(state, m),
    paidMap,
    total,
    paid,
    due: round2(total - paid),
    purchases,
    spent,
    committed: round2(total + spent),
    leftover,
    rollover,
    moved,
    // Money left after bills, everything logged so far, and anything moved out at month end.
    remaining: round2(leftover - moved),
  };
}

// Money left spread over the days left in budget month m, counting today.
// Past months have no days left; future months use every day.
export function dailyAllowance(remaining, m, today = new Date(), state = null) {
  const ahead = monthDiff(periodOf(state, today), m);
  if (ahead < 0) return null;
  const r = periodRange(state, m);
  const days = ahead === 0 ? daysBetween(isoDate(today), r.end) + 1 : r.days;
  if (days <= 0) return null;
  return { days, perDay: remaining > 0 ? Math.floor((remaining / days) * 100) / 100 : 0 };
}

/* ---------- chart timelines ---------- */

// Money left through month m, day by day. Each payment comes out on its due day;
// expenses without a due day come out at the start of the month.
export function monthTimeline(state, m, now = periodOf(state)) {
  const s = monthSummary(state, m, { now });
  const r = periodRange(state, m);
  const dim = r.days;
  const slot = (iso) => Math.min(Math.max(daysBetween(r.start, iso) + 1, 1), dim);
  const byDay = Array.from({ length: dim + 1 }, () => []);
  for (const e of s.items) byDay[e.dueDay ? slot(dueDate(state, e, m)) : 0].push(e);
  // Purchases come out on the day they were made.
  const buysByDay = Array.from({ length: dim + 1 }, () => []);
  for (const p of s.purchases) buysByDay[slot(p.date)].push(p);
  const start = round2(s.budget.amount - sum(byDay[0]));
  let left = start;
  const points = [];
  for (let d = 1; d <= dim; d += 1) {
    const bought = buysByDay[d].reduce((t, p) => t + (Number(p.amount) || 0), 0);
    // Money moved out at month end (carried over or sent to a goal) leaves on the last day.
    const moved = d === dim ? s.moved : 0;
    left = round2(left - sum(byDay[d]) - bought - moved);
    points.push({ day: d, date: addDays(r.start, d - 1), value: left, items: byDay[d], buys: buysByDay[d], bought: round2(bought), moved, rollover: moved ? s.rollover : null });
  }
  return { start, undated: byDay[0], points, range: r };
}

// Money left after expenses for n months starting at `from`.
export function monthsTimeline(state, from, n, now = periodOf(state)) {
  return Array.from({ length: n }, (_, i) => {
    const m = addMonths(from, i);
    const s = monthSummary(state, m, { now });
    return { month: m, value: s.remaining, total: s.total, budget: s.budget.amount };
  });
}

/* ---------- payoff math ---------- */

// Simulates monthly payments. Returns months to pay off and total interest.
export function payoff(balance, apr, payment) {
  const r = (Number(apr) || 0) / 1200;
  if (!(balance > 0)) return { months: 0, interest: 0 };
  if (!(payment > 0) || payment <= balance * r) return { months: Infinity, interest: Infinity };
  let b = balance;
  let interest = 0;
  let months = 0;
  while (b > 0.005 && months < 1200) {
    const i = b * r;
    interest += i;
    b = b + i - payment;
    months += 1;
  }
  return { months, interest: round2(interest) };
}

export function duration(months) {
  if (!isFinite(months)) return 'never at this rate';
  if (months < 12) return `${months} month${months === 1 ? '' : 's'}`;
  const y = Math.floor(months / 12);
  const mo = months % 12;
  return `${y} yr${y === 1 ? '' : 's'}${mo ? ` ${mo} mo` : ''}`;
}

export function moneyFormatter(currency = 'USD') {
  let f;
  try {
    f = new Intl.NumberFormat(undefined, { style: 'currency', currency });
  } catch {
    f = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' });
  }
  return (n) => f.format(Number(n) || 0);
}

const pct = (n) => `${Math.round(n * 100)}%`;
const floorTo5 = (n) => Math.floor(n / 5) * 5;
const names = (list) => {
  const n = list.map((e) => e.name);
  if (n.length <= 2) return n.join(' and ');
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
};

/* ---------- recommendations ---------- */

const LEVEL_ORDER = { alert: 0, warn: 1, tip: 2, good: 3 };

// opts.fmt lets the app pass a formatter that hides amounts.
export function buildRecommendations(state, m, today = new Date(), opts = {}) {
  const s = monthSummary(state, m, { now: periodOf(state, today) });
  const fmt = opts.fmt || moneyFormatter(state.settings.currency);
  const B = s.budget.amount;
  const T = s.total;
  // What the month leaves, before any month-end move, so moving it never reads as running short.
  const R = s.leftover;
  const recs = [];
  const add = (level, title, body) => recs.push({ level, title, body });

  if (!s.items.length && !B) {
    return [{
      level: 'tip',
      title: 'Start with your budget',
      body: 'Set how much you have to spend this month, then add your cards, pay later plans and bills.',
    }];
  }

  if (!B) {
    add('tip', 'Set a budget for this month', 'Recommendations compare your expenses against your budget.');
  }

  // Overall fit against the budget.
  if (B > 0 && T + s.spent > B) {
    const flexible = s.items
      .filter((e) => ['subscription', 'savings', 'roth', 'other'].includes(e.type))
      .sort((a, b) => b.payment - a.payment)
      .slice(0, 3);
    let body = s.spent
      ? `Your bills (${fmt(T)}) and everyday spending (${fmt(s.spent)}) total ${fmt(T + s.spent)} against a ${fmt(B)} budget.`
      : `Your expenses total ${fmt(T)} against a ${fmt(B)} budget.`;
    if (flexible.length) body += ` Start by pausing or cutting flexible costs like ${names(flexible)}.`;
    body += ' If a card or loan payment is the problem, call the lender before the due date and ask about a hardship plan.';
    add('alert', `Over budget by ${fmt(T + s.spent - B)}`, body);
  } else if (B > 0 && R < B * 0.05) {
    add('warn', `Only ${fmt(R)} of breathing room`, 'One surprise expense could push you over. Hold off on new purchases and new pay later plans this month.');
  }

  // Debt load relative to the budget.
  const debtItems = s.items.filter((e) => TYPES[e.type]?.debt);
  const debtPay = sum(debtItems);
  if (B > 0 && debtPay > 0) {
    const share = debtPay / B;
    if (share >= 0.35) {
      add('alert', `Debt payments use ${pct(share)} of your budget`, `That is ${fmt(debtPay)} a month to cards, loans and pay later plans. Keeping this under 20% leaves room for savings and surprises. Avoid new debt and put extra money on the payoff target below.`);
    } else if (share >= 0.2) {
      add('warn', `Debt payments use ${pct(share)} of your budget`, 'A common target is under 20%. Paying down your most expensive balance first gets you there fastest.');
    }
  }

  // Payments that do not cover interest.
  const balanced = s.items.filter((e) => HAS_BALANCE.includes(e.type) && e.balance > 0);
  for (const e of balanced) {
    const interest = (e.balance * (e.apr || 0)) / 1200;
    if (interest > 0 && e.payment <= interest) {
      const min = Math.ceil(interest + e.balance * 0.01);
      add('alert', `${e.name} is growing`, `Interest is about ${fmt(interest)} a month, so a ${fmt(e.payment)} payment does not shrink the balance. Pay at least ${fmt(min)} to start making progress.`);
    }
  }

  // Payoff target (avalanche or snowball).
  const extra = R > 0 ? floorTo5(R * 0.5) : 0;
  if (balanced.length) {
    const snowball = state.settings.strategy === 'snowball';
    const target = [...balanced].sort(snowball
      ? (a, b) => a.balance - b.balance
      : (a, b) => (b.apr || 0) - (a.apr || 0) || a.balance - b.balance)[0];
    const base = payoff(target.balance, target.apr, target.payment);
    let body = snowball
      ? `Snowball method: it is your smallest balance (${fmt(target.balance)}). Clearing it frees ${fmt(target.payment)} a month to roll into the next one.`
      : `Avalanche method: at ${target.apr || 0}% APR it costs you the most in interest. Pay minimums on everything else.`;
    if (extra >= 10) {
      const boosted = payoff(target.balance, target.apr, target.payment + extra);
      const sooner = base.months - boosted.months;
      if (isFinite(base.months) && sooner >= 1) {
        body += ` Adding ${fmt(extra)} a month (half of what you have left) pays it off ${duration(sooner)} sooner`;
        body += base.interest - boosted.interest >= 1 ? ` and saves about ${fmt(base.interest - boosted.interest)} in interest.` : '.';
      } else if (!isFinite(base.months) && isFinite(boosted.months)) {
        body += ` Adding ${fmt(extra)} a month gets it paid off in ${duration(boosted.months)}.`;
      }
    } else if (isFinite(base.months)) {
      body += ` At ${fmt(target.payment)} a month it is paid off in ${duration(base.months)}.`;
    }
    add('tip', `Pay down ${target.name} first`, body);
  }

  // Cash back versus interest on the same card.
  for (const e of s.items.filter((x) => cashbackFor(x) > 0 && x.balance > 0 && x.apr > 0)) {
    const interest = (e.balance * e.apr) / 1200;
    const reward = cashbackFor(e);
    if (interest >= reward) {
      add('warn', `Interest is cancelling out ${e.name}'s cash back`, `The balance costs about ${fmt(interest)} a month in interest, more than the ${fmt(reward)} the card earns back. Paying the full statement each month keeps the whole reward.`);
    } else {
      add('tip', `Interest eats ${pct(interest / reward)} of ${e.name}'s cash back`, `It earns about ${fmt(reward)} a month, but the balance costs ${fmt(interest)} in interest. Paying the full statement each month keeps the whole reward.`);
    }
  }

  // Monthly interest cost on cards.
  const cardInterest = balanced
    .filter((e) => e.type === 'credit')
    .reduce((t, e) => t + (e.balance * (e.apr || 0)) / 1200, 0);
  if (cardInterest >= 1) {
    add('tip', `Card interest costs about ${fmt(cardInterest)} a month`, `That is roughly ${fmt(cardInterest * 12)} a year. Asking your issuer for a lower APR, or moving the balance to a 0% transfer card if you qualify, can cut this.`);
  }

  // Credit utilization.
  const limited = s.items.filter((e) => e.type === 'credit' && e.limit > 0);
  if (limited.length) {
    const totalBal = limited.reduce((t, e) => t + (e.balance || 0), 0);
    const totalLim = limited.reduce((t, e) => t + e.limit, 0);
    const overall = totalBal / totalLim;
    const high = limited.filter((e) => (e.balance || 0) / e.limit >= 0.3);
    if (overall >= 0.3 || high.length) {
      const list = high.map((e) => `${e.name} (${pct((e.balance || 0) / e.limit)})`).join(', ');
      add(overall >= 0.5 ? 'warn' : 'tip', `Credit utilization is ${pct(overall)}`, `Keeping balances under 30% of your limits helps your credit score.${list ? ` Highest: ${list}.` : ''}`);
    }
  }

  // Pay later plans.
  const bnpl = s.items.filter((e) => e.type === 'bnpl');
  if (bnpl.length >= 3) {
    add('warn', `${bnpl.length} pay later plans at once`, `Together they take ${fmt(sum(bnpl))} a month. Stacking plans makes it easy to overcommit, so skip new ones until a few finish.`);
  }
  const ending = bnpl.filter((e) => bnplRemaining(e, m) === 1);
  if (ending.length) {
    add('good', ending.length === 1 ? `${ending[0].name} ends this month` : `${ending.length} plans end this month`, `That frees ${fmt(sum(ending))} a month starting ${monthLabel(addMonths(m, 1))}. Send it to savings or your payoff target instead of a new plan.`);
  } else if (bnpl.length) {
    const next = [...bnpl].sort((a, b) => bnplRemaining(a, m) - bnplRemaining(b, m))[0];
    add('tip', `Next plan to finish: ${next.name}`, `${bnplRemaining(next, m)} payments left, done after ${monthLabel(bnplEndMonth(next))}. That frees ${fmt(next.payment)} a month.`);
  }

  // Due dates.
  const current = periodOf(state, today);
  if (m === current) {
    const t = isoDate(today);
    // Roth contributions are optional, so they are never flagged as due or overdue.
    const unpaid = [
      ...s.items.filter((e) => !s.paidMap[e.id] && e.dueDay).map((e) => ({ e, due: dueDate(state, e, m) })),
      ...crossingBills(state, m).filter((x) => !isPaidIn(state, x.e, x.month)),
    ].filter(({ e }) => !OPTIONAL.includes(e.type));
    const overdue = unpaid.filter((x) => x.due < t).map((x) => x.e);
    const soon = unpaid.filter((x) => x.due >= t && daysBetween(t, x.due) <= 7).sort((a, b) => a.due.localeCompare(b.due));
    if (overdue.length) {
      add('alert', overdue.length === 1 ? `${overdue[0].name} may be overdue` : `${overdue.length} payments may be overdue`, `${names(overdue)} ${overdue.length === 1 ? 'was' : 'were'} due earlier this month. Mark ${overdue.length === 1 ? 'it' : 'them'} paid if you already paid, otherwise pay as soon as you can to avoid late fees.`);
    }
    if (soon.length) {
      const onDay = (due) => (budgetStartDay(state) > 1
        ? new Date(utcOf(due)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
        : `the ${ordinal(Number(due.slice(8)))}`);
      const list = soon.map((x) => `${x.e.name} on ${onDay(x.due)}`).join(', ');
      add('warn', `${fmt(sum(soon.map((x) => x.e)))} due in the next 7 days`, `${list}.`);
    }
  } else if (monthDiff(m, current) > 0) {
    const unpaid = s.items.filter((e) => !s.paidMap[e.id]);
    if (unpaid.length) {
      add('warn', `${unpaid.length} not marked paid`, `Mark the payments you made in ${monthLabel(m)} as paid to keep your history accurate.`);
    }
  }

  // Subscriptions, monthly and yearly.
  const monthlySubs = s.items.filter((e) => e.type === 'subscription' && !isYearly(e));
  const yearlySubs = [...s.items, ...s.upcoming].filter(isYearly);
  const subCount = monthlySubs.length + yearlySubs.length;
  const subYear = sum(monthlySubs) * 12 + sum(yearlySubs);
  if (subCount >= 3 || (B > 0 && subCount && subYear / 12 >= B * 0.05)) {
    const yearlyNote = yearlySubs.length ? ` including ${yearlySubs.length} yearly plan${yearlySubs.length === 1 ? '' : 's'}` : '';
    add('tip', `Review your ${subCount} subscription${subCount === 1 ? '' : 's'}`, `They add up to about ${fmt(subYear / 12)} a month, or ${fmt(subYear)} a year${yearlyNote}. Cancel anything you have not used lately.`);
  }
  const renewing = s.upcoming.filter((e) => nextRenewal(e, m) === addMonths(m, 1));
  if (renewing.length) {
    const when = (e) => (e.dueDay ? ` on ${monthLabel(addMonths(m, 1), true).split(' ')[0]} ${e.dueDay}` : '');
    add('tip', renewing.length === 1 ? `${renewing[0].name} renews next month` : `${renewing.length} yearly plans renew next month`, `${renewing.map((e) => `${e.name} (${fmt(e.payment)}${when(e)})`).join(', ')}. Set the money aside now, or cancel before then if you no longer use ${renewing.length === 1 ? 'it' : 'them'}.`);
  }

  // Savings: emergency fund coverage, and cash versus high-interest debt.
  const savingsItems = s.items.filter((e) => e.type === 'savings');
  const cash = savingsItems.reduce((t, e) => t + (Number(e.balance) || 0), 0);
  const essentials = T - sum(s.items.filter((e) => OPTIONAL.includes(e.type)));
  if (cash > 0 && essentials > 0) {
    const months = Math.round((cash / essentials) * 10) / 10;
    const goal = `${fmt(essentials * 3)} to ${fmt(essentials * 6)}`;
    const costly = s.items.filter((e) => HAS_BALANCE.includes(e.type) && e.balance > 0 && (e.apr || 0) >= 10).sort((a, b) => b.apr - a.apr)[0];
    const bestApy = Math.max(0, ...savingsItems.map((e) => Number(e.apy) || 0));
    if (months < 3) {
      add('tip', `Savings cover ${months} month${months === 1 ? '' : 's'} of expenses`, `${fmt(cash)} in savings covers about ${months} months of your ${fmt(essentials)} in monthly expenses. A common goal is 3 to 6 months (${goal}).`);
    } else if (costly && cash - essentials * 3 >= 100) {
      const move = Math.min(floorTo5(cash - essentials * 3), costly.balance);
      const saved = (move * ((costly.apr || 0) - bestApy)) / 100;
      add('tip', `Your savings could pay down ${costly.name}`, `Your cash earns ${bestApy}% while ${costly.name} charges ${costly.apr}%. Keeping 3 months of expenses (${fmt(essentials * 3)}) and moving ${fmt(move)} to the card would save about ${fmt(saved)} a year in interest.`);
    } else {
      add('good', `Savings cover ${months} months of expenses`, `${fmt(cash)} in savings covers about ${months} months of your ${fmt(essentials)} in monthly expenses, within or above the common 3 to 6 month goal.`);
    }
  }

  // Everyday spending against category limits.
  const cats = categorySummary(state, m);
  const over = cats.filter((c) => c.limit > 0 && c.spent > c.limit);
  if (over.length) {
    add('warn', over.length === 1 ? `${over[0].name} is over its limit` : `${over.length} categories are over their limits`, `${over.map((c) => `${c.name}: ${fmt(c.spent)} of ${fmt(c.limit)}`).join(', ')}. Ease off for the rest of the month, or raise the limit if it was too tight.`);
  }
  // Categories that already have a spending tip, so the trend tip does not repeat them.
  const flagged = new Set(over.map((c) => c.id));
  if (m === current) {
    const r = periodRange(state, m);
    const day = daysBetween(r.start, isoDate(today)) + 1;
    const dim = r.days;
    if (day >= 5 && day < dim) {
      for (const c of cats.filter((x) => x.limit > 0 && x.spent > 0 && x.spent <= x.limit)) {
        const projected = (c.spent / day) * dim;
        if (projected > c.limit * 1.1) {
          flagged.add(c.id);
          const perDay = (c.limit - c.spent) / (dim - day + 1);
          add('tip', `${c.name} is on pace for ${fmt(projected)}`, `You have spent ${fmt(c.spent)} of ${fmt(c.limit)} so far. About ${fmt(perDay)} a day for the rest of the month keeps it within the limit.`);
        }
      }
    }
  }
  const planned = cats.reduce((t, c) => t + (c.limit > 0 ? c.limit : 0), 0);
  if (B > 0 && planned > 0 && T + planned > B) {
    add('warn', 'Bills and spending limits are more than your budget', `Bills (${fmt(T)}) plus spending limits (${fmt(planned)}) come to ${fmt(T + planned)}, ${fmt(T + planned - B)} over your ${fmt(B)} budget. Lower a limit or add to this month's budget.`);
  }

  // The category that grew the most since last month, compared over the same days.
  if (monthDiff(m, current) >= 0) {
    const tr = spendingTrend(state, m, today);
    const up = tr.rows
      .filter((r) => r.before >= 20 && r.diff >= 25 && r.pct >= 0.25 && !flagged.has(r.id))
      .sort((a, b) => b.diff - a.diff)[0];
    if (up) {
      const vs = tr.partial
        ? `${fmt(up.now)} so far, against ${fmt(up.before)} by this point in ${tr.prevName}.`
        : `${fmt(up.now)} in ${tr.monthName}, against ${fmt(up.before)} in ${tr.prevName}.`;
      const advice = up.limit > 0 ? ` Your limit is ${fmt(up.limit)}.` : ` A monthly limit for ${up.name} in Spending helps keep it in check.`;
      add('tip', `${up.name} up ${Math.round(up.pct * 100)}% from ${tr.prevName}`, vs + advice);
    }
  }

  // Roth IRA contributions.
  const roths = s.items.filter((e) => e.type === 'roth');
  const year = Number(m.slice(0, 4));
  const override = state.settings.rothLimit;
  for (const e of roths) {
    const y = rothYear(e, year, override);
    const t = rothToMax(e, m, override);
    if (y.total > y.limit + 0.5) {
      const lower = Math.floor(t.perMonth);
      add('alert', `${e.name} is set to go over the ${year} limit`, `Planned contributions add up to ${fmt(y.total)}, above the ${fmt(y.limit)} IRS limit. ${lower > 0 ? `Lower it to ${fmt(lower)} a month for the rest of the year.` : 'Stop contributing for the rest of the year.'} Money over the limit is taxed 6% each year until you take it out.`);
    } else if (y.total >= y.limit - 0.5) {
      add('good', `${e.name} is on track to max out for ${year}`, `Your planned contributions reach the full ${fmt(y.limit)} limit.`);
    } else if (R > 0) {
      const need = Math.ceil(t.perMonth);
      const more = need - e.payment;
      let body = `You are on pace for ${fmt(y.total)} of the ${fmt(y.limit)} limit. Contributing ${fmt(need)} a month for the last ${t.monthsLeft} month${t.monthsLeft === 1 ? '' : 's'} of the year would max it out`;
      body += more > 0 ? `, ${fmt(more)} more than now.` : '.';
      if (more > R) body += ` That is more than the ${fmt(R)} you have left, so raise it only as your budget allows.`;
      add('tip', `Max out ${e.name} for ${year}`, body);
    }
  }
  if (roths.length) {
    const costly = balanced.filter((e) => (e.apr || 0) >= 10).sort((a, b) => b.apr - a.apr)[0];
    if (costly) {
      add('tip', 'Weigh high-interest debt against your Roth IRA', `${costly.name} charges ${costly.apr}% APR, well above the roughly 7 to 10% stocks have averaged over the long run. Paying it down first usually gives the better return. Keep in mind that unused Roth IRA room does not carry over to the next year.`);
    }
    const mon = Number(m.slice(5));
    const beforeDeadline = mon < 4 || (mon === 4 && (m !== current || today.getDate() <= 15));
    if (beforeDeadline) {
      add('tip', `There is still time for ${year - 1}`, `You can make ${year - 1} Roth IRA contributions until the tax deadline, usually April 15, ${year}. Tell your broker which year each contribution is for.`);
    }
  }

  // Missing details that unlock better tips.
  const missing = s.items.filter((e) => HAS_BALANCE.includes(e.type) && (e.balance == null || (e.balance > 0 && e.apr == null)));
  if (missing.length) {
    add('tip', 'Add balance and APR details', `Add them to ${names(missing)} to get payoff dates and interest savings.`);
  }

  // Healthy leftover with no balances to attack.
  if (B > 0 && R >= B * 0.1 && !balanced.length) {
    const sv = savingsItems[0];
    add('good', `${fmt(R)} left after expenses`, `Moving ${fmt(floorTo5(R * 0.5))} to ${sv ? sv.name : 'savings'} this month builds an emergency fund${sv && sv.apy > 0 ? ` and earns ${sv.apy}% APY` : ''}. A common goal is 3 to 6 months of expenses.`);
  }

  if (s.items.length && s.items.every((e) => s.paidMap[e.id])) {
    add('good', 'Everything is paid', `All ${s.items.length} expenses for ${monthLabel(m)} are marked paid.`);
  }

  if (m === current && !state.settings.calendarExport && s.items.filter((e) => e.dueDay).length >= 2) {
    add('tip', 'Get due date reminders', 'Tap Calendar next to Expenses to add your due dates to your phone\'s calendar, with a reminder before each payment.');
  }

  const last = state.settings.lastExport;
  if (state.expenses.length >= 3 && (!last || today - new Date(last) > 30 * 864e5)) {
    add('tip', 'Back up your data', 'Everything lives only in this browser. Export a backup from Settings so clearing browser data does not erase it.');
  }

  return recs.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}
