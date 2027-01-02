// Insights: the payday forecast, what the next paycheck should bring, and the tips on Home and
// in Insights. Pure functions, no DOM.

import {
  TYPES, HAS_BALANCE, OPTIONAL, monthKey, addMonths, monthDiff, monthLabel, ordinal, isoDate, addDays, daysBetween,
  startsOnPayday, periodRange, periodOf, dueDate, isPaidIn, crossingBills, paydayDates, payBudget,
  billMonth, statementIn, usualPayment, workOn, takeHomeShare, nextHoursPay, isYearly, nextRenewal, bnplRemaining, bnplEndMonth, adjustmentsFor, cashbackFor,
  categorySummary, spendingTrend, monthSummary, payoff, duration, moneyFormatter, dateText, rothYear, rothToMax,
} from './logic.js?v=28';
import { goalProgress } from './plan.js?v=28';

const sum = (list) => list.reduce((t, e) => t + (Number(e.payment) || 0), 0);
const round2 = (n) => Math.round(n * 100) / 100;
const pct = (n) => `${Math.round(n * 100)}%`;
const floorTo5 = (n) => Math.floor(n / 5) * 5;
const ceilTo5 = (n) => Math.ceil(n / 5) * 5;
const names = (list) => {
  const n = list.map((e) => e.name);
  if (n.length <= 2) return n.join(' and ');
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
};
// "Jan 5"
const dayLabel = (iso) => { const [y, m, d] = iso.split('-').map(Number); return dateText(y, m, d, { month: 'short', day: 'numeric' }); };
// "January"
const monthOnly = (m) => { const [y, mo] = m.split('-').map(Number); return dateText(y, mo, 1, { month: 'long' }); };

/* ---------- payday forecast ---------- */

// Everyday spending per day over the last four weeks, or since the first purchase when that is
// more recent. null until there is enough to go on: two weeks and five purchases, with the
// latest in the past week. A purchase that is more than a third of the total is a one-time buy
// and says little about the days ahead, so it is left out and listed in `big`.
export function spendingPace(state, today = new Date()) {
  const t = isoDate(today);
  const past = (state.purchases || []).filter((p) => typeof p.date === 'string' && p.date <= t);
  if (!past.length) return null;
  const dates = past.map((p) => p.date).sort();
  const days = Math.min(28, daysBetween(dates[0], t) + 1);
  const from = addDays(t, 1 - days);
  const list = past.filter((p) => p.date >= from);
  if (days < 14 || list.length < 5 || daysBetween(dates[dates.length - 1], t) > 7) return null;
  const amount = (p) => Number(p.amount) || 0;
  const total = list.reduce((n, p) => n + amount(p), 0);
  const big = list.length >= 7 ? list.filter((p) => amount(p) > total / 3) : [];
  const usual = total - big.reduce((n, p) => n + amount(p), 0);
  return { perDay: usual / days, days, big };
}

// Where the current budget month is heading. Every bill in it is already taken out, so the
// rest is everyday spending at the recent pace, up to the day before the next budget starts.
export function budgetForecast(state, m, today = new Date()) {
  if (m !== periodOf(state, today)) return null;
  const pace = spendingPace(state, today);
  if (!pace) return null;
  const s = monthSummary(state, m, { now: m });
  if (!(s.budget.amount > 0)) return null;
  const t = isoDate(today);
  const { end } = periodRange(state, m);
  const days = daysBetween(t, end) + 1;
  const have = s.leftover;
  // Today only counts for what is left of a usual day.
  const spentToday = s.purchases.reduce((n, p) => (p.date === t ? n + (Number(p.amount) || 0) : n), 0);
  const costOn = (i) => (i === 0 ? Math.max(0, pace.perDay - spentToday) : pace.perDay);
  let left = have;
  let runsOut = null;
  for (let i = 0; i < days; i += 1) {
    left -= costOn(i);
    // Past half a cent, so adding up the days never counts as running out by itself.
    if (have > 0 && left < -0.005 && !runsOut) runsOut = addDays(t, i);
  }
  return {
    have,
    left: round2(left),
    runsOut,
    days,
    end,
    // The payday the money has to last to, when budget months run payday to payday.
    payday: startsOnPayday(state) ? addDays(end, 1) : null,
    perDay: round2(pace.perDay),
    // What can be spent a day, today included, to end at zero.
    keepTo: have > 0 ? Math.floor((have / days) * 100) / 100 : 0,
    paceDays: pace.days,
    big: pace.big,
  };
}

/* ---------- the next paycheck ---------- */

// Whether hours were logged through the whole time card: in its first week and its last. Hours
// that start partway through a card would make the paycheck look smaller than it is.
const fullyLogged = (h) => h.hours > 0
  && daysBetween(h.cards[0].start, h.days[0].date) < 7
  && daysBetween(h.days[h.days.length - 1].date, h.cards[h.cards.length - 1].end) < 7;

