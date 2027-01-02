// Planning math: balances that update when a payment is marked paid, the debt-free plan,
// paycheck planning and savings goals. Pure functions, no DOM.

import {
  HAS_BALANCE, addMonths, monthDiff, monthlyInterest, monthSummary, bnplRemaining, isActive,
  paydays, paydayDates, payBudget, dueDate, statementFor, periodOf, billMonth, isPaidIn,
} from './logic.js?v=27';

export { paydays };

// Whether a bill was removed before this budget month. The bill keeps its months until then.
export const isGone = (state, e) => !!e.end && monthDiff(e.end, billMonth(state, e, periodOf(state))) > 0;

const round2 = (n) => Math.round(n * 100) / 100;

/* ---------- balances that update themselves ---------- */

// The new balance after this month's payment or transfer, or null when the balance is not tracked.
// Cards and loans: the balance grows by a month of interest, then the payment comes off.
// A card with a statement in its month m: the statement already has that interest in it, and
// the card owes at least that much, so only the payment comes off.
// Savings: the transfer and a month of interest go on.
export function balanceAfterPaid(e, m = null) {
  if (e.balance == null || e.balance === '') return null;
  const balance = Number(e.balance) || 0;
  const s = m && statementFor(e, m);
  if (s) return Math.max(0, round2(Math.max(balance, s.balance) - s.paying));
  if (HAS_BALANCE.includes(e.type)) {
    const interest = (balance * (Number(e.apr) || 0)) / 1200;
    return Math.max(0, round2(balance + interest - (Number(e.payment) || 0)));
  }
  if (e.type === 'savings') {
    return round2(balance + (Number(e.payment) || 0) + monthlyInterest(balance, e.apy));
  }
  // A Roth IRA's value grows by the contribution. Market gains are not guessed.
  if (e.type === 'roth') return round2(balance + (Number(e.payment) || 0));
  return null;
}

/* ---------- debt-free plan ---------- */

// Order to pay extra money in: highest APR first (avalanche) or smallest balance first (snowball).
function byStrategy(strategy) {
  return strategy === 'snowball'
    ? (a, b) => a.balance - b.balance || b.apr - a.apr
    : (a, b) => b.apr - a.apr || a.balance - b.balance;
}

function simulate(debts, { strategy, extra, start, paidNow }) {
  const list = debts.map((d) => ({ ...d }));
  // The monthly amount stays the same as debts are paid off, so freed-up payments roll into the next one.
  const monthly = list.reduce((t, d) => t + d.min, 0) + extra;
  // This month's payment is the one chosen on the card's statement, when it has one.
  const first = (d) => (d.statement ? d.statement.paying : d.min);
  const timeline = [{ month: start, value: round2(list.reduce((t, d) => t + d.balance, 0)), start: true }];
  const order = [];
  let interest = 0;
  for (let i = 0; i < 600; i += 1) {
    const month = addMonths(start, i);
    let budget = i === 0 ? list.reduce((t, d) => t + first(d), 0) + extra : monthly;
    for (const d of list) {
      if (d.balance <= 0.005) continue;
      // A payment already marked paid this month has already come off the balance.
      if (i === 0 && paidNow[d.id]) {
        budget -= first(d);
        continue;
      }
      // A statement already has this month's interest in it.
      if (i === 0 && d.statement) {
        const owed = Math.max(d.balance, d.statement.balance);
        const pay = Math.min(first(d), owed);
        d.balance = owed - pay;
        budget -= pay;
        continue;
      }
      const charge = (d.balance * d.apr) / 1200;
      interest += charge;
      d.balance += charge;
      const pay = Math.min(d.min, d.balance);
      d.balance -= pay;
      budget -= pay;
    }
    const open = list.filter((d) => d.balance > 0.005).sort(byStrategy(strategy));
    for (const d of open) {
      if (budget <= 0.005) break;
      const pay = Math.min(budget, d.balance);
      d.balance -= pay;
      budget -= pay;
    }
    for (const d of list) {
      if (d.balance <= 0.005 && !d.done) {
        d.done = month;
        d.balance = 0;
        order.push({ id: d.id, name: d.name, month });
      }
    }
    const total = list.reduce((t, d) => t + d.balance, 0);
    timeline.push({ month, value: round2(total) });
    if (total <= 0.005) return { debtFree: month, months: i + 1, interest: round2(interest), order, timeline };
    // Stop early when the balance keeps growing: the payments do not cover the interest.
    if (i === 24 && total >= timeline[0].value) break;
  }
  return { debtFree: null, months: Infinity, interest: Infinity, order, timeline };
}

/**
 * Cards and loans with a balance and a payment are planned.
 * Returns null when there is no debt to plan.
 */
const isPlanned = (e) => HAS_BALANCE.includes(e.type) && e.balance > 0 && e.payment > 0;

