// Pure budgeting logic: month math, totals, payoff math and recommendations.
// No DOM access here so it can be tested on its own.

export const TYPES = {
  credit: { label: 'Credit card', short: 'Card', debt: true },
  bnpl: { label: 'Pay later', short: 'Pay later', debt: true },
  loan: { label: 'Loan', short: 'Loan', debt: true },
  housing: { label: 'Housing', short: 'Housing', debt: false },
  bill: { label: 'Bill', short: 'Bill', debt: false },
  subscription: { label: 'Subscription', short: 'Sub', debt: false },
  roth: { label: 'Roth IRA', short: 'Roth IRA', debt: false },
  other: { label: 'Other', short: 'Other', debt: false },
};

export const HAS_BALANCE = ['credit', 'loan'];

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

export function sortExpenses(list, key = 'due', paidMap = {}, paidLast = true) {
  const cmp = (SORTS[key] || SORTS.due).cmp;
  const rank = (e) => (paidLast && paidMap[e.id] ? 1 : 0);
  return [...list].sort((a, b) => rank(a) - rank(b) || cmp(a, b));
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
  if (!e.recurring) return since === 0;
  return true;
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

export function monthSummary(state, m) {
  const budget = getBudget(state.budgets, m);
  const items = state.expenses.filter((e) => isActive(e, m));
  const skipped = state.expenses.filter((e) => isScheduled(e, m) && isSkipped(e, m));
  const paidMap = state.paid[m] || {};
  const total = round2(sum(items));
  const paid = round2(sum(items.filter((e) => paidMap[e.id])));
  return {
    budget,
    items,
    skipped,
    paidMap,
    total,
    paid,
    due: round2(total - paid),
    remaining: round2(budget.amount - total),
  };
}

/* ---------- chart timelines ---------- */

// Money left through month m, day by day. Each payment comes out on its due day;
// expenses without a due day come out at the start of the month.
export function monthTimeline(state, m) {
  const s = monthSummary(state, m);
  const dim = daysInMonth(m);
  const byDay = Array.from({ length: dim + 1 }, () => []);
  for (const e of s.items) byDay[e.dueDay ? Math.min(e.dueDay, dim) : 0].push(e);
  const start = round2(s.budget.amount - sum(byDay[0]));
  let left = start;
  const points = [];
  for (let d = 1; d <= dim; d += 1) {
    left = round2(left - sum(byDay[d]));
    points.push({ day: d, value: left, items: byDay[d] });
  }
  return { start, undated: byDay[0], points };
}

// Money left after expenses for n months starting at `from`.
export function monthsTimeline(state, from, n) {
  return Array.from({ length: n }, (_, i) => {
    const m = addMonths(from, i);
    const s = monthSummary(state, m);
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

export function buildRecommendations(state, m, today = new Date()) {
  const s = monthSummary(state, m);
  const fmt = moneyFormatter(state.settings.currency);
  const B = s.budget.amount;
  const T = s.total;
  const R = s.remaining;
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
  if (B > 0 && T > B) {
    const flexible = s.items
      .filter((e) => ['subscription', 'roth', 'other'].includes(e.type))
      .sort((a, b) => b.payment - a.payment)
      .slice(0, 3);
    let body = `Your expenses total ${fmt(T)} against a ${fmt(B)} budget.`;
    if (flexible.length) body += ` Start by pausing or cutting flexible costs like ${names(flexible)}.`;
    body += ' If a card or loan payment is the problem, call the lender before the due date and ask about a hardship plan.';
    add('alert', `Over budget by ${fmt(T - B)}`, body);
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
  const current = monthKey(today);
  if (m === current) {
    const day = today.getDate();
    const dim = daysInMonth(m);
    // Roth contributions are optional, so they are never flagged as due or overdue.
    const unpaid = s.items.filter((e) => !s.paidMap[e.id] && e.dueDay && e.type !== 'roth');
    const dueOn = (e) => Math.min(e.dueDay, dim);
    const overdue = unpaid.filter((e) => dueOn(e) < day);
    const soon = unpaid.filter((e) => dueOn(e) >= day && dueOn(e) - day <= 7).sort((a, b) => dueOn(a) - dueOn(b));
    if (overdue.length) {
      add('alert', overdue.length === 1 ? `${overdue[0].name} may be overdue` : `${overdue.length} payments may be overdue`, `${names(overdue)} ${overdue.length === 1 ? 'was' : 'were'} due earlier this month. Mark ${overdue.length === 1 ? 'it' : 'them'} paid if you already paid, otherwise pay as soon as you can to avoid late fees.`);
    }
    if (soon.length) {
      const list = soon.map((e) => `${e.name} on the ${ordinal(dueOn(e))}`).join(', ');
      add('warn', `${fmt(sum(soon))} due in the next 7 days`, `${list}.`);
    }
  } else if (monthDiff(m, current) > 0) {
    const unpaid = s.items.filter((e) => !s.paidMap[e.id]);
    if (unpaid.length) {
      add('warn', `${unpaid.length} not marked paid`, `Mark the payments you made in ${monthLabel(m)} as paid to keep your history accurate.`);
    }
  }

  // Subscriptions.
  const subs = s.items.filter((e) => e.type === 'subscription');
  const subTotal = sum(subs);
  if (subs.length >= 3 || (B > 0 && subs.length && subTotal >= B * 0.05)) {
    add('tip', `Review your ${subs.length} subscription${subs.length === 1 ? '' : 's'}`, `They add up to ${fmt(subTotal)} a month, or ${fmt(subTotal * 12)} a year. Cancel anything you have not used in the last month.`);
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
    add('good', `${fmt(R)} left after expenses`, `Moving ${fmt(floorTo5(R * 0.5))} to savings this month builds an emergency fund. A common goal is 3 to 6 months of expenses.`);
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