// What the paychecks ahead look like, seen from the current budget month: next month's bills
// against its pay, and the next paycheck against the last one. null without a pay schedule.
export function payOutlook(state, m, today = new Date()) {
  if (!state.paySchedule || m !== periodOf(state, today)) return null;
  const t = isoDate(today);
  const next = addMonths(m, 1);
  const s = monthSummary(state, next, { now: m });
  const pay = payBudget(state, next, today);
  const share = workOn(state) ? takeHomeShare(state) : null;
  const h = nextHoursPay(state, today);
  const ready = !!h && !h.open && h.net > 0 && h.payday > t && fullyLogged(h);
  const checks = pay ? pay.checks : [];
  const income = round2((pay ? pay.amount : s.budget.base) + s.budget.adjust + s.budget.rewards);
  // Only paychecks that were entered, or have a real estimate, are worth comparing with.
  const known = pay
    ? checks.length > 0 && checks.every((c) => c.amount > 0 && (!c.fromHours || (ready && h.payday === c.date)))
    : income > 0;
  const got = state.paychecks || {};
  const before = Object.keys(got).filter((d) => d < (h ? h.payday : t) && Number(got[d]) > 0).sort().pop();
  const last = before ? Number(got[before]) : null;
  const perHour = share ? round2(Number(state.work.rate) * share.keep) : null;
  return {
    next,
    bills: s.total,
    income,
    known,
    fromPay: !!pay,
    paydays: paydayDates(state, next).length,
    perHour,
    // Hours of work it takes to pay next month's bills.
    billHours: perHour > 0 ? Math.ceil(s.total / perHour) : null,
    hours: h,
    ready,
    // Whether that paycheck is the only one next month's bills are paid from.
    paysNext: !!h && h.payday === (paydayDates(state, next)[0] || null) && paydayDates(state, next).length === 1,
    last,
    diff: ready && last ? round2(h.net - last) : null,
  };
}

/* ---------- tips ---------- */

const LEVEL_ORDER = { alert: 0, warn: 1, tip: 2, good: 3 };