export function debtPlan(state, { strategy = 'avalanche', extra = 0, start, paidNow = {} }) {
  const debts = state.expenses
    .filter((e) => isPlanned(e) && !isGone(state, e))
    .map((e) => ({ id: e.id, name: e.name, balance: Number(e.balance), apr: Number(e.apr) || 0, min: Number(e.payment), statement: statementFor(e, start) }));
  if (!debts.length) return null;
  const plan = simulate(debts, { strategy, extra: Math.max(0, Number(extra) || 0), start, paidNow });
  const target = [...debts].sort(byStrategy(strategy))[0];
  plan.target = target;
  plan.count = debts.length;
  plan.total = round2(debts.reduce((t, d) => t + d.balance, 0));
  plan.monthly = round2(debts.reduce((t, d) => t + d.min, 0) + Math.max(0, Number(extra) || 0));
  if (extra > 0) {
    const base = simulate(debts, { strategy, extra: 0, start, paidNow });
    plan.baseline = { debtFree: base.debtFree, months: base.months, interest: base.interest };
  }
  return plan;
}

/* ---------- paycheck planning ---------- */

// Which bills each paycheck covers in budget month m, and what is left from each.
// A bill goes to the last paycheck on or before its due date. Bills due before the first
// paycheck go to the first one and are marked early.
export function paycheckPlan(state, m, schedule) {
  const st = { ...state, paySchedule: state.paySchedule || schedule };
  const dates = paydayDates(st, m, schedule);
  if (!dates.length) return null;
  const s = monthSummary(st, m);
  const pay = schedule.ask ? payBudget(st, m) : null;
  const fromBudget = !pay && !(schedule.amount > 0);
  // Money carried in from last month is not pay, so paychecks split the month's own budget.
  const even = fromBudget ? round2((s.budget.amount - (s.budget.carry || 0)) / dates.length) : Number(schedule.amount);
  const groups = dates.map((date, i) => {
    const check = pay && pay.checks.find((c) => c.date === date);
    return {
      date,
      day: Number(date.slice(8)),
      amount: check ? check.amount : even,
      entered: check ? check.entered : null,
      fromHours: !!(check && check.fromHours),
      bills: [],
      total: 0,
      early: 0,
      i,
    };
  });
  for (const e of s.items) {
    const due = dueDate(st, e, m);
    let idx = 0;
    if (due) for (let i = 0; i < dates.length; i += 1) if (dates[i] <= due) idx = i;
    const early = !!due && due < dates[0];
    groups[idx].bills.push({ e, due: due ? Number(due.slice(8)) : null, date: due, early });
    groups[idx].total = round2(groups[idx].total + e.payment);
    if (early) groups[idx].early += 1;
  }
  for (const g of groups) {
    g.bills.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    g.left = round2(g.amount - g.total);
  }
  return { groups, fromBudget, fromPay: !!pay, amount: even, income: round2(groups.reduce((t, g) => t + g.amount, 0)) };
}

/* ---------- savings goals ---------- */

// Progress toward a goal. A goal can follow a Savings account's balance or a saved amount typed in.
export function goalProgress(goal, state, now) {
  const acct = goal.savingsId ? state.expenses.find((e) => e.id === goal.savingsId && e.type === 'savings') : null;
  const current = round2(acct ? Number(acct.balance) || 0 : Number(goal.saved) || 0);
  const target = Number(goal.target) || 0;
  const remaining = round2(Math.max(0, target - current));
  const out = { current, target, remaining, pct: target > 0 ? Math.min(1, current / target) : 0, done: target > 0 && current >= target, acct };
  if (goal.by && /^\d{4}-\d{2}$/.test(goal.by)) {
    const months = monthDiff(now, goal.by);
    out.late = months < 0 && !out.done;
    out.monthsLeft = Math.max(1, months);
    out.perMonth = round2(remaining / out.monthsLeft);
  }
  // When it follows an account with a monthly transfer, estimate the month the goal is reached.
  // The first transfer to count is this month's, or the next one once this month's is done.
  if (acct && acct.payment > 0 && acct.recurring && !out.done) {
    const cur = periodOf(state);
    let m = addMonths(billMonth(state, acct, cur), isPaidIn(state, acct, cur) ? 1 : 0);
    let bal = current;
    out.eta = null;
    for (let k = 0; k < 600 && !out.eta; k += 1) {
      bal += (isActive(acct, m) ? acct.payment : 0) + monthlyInterest(bal, acct.apy);
      if (bal >= target) out.eta = m;
      m = addMonths(m, 1);
    }
  }
  return out;
}

/* ---------- net worth ---------- */

const owned = (e) => Math.max(0, Number(e.balance) || 0);

// Pay later money still owed in month m, with `done` payments made from that month on.
function bnplOwed(e, m, done) {
  if (!(e.payment > 0)) return 0;
  return round2(e.payment * Math.max(0, bnplRemaining(e, m) - done));
}

// What you own (savings and Roth IRA balances) minus what you owe (cards, loans, pay later plans).
export function netWorth(state, m) {
  const paid = state.paid || {};
  const parts = { savings: 0, roth: 0, cards: 0, loans: 0, bnpl: 0 };
  let tracked = false;
  for (const e of state.expenses) {
    if (isGone(state, e)) continue;
    if (e.type === 'bnpl') {
      // A payment due before payday counts in the month after, and may be marked paid ahead of it.
      parts.bnpl += bnplOwed(e, m, Object.keys(paid).filter((k) => monthDiff(m, k) >= 0 && paid[k][e.id] && isActive(e, k)).length);
      tracked = true;
      continue;
    }
    const key = { savings: 'savings', roth: 'roth', credit: 'cards', loan: 'loans' }[e.type];
    if (!key || e.balance == null || e.balance === '') continue;
    parts[key] += owned(e);
    tracked = true;
  }
  for (const k of Object.keys(parts)) parts[k] = round2(parts[k]);
  const assets = round2(parts.savings + parts.roth);
  const debts = round2(parts.cards + parts.loans + parts.bnpl);
  return { assets, debts, value: round2(assets - debts), parts, tracked };
}

// Net worth over time: months you used Funds (from saved snapshots), now, then a projection
// for the months ahead from your payoff plan, savings transfers, savings interest,
// Roth IRA contributions and pay later plans. Investment returns are not guessed.
export function netWorthSeries(state, now, { ahead = 12, back = 12 } = {}) {
  const current = netWorth(state, now);
  const snaps = state.worth || {};
  const past = [];
  const keys = Object.keys(snaps).filter((k) => /^\d{4}-\d{2}$/.test(k) && monthDiff(k, now) > 0).sort();
  if (keys.length) {
    const earliest = addMonths(now, -back);
    const start = monthDiff(earliest, keys[0]) > 0 ? keys[0] : earliest;
    let last = null;
    for (const k of keys) if (monthDiff(k, start) >= 0) last = snaps[k];
    for (let k = start; monthDiff(k, now) > 0; k = addMonths(k, 1)) {
      if (snaps[k]) last = snaps[k];
      if (last) {
        const assets = round2(Number(last.assets) || 0);
        const debts = round2(Number(last.debts) || 0);
        past.push({ month: k, value: round2(assets - debts), assets, debts, kind: 'past', saved: !!snaps[k] });
      }
    }
  }

  const paidNow = (state.paid && state.paid[now]) || {};
  const plan = debtPlan(state, {
    strategy: state.settings?.strategy,
    extra: state.settings?.planExtra || 0,
    start: now,
    paidNow,
  });
  const live = state.expenses.filter((e) => !isGone(state, e));
  const accounts = live
    .filter((e) => (e.type === 'savings' || e.type === 'roth') && (owned(e) > 0 || e.payment > 0))
    .map((e) => ({ e, bal: owned(e) }));
  // Cards and loans left out of the payoff plan (no payment) keep growing with interest.
  const stuck = live
    .filter((e) => HAS_BALANCE.includes(e.type) && owned(e) > 0 && !isPlanned(e))
    .map((e) => ({ e, bal: owned(e) }));
  const timeline = plan ? plan.timeline : null;
  const future = [];
  for (let k = 0; k <= ahead; k += 1) {
    const m = addMonths(now, k);
    for (const a of accounts) {
      if (k === 0 && paidNow[a.e.id]) continue;
      const interest = a.e.type === 'savings' ? monthlyInterest(a.bal, a.e.apy) : 0;
      a.bal = round2(a.bal + (isActive(a.e, m) ? Number(a.e.payment) || 0 : 0) + interest);
    }
    for (const d of stuck) d.bal = round2(d.bal * (1 + (Number(d.e.apr) || 0) / 1200));
    if (k === 0) continue;
    const planned = timeline ? (timeline[k + 1] || timeline[timeline.length - 1]).value : 0;
    const bnpl = live.filter((e) => e.type === 'bnpl').reduce((t, e) => t + bnplOwed(e, m, isActive(e, m) ? 1 : 0), 0);
    const assets = round2(accounts.reduce((t, a) => t + a.bal, 0));
    const debts = round2(planned + stuck.reduce((t, d) => t + d.bal, 0) + bnpl);
    future.push({ month: m, value: round2(assets - debts), assets, debts, kind: 'ahead' });
  }
  const points = [...past, { month: now, value: current.value, assets: current.assets, debts: current.debts, kind: 'now' }, ...future];
  return { current, points, nowIndex: past.length, ahead: future[future.length - 1] || null, since: past.length ? past[0] : null };
}