// Each tip is { id, level, title, body, now, worth, action }.
// - id names the tip so it can be hidden. It includes the level, so a hidden tip comes back if
//   it gets worse, and for tips about one month, that month.
// - now puts time-sensitive tips first within their level; worth is the money at stake a month
//   and orders the rest.
// - action is the button: { label, do, ...details } for the app to carry out, or null.
// opts.fmt and opts.whole let the app pass formatters that hide amounts.
export function buildRecommendations(state, m, today = new Date(), opts = {}) {
  const current = periodOf(state, today);
  const s = monthSummary(state, m, { now: current });
  const fmt = opts.fmt || moneyFormatter(state.settings.currency);
  const whole = opts.whole || fmt;
  const perDay = (n) => (n >= 10 ? whole(Math.floor(n)) : fmt(n));
  const B = s.budget.amount;
  const T = s.total;
  // What the month leaves, before any month-end move, so moving it never reads as running short.
  const R = s.leftover;
  const recs = [];
  const add = (level, key, title, body, { monthly = false, now = false, worth = 0, action = null } = {}) => recs.push({
    id: `${key}:${level}${monthly ? `@${m}` : ''}`, level, title, body, now, worth, action,
  });

  if (!s.items.length && !B) {
    add('tip', 'start', 'Start with your budget', 'Set how much you have to spend this month, then add your cards, pay later plans and bills.', {
      action: { label: 'Set budget', do: 'budget' },
    });
    return recs;
  }

  if (!B) {
    add('tip', 'budget', 'Set a budget for this month', 'Recommendations compare your expenses against your budget.', {
      now: true, action: { label: 'Set budget', do: 'budget' },
    });
  }

  // Where the month is heading at the recent pace of spending. Being short by less than a day
  // of spending is within the error of an estimate, so it is left to the forecast itself.
  const fc = budgetForecast(state, m, today);
  const short = !!fc && !!fc.runsOut && fc.left < -fc.perDay;
  if (short) {
    const until = fc.payday ? `payday on ${dayLabel(fc.payday)}` : `the end of ${monthOnly(m)}`;
    add('warn', 'forecast', `Money may run out around ${dayLabel(fc.runsOut)}`, `You have ${fmt(fc.have)} after bills and spend about ${perDay(fc.perDay)} a day. Keep it to ${perDay(fc.keepTo)} a day to make it to ${until}.`, {
      monthly: true, now: true, worth: -fc.left, action: { label: 'See spending', do: 'spending' },
    });
  }
  // What can go to debt or goals: what the forecast leaves, or without one, what is left today.
  const spare = Math.max(0, fc ? Math.min(fc.left, R) : R);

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
    add('alert', 'over', `Over budget by ${fmt(T + s.spent - B)}`, body, {
      monthly: true, worth: T + s.spent - B, action: s.spent > T ? { label: 'See spending', do: 'spending' } : { label: 'See bills', do: 'bills' },
    });
  } else if (B > 0 && R < B * 0.05 && !short) {
    add('warn', 'room', `Only ${fmt(R)} of breathing room`, 'One surprise expense could push you over. Hold off on new purchases and new pay later plans this month.', {
      monthly: true, worth: B * 0.05 - R,
    });
  }

  // The next paycheck: whether it covers next month's bills, how it compares with the last one,
  // and what those bills cost in hours of work.
  const po = payOutlook(state, m, today);
  if (po) {
    const month = monthOnly(po.next);
    const hours = (n) => `${n} hour${n === 1 ? '' : 's'}`;
    const h = po.hours;
    const hoursAction = h ? { label: 'See hours', do: 'hours', date: h.cards[0].start } : null;
    const gap = round2(po.bills - po.income);
    const bigMove = po.diff != null && Math.abs(po.diff) >= Math.max(50, po.last * 0.1);
    if (po.known && gap > 0) {
      const from = po.fromPay ? (po.paydays === 1 ? 'paycheck' : 'paychecks') : 'budget';
      add('warn', 'next-bills', `${month}'s bills are more than your ${from}`, `${fmt(po.bills)} in bills against about ${fmt(po.income)}, so ${fmt(gap)} short. Set the difference aside before then, or skip something flexible that month.`, {
        monthly: true, now: true, worth: gap, action: { label: `See ${month}`, do: 'month', month: po.next },
      });
    } else if (bigMove) {
      const less = po.diff < 0;
      let body = `Your ${hours(h.hours)} come to about ${fmt(h.net)} on ${dayLabel(h.payday)}, against ${fmt(po.last)} last time.`;
      if (po.paysNext && po.bills > 0) body += ` ${month}'s bills take ${fmt(po.bills)} of it, which leaves about ${fmt(h.net - po.bills)}.`;
      add(less ? 'warn' : 'good', 'next-pay', `Your next paycheck looks about ${whole(Math.round(Math.abs(po.diff)))} ${less ? 'smaller' : 'bigger'}`, body, {
        monthly: true, now: less, worth: Math.abs(po.diff), action: hoursAction,
      });
    } else if (po.billHours > 0) {
      let body = `${fmt(po.bills)} at about ${fmt(po.perHour)} an hour after taxes.`;
      const more = po.paysNext && h.open ? Math.ceil(po.billHours - h.hours) : 0;
      if (po.paysNext && h.open) {
        body += more > 0
          ? ` You have ${hours(h.hours)} on the time card that pays them, so ${more} more hour${more === 1 ? '' : 's'} by ${dayLabel(h.cards[h.cards.length - 1].end)} would cover them.`
          : ` The ${hours(h.hours)} on your time card already cover them.`;
      } else if (po.paysNext && po.ready) {
        body += ` Your ${hours(h.hours)} pay about ${fmt(h.net)} on ${dayLabel(h.payday)}, which leaves about ${fmt(h.net - po.bills)} for everything else.`;
      }
      add('tip', 'bill-hours', `${month}'s bills take ${hours(po.billHours)} of work`, body, { monthly: true, now: more > 0, action: hoursAction });
    }
  }

  // Debt load relative to the budget.
  const debtItems = s.items.filter((e) => TYPES[e.type]?.debt);
  // Regular payments, so paying a whole statement one month does not read as more debt.
  const debtPay = debtItems.reduce((t, e) => t + usualPayment(e), 0);
  const statement = (e) => statementIn(e, billMonth(state, e, m));
  // A card whose statement is being paid in full costs no interest.
  const balanced = s.items.filter((e) => HAS_BALANCE.includes(e.type) && e.balance > 0 && statement(e)?.rolled !== 0);
  const seePlan = { label: 'See payoff plan', do: 'plan' };
  if (B > 0 && debtPay > 0) {
    const share = debtPay / B;
    const action = balanced.length ? seePlan : null;
    if (share >= 0.35) {
      add('alert', 'debt-load', `Debt payments use ${pct(share)} of your budget`, `That is ${fmt(debtPay)} a month to cards, loans and pay later plans. Keeping this under 20% leaves room for savings and surprises. Avoid new debt and put extra money on the payoff target below.`, { action });
    } else if (share >= 0.2) {
      add('warn', 'debt-load', `Debt payments use ${pct(share)} of your budget`, 'A common target is under 20%. Paying down your most expensive balance first gets you there fastest.', { action });
    }
  }

  // Card statements: what rolls over when the whole statement is not being paid, and a nudge to
  // enter the next one.
  if (m === current) {
    const cardsDue = s.items
      .filter((e) => e.type === 'credit' && !s.paidMap[e.id])
      .map((e) => ({ e, due: dueDate(state, e, m), st: statement(e) }));
    for (const { e, due, st } of cardsDue.filter((x) => x.st?.rolled > 0 && x.st.interest !== 0)) {
      const by = due ? ` by ${dayLabel(due)}` : '';
      let body = `You are paying ${fmt(st.paying)} of a ${fmt(st.balance)} statement, so ${fmt(st.rolled)} rolls over`;
      let action = { label: 'Change payment', do: 'statement', id: e.id };
      if (st.interest == null) {
        body += '. Add the card\'s APR to see what that costs.';
        action = { label: 'Add APR', do: 'statement', id: e.id };
      } else if (spare >= st.rolled) {
        body += ` and adds about ${fmt(st.interest)} in interest next month. ${fc ? `About ${whole(Math.floor(spare))} should be left ${fc.payday ? 'on payday' : 'at the end of the month'}` : `You have ${fmt(spare)} left after bills`}, enough to pay the rest${by} and avoid it.`;
        action = { label: 'Pay it all', do: 'pay-statement', id: e.id };
      } else {
        body += ` and adds about ${fmt(st.interest)} in interest next month. Paying the rest${by} avoids it, and anything extra lowers it.`;
      }
      add(st.interest >= 1 ? 'warn' : 'tip', `rolls-over-${e.id}`, `${fmt(st.rolled)} will roll over on ${e.name}`, body, { monthly: true, now: true, worth: st.interest || 0, action });
    }
    const t = isoDate(today);
    const next = cardsDue
      .filter((x) => !x.st && x.due && x.due >= t && daysBetween(t, x.due) <= 21)
      .sort((a, b) => a.due.localeCompare(b.due))[0];
    if (next) {
      add('tip', 'statement', `Add ${next.e.name}'s statement`, `Enter the statement balance and how much you are paying on ${dayLabel(next.due)} to see if interest rolls over.`, {
        now: true, action: { label: 'Add statement', do: 'statement', id: next.e.id },
      });
    }
  }

  // Payments that do not cover interest.
  const interestOf = (e) => (e.balance * (e.apr || 0)) / 1200;
  for (const e of balanced) {
    const interest = interestOf(e);
    if (interest > 0 && e.payment <= interest) {
      const min = Math.ceil(interest + e.balance * 0.01);
      add('alert', `growing-${e.id}`, `${e.name} is growing`, `Interest is about ${fmt(interest)} a month, so a ${fmt(e.payment)} payment does not shrink the balance. Pay at least ${fmt(min)} to start making progress.`, {
        monthly: true, worth: interest, action: { label: 'Raise payment', do: statement(e) ? 'statement' : 'bill', id: e.id },
      });
    }
  }

  // Payoff target (avalanche or snowball).
  const extra = floorTo5(spare * 0.5);
  let target = null;
  if (balanced.length) {
    const snowball = state.settings.strategy === 'snowball';
    target = [...balanced].sort(snowball
      ? (a, b) => a.balance - b.balance
      : (a, b) => (b.apr || 0) - (a.apr || 0) || a.balance - b.balance)[0];
    const regular = usualPayment(target);
    const base = payoff(target.balance, target.apr, regular);
    const cost = interestOf(target);
    const costs = cost >= 1 ? `, about ${fmt(cost)} a month` : '';
    let body = snowball
      ? `Snowball method: it is your smallest balance (${fmt(target.balance)}). Clearing it frees ${fmt(regular)} a month to roll into the next one.`
      : `Avalanche method: at ${target.apr || 0}% APR it costs you the most in interest${costs}. Pay minimums on everything else.`;
    if (extra >= 10) {
      const boosted = payoff(target.balance, target.apr, regular + extra);
      const sooner = base.months - boosted.months;
      const half = fc ? `half of what should be left ${fc.payday ? 'on payday' : 'at the end of the month'}` : 'half of what you have left';
      if (isFinite(base.months) && sooner >= 1) {
        body += ` Adding ${fmt(extra)} a month (${half}) pays it off ${duration(sooner)} sooner`;
        body += base.interest - boosted.interest >= 1 ? ` and saves about ${fmt(base.interest - boosted.interest)} in interest.` : '.';
      } else if (!isFinite(base.months) && isFinite(boosted.months)) {
        body += ` Adding ${fmt(extra)} a month gets it paid off in ${duration(boosted.months)}.`;
      }
    } else if (isFinite(base.months)) {
      body += ` At ${fmt(regular)} a month it is paid off in ${duration(base.months)}.`;
    }
    add('tip', `payoff-${target.id}`, `Pay down ${target.name} first`, body, { worth: Math.max(cost, extra), action: seePlan });
  }

  // Cash back versus interest on the same card.
  for (const e of balanced.filter((x) => cashbackFor(x) > 0 && x.apr > 0)) {
    const interest = interestOf(e);
    const reward = cashbackFor(e);
    if (interest >= reward) {
      add('warn', `cashback-${e.id}`, `Interest is cancelling out ${e.name}'s cash back`, `The balance costs about ${fmt(interest)} a month in interest, more than the ${fmt(reward)} the card earns back. Paying the full statement each month keeps the whole reward.`, { worth: interest - reward });
    } else {
      add('tip', `cashback-${e.id}`, `Interest eats ${pct(interest / reward)} of ${e.name}'s cash back`, `It earns about ${fmt(reward)} a month, but the balance costs ${fmt(interest)} in interest. Paying the full statement each month keeps the whole reward.`, { worth: interest });
    }
  }

  // Monthly interest across cards. With one card, the payoff tip already says what it costs.
  const cards = balanced.filter((e) => e.type === 'credit' && interestOf(e) > 0);
  const cardInterest = cards.reduce((t, e) => t + interestOf(e), 0);
  const toldAlready = cards.length === 1 && cards[0] === target && state.settings.strategy !== 'snowball';
  if (cardInterest >= 1 && !toldAlready) {
    add('tip', 'card-interest', `Card interest costs about ${fmt(cardInterest)} a month`, `That is roughly ${fmt(cardInterest * 12)} a year. Asking your issuer for a lower APR, or moving the balance to a 0% transfer card if you qualify, can cut this.`, { worth: cardInterest });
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
      const one = high.length === 1 ? high[0] : null;
      const how = one
        ? ` Paying ${fmt(ceilTo5(one.balance - one.limit * 0.3 + 0.01))} brings ${one.name} under that.`
        : list ? ` Highest: ${list}.` : '';
      add(overall >= 0.5 ? 'warn' : 'tip', 'utilization', `Credit utilization is ${pct(overall)}`, `Keeping balances under 30% of your limits helps your credit score.${how}`);
    }
  }

  // Pay later plans.
  const bnpl = s.items.filter((e) => e.type === 'bnpl');
  if (bnpl.length >= 3) {
    add('warn', 'bnpl', `${bnpl.length} pay later plans at once`, `Together they take ${fmt(sum(bnpl))} a month. Stacking plans makes it easy to overcommit, so skip new ones until a few finish.`, {
      worth: sum(bnpl), action: { label: 'See plans', do: 'type', type: 'bnpl' },
    });
  }
  const left = (e) => bnplRemaining(e, billMonth(state, e, m));
  const ending = bnpl.filter((e) => left(e) === 1);
  if (ending.length) {
    add('good', 'bnpl-end', ending.length === 1 ? `${ending[0].name} ends this month` : `${ending.length} plans end this month`, `That frees ${fmt(sum(ending))} a month starting ${monthLabel(addMonths(m, 1))}. Send it to savings or your payoff target instead of a new plan.`, { monthly: true, worth: sum(ending) });
  } else if (bnpl.length) {
    const next = [...bnpl].sort((a, b) => left(a) - left(b))[0];
    add('tip', `bnpl-next-${next.id}`, `Next plan to finish: ${next.name}`, `${left(next)} payments left, done after ${monthLabel(bnplEndMonth(next))}. That frees ${fmt(next.payment)} a month.`);
  }

  // Due dates.
  if (m === current) {
    const t = isoDate(today);
    // Roth contributions are optional, so they are never flagged as due or overdue.
    const unpaid = [
      ...s.items.filter((e) => !s.paidMap[e.id] && e.dueDay).map((e) => ({ e, due: dueDate(state, e, m), month: m })),
      ...crossingBills(state, m).filter((x) => !isPaidIn(state, x.e, x.month)),
    ].filter(({ e }) => !OPTIONAL.includes(e.type));
    const late = unpaid.filter((x) => x.due < t);
    const overdue = late.map((x) => x.e);
    const soon = unpaid.filter((x) => x.due >= t && daysBetween(t, x.due) <= 7).sort((a, b) => a.due.localeCompare(b.due));
    const pay = (list) => ({ do: 'paid', bills: list.map((x) => ({ id: x.e.id, month: x.month })) });
    // The bills are part of the id, so hiding this does not hide the next bill to come due.
    const which = (list) => list.map((x) => x.e.id).sort().join('+');
    if (overdue.length) {
      add('alert', `overdue-${which(late)}`, overdue.length === 1 ? `${overdue[0].name} may be overdue` : `${overdue.length} payments may be overdue`, `${names(overdue)} ${overdue.length === 1 ? 'was' : 'were'} due earlier this month. Mark ${overdue.length === 1 ? 'it' : 'them'} paid if you already paid, otherwise pay as soon as you can to avoid late fees.`, {
        monthly: true, now: true, worth: sum(overdue), action: { label: overdue.length === 1 ? 'Mark paid' : 'Mark all paid', ...pay(late) },
      });
    }
    if (soon.length) {
      const onDay = (due) => (startsOnPayday(state) ? dayLabel(due) : `the ${ordinal(Number(due.slice(8)))}`);
      const list = soon.map((x) => `${x.e.name} on ${onDay(x.due)}`).join(', ');
      const total = sum(soon.map((x) => x.e));
      add('warn', `soon-${which(soon)}`, `${fmt(total)} due in the next 7 days`, `${list}.`, {
        monthly: true, now: true, worth: total, action: soon.length === 1 ? { label: 'Mark paid', ...pay(soon) } : { label: 'See bills', do: 'bills' },
      });
    }
  } else if (monthDiff(m, current) > 0) {
    const unpaid = s.items.filter((e) => !s.paidMap[e.id]);
    if (unpaid.length) {
      add('warn', 'unpaid', `${unpaid.length} not marked paid`, `Mark the payments you made in ${monthLabel(m)} as paid to keep your history accurate.`, {
        monthly: true, now: true, action: { label: unpaid.length === 1 ? 'Mark paid' : 'Mark all paid', do: 'paid', bills: unpaid.map((e) => ({ id: e.id, month: m })) },
      });
    }
  }

  // Subscriptions, monthly and yearly.
  const monthlySubs = s.items.filter((e) => e.type === 'subscription' && !isYearly(e));
  const yearlySubs = [...s.items, ...s.upcoming].filter(isYearly);
  const subCount = monthlySubs.length + yearlySubs.length;
  const subYear = sum(monthlySubs) * 12 + sum(yearlySubs);
  const seeSubs = { label: 'See subscriptions', do: 'type', type: 'subscription' };
  if (subCount >= 3 || (B > 0 && subCount && subYear / 12 >= B * 0.05)) {
    const yearlyNote = yearlySubs.length ? ` including ${yearlySubs.length} yearly plan${yearlySubs.length === 1 ? '' : 's'}` : '';
    add('tip', 'subs', `Review your ${subCount} subscription${subCount === 1 ? '' : 's'}`, `They add up to about ${fmt(subYear / 12)} a month, or ${fmt(subYear)} a year${yearlyNote}. Cancel anything you have not used lately.`, { worth: subYear / 12, action: seeSubs });
  }
  const renewing = s.upcoming.filter((e) => nextRenewal(e, billMonth(state, e, m)) === billMonth(state, e, addMonths(m, 1)));
  if (renewing.length) {
    const when = (e) => (e.dueDay ? ` on ${dayLabel(dueDate(state, e, addMonths(m, 1)))}` : '');
    add('tip', 'renewing', renewing.length === 1 ? `${renewing[0].name} renews next month` : `${renewing.length} yearly plans renew next month`, `${renewing.map((e) => `${e.name} (${fmt(e.payment)}${when(e)})`).join(', ')}. Set the money aside now, or cancel before then if you no longer use ${renewing.length === 1 ? 'it' : 'them'}.`, {
      monthly: true, worth: sum(renewing), action: renewing.length === 1 ? { label: 'See plan', do: 'bill', id: renewing[0].id } : seeSubs,
    });
  }

  // Savings: emergency fund coverage, and cash versus high-interest debt.
  const goals = state.goals || [];
  const newGoal = goals.length ? null : { label: 'Set a goal', do: 'new-goal' };
  const savingsItems = s.items.filter((e) => e.type === 'savings');
  const cash = savingsItems.reduce((t, e) => t + (Number(e.balance) || 0), 0);
  const essentials = T - sum(s.items.filter((e) => OPTIONAL.includes(e.type)));
  if (cash > 0 && essentials > 0) {
    const months = Math.round((cash / essentials) * 10) / 10;
    const goal = `${fmt(essentials * 3)} to ${fmt(essentials * 6)}`;
    const costly = s.items.filter((e) => HAS_BALANCE.includes(e.type) && e.balance > 0 && (e.apr || 0) >= 10).sort((a, b) => b.apr - a.apr)[0];
    const bestApy = Math.max(0, ...savingsItems.map((e) => Number(e.apy) || 0));
    if (months < 3) {
      add('tip', 'savings-cover', `Savings cover ${months} month${months === 1 ? '' : 's'} of expenses`, `${fmt(cash)} in savings covers about ${months} months of your ${fmt(essentials)} in monthly expenses. A common goal is 3 to 6 months (${goal}).`, { action: newGoal });
    } else if (costly && cash - essentials * 3 >= 100) {
      const move = Math.min(floorTo5(cash - essentials * 3), costly.balance);
      const saved = (move * ((costly.apr || 0) - bestApy)) / 100;
      add('tip', 'savings-debt', `Your savings could pay down ${costly.name}`, `Your cash earns ${bestApy}% while ${costly.name} charges ${costly.apr}%. Keeping 3 months of expenses (${fmt(essentials * 3)}) and moving ${fmt(move)} to the card would save about ${fmt(saved)} a year in interest.`, { worth: saved / 12 });
    } else {
      add('good', 'savings-cover', `Savings cover ${months} months of expenses`, `${fmt(cash)} in savings covers about ${months} months of your ${fmt(essentials)} in monthly expenses, within or above the common 3 to 6 month goal.`);
    }
  }

  // Everyday spending against category limits.
  const cats = categorySummary(state, m);
  const over = cats.filter((c) => c.limit > 0 && c.spent > c.limit);
  if (over.length) {
    add('warn', `limit-${over.map((c) => c.id).join('+')}`, over.length === 1 ? `${over[0].name} is over its limit` : `${over.length} categories are over their limits`, `${over.map((c) => `${c.name}: ${fmt(c.spent)} of ${fmt(c.limit)}`).join(', ')}. Ease off for the rest of the month, or raise the limit if it was too tight.`, {
      monthly: true,
      worth: over.reduce((t, c) => t + c.spent - c.limit, 0),
      action: over.length === 1 ? { label: 'Change limit', do: 'category', id: over[0].id } : { label: 'See spending', do: 'spending' },
    });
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
          const daily = (c.limit - c.spent) / (dim - day + 1);
          add('tip', `pace-${c.id}`, `${c.name} is on pace for ${fmt(projected)}`, `You have spent ${fmt(c.spent)} of ${fmt(c.limit)} so far. About ${fmt(daily)} a day for the rest of the month keeps it within the limit.`, {
            monthly: true, worth: projected - c.limit, action: { label: 'See purchases', do: 'category', id: c.id },
          });
        }
      }
    }
  }
  const planned = cats.reduce((t, c) => t + (c.limit > 0 ? c.limit : 0), 0);
  if (B > 0 && planned > 0 && T + planned > B) {
    add('warn', 'limits', 'Bills and spending limits are more than your budget', `Bills (${fmt(T)}) plus spending limits (${fmt(planned)}) come to ${fmt(T + planned)}, ${fmt(T + planned - B)} over your ${fmt(B)} budget. Lower a limit or add to this month's budget.`, {
      monthly: true, worth: T + planned - B, action: { label: 'See limits', do: 'spending' },
    });
  }

  // The category that grew the most since last month, compared over the same days.
  if (monthDiff(m, current) >= 0) {
    const tr = spendingTrend(state, m, today);
    const grew = tr.rows
      .filter((r) => r.before >= 20 && r.diff >= 25 && r.pct >= 0.2 && !flagged.has(r.id))
      .sort((a, b) => b.diff - a.diff);
    const up = grew[0];
    if (up) {
      const vs = tr.partial
        ? `${fmt(up.now)} so far, against ${fmt(up.before)} by this point in ${tr.prevName}.`
        : `${fmt(up.now)} in ${tr.monthName}, against ${fmt(up.before)} in ${tr.prevName}.`;
      const also = grew[1] ? ` ${grew[1].name} is up ${pct(grew[1].pct)} too.` : '';
      // A limit to start from: what the category came to last month.
      const before = categorySummary(state, tr.prev).find((c) => c.id === up.id);
      const limit = before ? ceilTo5(before.spent) : null;
      const advice = up.limit > 0 ? ` Your limit is ${fmt(up.limit)}.` : ' A monthly limit helps keep it in check.';
      add('tip', `trend-${up.id}`, `${up.name} up ${pct(up.pct)} from ${tr.prevName}`, vs + also + advice, {
        monthly: true, worth: up.diff, action: up.limit > 0 ? { label: 'See purchases', do: 'category', id: up.id } : { label: 'Set a limit', do: 'category', id: up.id, limit },
      });
    }
  }

  // Roth IRA contributions.
  const roths = s.items.filter((e) => e.type === 'roth');
  const year = Number(m.slice(0, 4));
  const override = state.settings.rothLimit;
  for (const e of roths) {
    const y = rothYear(e, year, override);
    const t = rothToMax(e, m, override);
    const action = { label: 'Edit contribution', do: 'bill', id: e.id };
    if (y.total > y.limit + 0.5) {
      const lower = Math.floor(t.perMonth);
      add('alert', `roth-over-${e.id}`, `${e.name} is set to go over the ${year} limit`, `Planned contributions add up to ${fmt(y.total)}, above the ${fmt(y.limit)} IRS limit. ${lower > 0 ? `Lower it to ${fmt(lower)} a month for the rest of the year.` : 'Stop contributing for the rest of the year.'} Money over the limit is taxed 6% each year until you take it out.`, { monthly: true, worth: ((y.total - y.limit) * 0.06) / 12, action });
    } else if (y.total >= y.limit - 0.5) {
      add('good', `roth-max-${e.id}-${year}`, `${e.name} is on track to max out for ${year}`, `Your planned contributions reach the full ${fmt(y.limit)} limit.`);
    } else if (R > 0) {
      const need = Math.ceil(t.perMonth);
      const more = need - e.payment;
      let body = `You are on pace for ${fmt(y.total)} of the ${fmt(y.limit)} limit. Contributing ${fmt(need)} a month for the last ${t.monthsLeft} month${t.monthsLeft === 1 ? '' : 's'} of the year would max it out`;
      body += more > 0 ? `, ${fmt(more)} more than now.` : '.';
      if (more > R) body += ` That is more than the ${fmt(R)} you have left, so raise it only as your budget allows.`;
      add('tip', `roth-max-${e.id}-${year}`, `Max out ${e.name} for ${year}`, body, { action });
    }
  }
  if (roths.length) {
    const costly = balanced.filter((e) => (e.apr || 0) >= 10).sort((a, b) => b.apr - a.apr)[0];
    if (costly) {
      add('tip', 'roth-debt', 'Weigh high-interest debt against your Roth IRA', `${costly.name} charges ${costly.apr}% APR, well above the roughly 7 to 10% stocks have averaged over the long run. Paying it down first usually gives the better return. Keep in mind that unused Roth IRA room does not carry over to the next year.`);
    }
    const mon = Number(m.slice(5));
    const beforeDeadline = mon < 4 || (mon === 4 && (m !== current || isoDate(today) <= `${year}-04-15`));
    if (beforeDeadline) {
      add('tip', `roth-last-${year - 1}`, `There is still time for ${year - 1}`, `You can make ${year - 1} Roth IRA contributions until the tax deadline, usually April 15, ${year}. Tell your broker which year each contribution is for.`);
    }
  }

  // Missing details that unlock better tips.
  const missing = s.items.filter((e) => HAS_BALANCE.includes(e.type) && (e.balance == null || (e.balance > 0 && e.apr == null)));
  if (missing.length) {
    add('tip', 'details', 'Add balance and APR details', `Add them to ${names(missing)} to get payoff dates and interest savings.`, { action: { label: 'Add details', do: 'bill', id: missing[0].id } });
  }

  // Money toward a goal, once it is clear how much everyday spending leaves. Skipped when
  // something already went to a goal this month.
  let toGoal = false;
  if (m === current && B > 0 && (fc || !(state.purchases || []).length) && !adjustmentsFor(state, m).some((a) => a.goal)) {
    const open = goals
      .map((g) => ({ g, p: goalProgress(g, state, monthKey(today)) }))
      .filter(({ p }) => !p.done)
      .map(({ g, p }) => {
        const monthly = p.perMonth != null && !p.late;
        // A savings account's own monthly transfer already covers part of it.
        const need = monthly ? Math.max(0, p.perMonth - (p.acct ? Number(p.acct.payment) || 0 : 0)) : p.remaining;
        return { g, p, monthly, need };
      })
      .filter((x) => x.need > 0)
      .sort((a, b) => b.monthly - a.monthly || (a.g.by || '').localeCompare(b.g.by || ''))[0];
    const amount = open ? Math.min(extra, ceilTo5(open.need), open.p.remaining) : 0;
    if (amount >= 5) {
      const { g, p, monthly } = open;
      toGoal = true;
      const have = fc
        ? `About ${whole(Math.round(spare))} should be left ${fc.payday ? 'on payday' : 'at the end of the month'}.`
        : `You have ${fmt(spare)} left after bills.`;
      const why = monthly
        ? ` ${fmt(p.perMonth)} a month reaches ${fmt(p.target)} by ${monthLabel(g.by)}.`
        : ` That brings it to ${fmt(p.current + amount)} of ${fmt(p.target)}.`;
      add('tip', `goal-${g.id}`, `Put ${fmt(amount)} toward ${g.name}`, have + why, {
        monthly: true, worth: amount, action: { label: `Add ${whole(amount)}`, do: 'goal', id: g.id, amount },
      });
    }
  }

  // Healthy leftover with no balances to attack.
  if (B > 0 && spare >= B * 0.1 && !balanced.length && !toGoal) {
    const sv = savingsItems[0];
    add('good', 'leftover', `${fmt(R)} left after expenses`, `Moving ${fmt(extra)} to ${sv ? sv.name : 'savings'} this month builds an emergency fund${sv && sv.apy > 0 ? ` and earns ${sv.apy}% APY` : ''}. A common goal is 3 to 6 months of expenses.`, { monthly: true, worth: extra, action: newGoal });
  }

  if (s.items.length && s.items.every((e) => s.paidMap[e.id])) {
    add('good', 'all-paid', 'Everything is paid', `All ${s.items.length} expenses for ${monthLabel(m)} are marked paid.`, { monthly: true });
  }

  if (m === current && !state.settings.calendarExport && s.items.filter((e) => e.dueDay).length >= 2) {
    add('tip', 'calendar', 'Get due date reminders', 'Add your due dates to your phone\'s calendar, with a reminder before each payment.', { action: { label: 'Add to calendar', do: 'calendar' } });
  }

  const last = state.settings.lastExport;
  if (state.expenses.length >= 3 && (!last || today - new Date(last) > 30 * 864e5)) {
    add('tip', 'backup', 'Back up your data', 'Everything lives only in this browser. A backup file keeps it safe if your browser data is ever cleared.', { monthly: true, action: { label: 'Back up', do: 'backup' } });
  }

  // Array.sort keeps ties in the order they were added.
  return recs.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || b.now - a.now || b.worth - a.worth);
}
