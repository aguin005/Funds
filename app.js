import {
  TYPES, HAS_BALANCE, monthKey, addMonths, monthDiff, monthLabel, ordinal,
  isSkipped, paymentsBefore, bnplRemaining, bnplEndMonth, monthSummary, payoff, duration,
  moneyFormatter, buildRecommendations, SORTS, sortExpenses, rothYear, rothLimit,
  daysInMonth, monthTimeline, monthsTimeline, OPTIONAL, isYearly, nextRenewal, monthlyInterest, adjustmentsFor, cashbackFor,
} from './logic.js?v=7';
import { REMINDERS, calendarPlan, buildICS } from './calendar.js?v=7';
import { renderChart } from './chart.js?v=7';

const STORAGE_KEY = 'funds:v1';

/* ---------- state ---------- */

const blank = () => ({
  version: 1,
  budgets: {},
  adjustments: {},
  expenses: [],
  paid: {},
  settings: {
    strategy: 'avalanche',
    currency: 'USD',
    lastExport: null,
    reminder: '1d',
    calendarExport: null,
    sort: 'due',
    paidLast: true,
    rothLimit: null,
    chartRange: '1M',
  },
});

function normalize(d) {
  const b = blank();
  if (!d || typeof d !== 'object') return b;
  return {
    version: 1,
    budgets: d.budgets && typeof d.budgets === 'object' ? d.budgets : {},
    adjustments: d.adjustments && typeof d.adjustments === 'object' ? d.adjustments : {},
    expenses: Array.isArray(d.expenses) ? d.expenses.filter((e) => e && e.id && TYPES[e.type]) : [],
    paid: d.paid && typeof d.paid === 'object' ? d.paid : {},
    settings: { ...b.settings, ...(d.settings || {}) },
  };
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? normalize(JSON.parse(raw)) : blank();
  } catch {
    return blank();
  }
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    toast('Could not save. Browser storage may be full or turned off.');
  }
}

let state = load();
let view = monthKey();
let editingId = null;

/* ---------- helpers ---------- */

const $ = (sel) => document.querySelector(sel);
const fmt = (n) => moneyFormatter(state.settings.currency)(n);
// Whole amounts for short labels, like $2,400.
const fmtWhole = (n) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: state.settings.currency, maximumFractionDigits: 0 }).format(n);
  } catch {
    return fmt(n);
  }
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function parseNumber(v) {
  if (v == null) return null;
  const clean = String(v).replace(/[^0-9.\-]/g, '');
  if (clean === '' || clean === '.' || clean === '-') return null;
  const n = Number(clean);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 8));

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

const ICONS = {
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  alert: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v6M12 17h.01"/></svg>',
  tip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 11v6M12 7h.01"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
};

function downloadFile(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const canShareFile = (file) => matchMedia('(pointer: coarse)').matches
  && !!navigator.canShare && navigator.canShare({ files: [file] });
const REC_ICON = { alert: ICONS.alert, warn: ICONS.alert, tip: ICONS.tip, good: ICONS.check };

/* ---------- rendering ---------- */

let recsExpanded = false;
let showYearly = false;
let series = null;

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function setHero(label, value, negative) {
  $('#remainingLabel').textContent = label;
  const big = $('#remaining');
  big.textContent = value;
  big.classList.toggle('is-negative', negative);
}

function setDelta(text, tone = '') {
  const d = $('#delta');
  d.textContent = text;
  d.className = `delta ${tone}`;
}

// The hero when nobody is scrubbing the chart: this month's money left.
function heroDefault() {
  const s = monthSummary(state, view);
  const B = s.budget.amount;
  setHero(s.remaining < 0 ? 'Over budget by' : 'Left after expenses', fmt(Math.abs(s.remaining)), s.remaining < 0);
  $('#scrubReadout').textContent = '';

  if (series && series.mode === 'line') {
    const first = series.points[0];
    const last = series.points[series.points.length - 1];
    const diff = Math.round((last.value - first.value) * 100) / 100;
    if (Math.abs(diff) < 0.01) {
      setDelta(`No change through ${monthLabel(last.month, true)}`);
    } else {
      setDelta(`${diff > 0 ? '▲' : '▼'} ${fmt(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} left by ${monthLabel(last.month, true)}`, diff > 0 ? 'up' : 'down');
    }
    return;
  }
  if (B > 0) {
    setDelta(`${fmt(s.total)} committed · ${Math.round((s.total / B) * 100)}% of budget`, s.total > B ? 'down' : 'up');
  } else {
    setDelta(s.total ? `${fmt(s.total)} committed, set a budget` : 'Set a budget to get started');
  }
}

function buildSeries() {
  const range = state.settings.chartRange || '1M';
  const lime = cssVar('--lime');
  const red = cssVar('--red');
  const zero = fmtWhole(0);

  if (range === '1M') {
    const t = monthTimeline(state, view);
    const [y, mo] = view.split('-').map(Number);
    const short = new Date(y, mo - 1, 1).toLocaleDateString(undefined, { month: 'short' });
    const points = t.points.map((p) => ({ ...p, label: `${short} ${p.day}` }));
    const end = points[points.length - 1].value;
    return {
      mode: 'step',
      start: t.start,
      points,
      marker: view === monthKey() ? new Date().getDate() - 1 : null,
      color: end < 0 ? red : lime,
      zeroLabel: zero,
      summary: `Money left through ${monthLabel(view)}, from ${fmt(t.start)} down to ${fmt(end)} as payments come due.`,
    };
  }

  const n = { '3M': 3, '6M': 6, '1Y': 12 }[range] || 6;
  const points = monthsTimeline(state, view, n).map((p) => ({ ...p, label: monthLabel(p.month, true) }));
  return {
    mode: 'line',
    points,
    marker: null,
    color: points.some((p) => p.value < 0) ? red : lime,
    zeroLabel: zero,
    summary: `Money left after expenses for ${n} months from ${monthLabel(view)}: ${points.map((p) => `${p.label} ${fmt(p.value)}`).join(', ')}.`,
  };
}

function onScrub(i) {
  const p = series.points[i];
  let label;
  let detail;
  if (series.mode === 'step') {
    label = `Left on ${p.label}`;
    const due = p.items;
    detail = due.length
      ? due.slice(0, 2).map((e) => `${e.name} −${fmt(e.payment)}`).join(', ') + (due.length > 2 ? ` and ${due.length - 2} more` : '')
      : 'Nothing due this day';
  } else {
    label = `Left in ${monthLabel(p.month)}`;
    detail = `${fmt(p.total)} in expenses, ${fmt(p.budget)} budget`;
  }
  setHero(label, fmt(p.value), p.value < 0);
  setDelta(detail);
  $('#scrubReadout').textContent = `${label}: ${fmt(p.value)}. ${detail}.`;
}

const chartHandlers = { onScrub, onEnd: heroDefault };

function renderChartArea() {
  series = buildSeries();
  heroDefault();
  renderChart($('#chart'), series, chartHandlers);
  const range = state.settings.chartRange || '1M';
  document.querySelectorAll('#ranges button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.range === range)));
}

function render() {
  const s = monthSummary(state, view);
  const isCurrent = view === monthKey();

  const label = $('#monthLabel');
  label.innerHTML = `<span class="m-long">${esc(monthLabel(view))}</span><span class="m-short">${esc(monthLabel(view, true))}</span>`;
  label.classList.toggle('is-current', isCurrent);
  label.setAttribute('aria-label', `${monthLabel(view)}${isCurrent ? '' : ', tap to jump to this month'}`);

  $('#setup').hidden = Object.keys(state.budgets).length > 0;

  safely('chart', renderChartArea);

  $('#budgetValue').textContent = fmt(s.budget.amount);
  const extras = [];
  if (s.budget.adjust) extras.push(`${s.budget.adjust > 0 ? '+' : '\u2212'}${fmt(Math.abs(s.budget.adjust))} this month`);
  if (s.budget.rewards) extras.push(`+${fmt(s.budget.rewards)} cash back`);
  $('#budgetFrom').textContent = extras.length
    ? extras.join(', ')
    : s.budget.from && s.budget.from !== view ? `Carried over from ${monthLabel(s.budget.from)}` : '';
  $('#countValue').textContent = s.items.length ? String(s.items.length) : '';
  $('#dueValue').textContent = fmt(s.due);
  $('#paidValue').textContent = `${fmt(s.paid)} paid so far`;

  safely('recommendations', renderRecs);
  safely('expenses', () => renderList(s));
  safely('breakdown', () => renderBreakdown(s));
  safely('settings', renderSettings);
}

// Draw each part of the page on its own, so one failure cannot blank everything.
function safely(name, fn) {
  try {
    fn();
  } catch (err) {
    console.error(`Funds: could not show ${name}`, err);
    const box = $('#bootError');
    if (box && box.hidden) {
      box.hidden = false;
      $('#bootErrorDetail').textContent = `Could not show ${name}: ${err && err.message ? err.message : err}`;
    }
  }
}

function renderRecs() {
  const recs = buildRecommendations(state, view);
  // The most urgent come first, so the top three are the ones worth seeing.
  const shown = recsExpanded ? recs : recs.slice(0, 3);
  $('#recs').innerHTML = shown.map((r) => `
    <li class="rec ${r.level}">
      <span class="rec-icon">${REC_ICON[r.level]}</span>
      <div><h3>${esc(r.title)}</h3><p>${esc(r.body)}</p></div>
    </li>`).join('');
  const more = $('#recsMore');
  more.hidden = recs.length <= 3;
  more.textContent = recsExpanded ? 'Show less' : `Show all ${recs.length}`;
}

// One short subtitle line per row: when it is due and the single most useful detail.
function metaFor(e, skipped = false, late = false) {
  const bits = [];
  const day = e.dueDay ? ordinal(e.dueDay) : null;

  if (skipped) {
    bits.push('<span>Not counted this month</span>');
    if (e.type === 'bnpl') {
      const left = bnplRemaining(e, view);
      bits.push(`<span>${left} payment${left === 1 ? '' : 's'} from ${esc(monthLabel(addMonths(view, 1), true))}</span>`);
    }
    return bits.join('');
  }

  if (late) bits.push(`<span class="flag">Was due ${day}</span>`);
  else if (day) bits.push(`<span>${OPTIONAL.includes(e.type) ? 'On the' : 'Due'} ${day}</span>`);

  if (e.type === 'bnpl') {
    const left = bnplRemaining(e, view);
    bits.push(`<span>${left === 1 ? 'Last payment' : `${left} payments left`}</span>`);
  } else if (cashbackFor(e) > 0 && !(e.balance > 0)) {
    bits.push(`<span>${e.cashback}% cash back</span>`);
  } else if (HAS_BALANCE.includes(e.type) && e.balance != null) {
    bits.push(`<span>${fmtWhole(e.balance)}${e.apr != null ? ` at ${e.apr}%` : ' balance'}</span>`);
  } else if (e.type === 'savings') {
    bits.push(`<span>${e.balance > 0 ? `${fmtWhole(e.balance)}${e.apy > 0 ? ` at ${e.apy}% APY` : ''}` : 'Savings'}</span>`);
  } else if (isYearly(e)) {
    bits.push('<span>Yearly</span>');
  } else if (e.type === 'roth') {
    const y = rothYear(e, Number(view.slice(0, 4)), state.settings.rothLimit);
    bits.push(`<span class="${y.total > y.limit + 0.5 ? 'flag' : ''}">${fmtWhole(y.total)} of ${fmtWhole(y.limit)}</span>`);
  } else {
    bits.push(`<span>${e.recurring || HAS_BALANCE.includes(e.type) ? esc(TYPES[e.type].label) : 'One time'}</span>`);
  }
  return bits.join('');
}

// Subtitle for a yearly subscription that renews in another month.
function upcomingMeta(e) {
  const when = nextRenewal(e, view);
  const [y, mo] = when.split('-').map(Number);
  const opts = e.dueDay ? { month: 'short', day: 'numeric' } : { month: 'long' };
  const date = new Date(y, mo - 1, Math.min(e.dueDay || 1, daysInMonth(when))).toLocaleDateString(undefined, opts);
  return `<span>Renews ${esc(date)}</span><span>Yearly</span>`;
}

const monthName = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString(undefined, { month: 'long' }); };

// Unpaid and past its due day in the current month. Contributions and transfers are never late.
function isLate(e, paidMap) {
  return !paidMap[e.id] && view === monthKey() && e.dueDay && !OPTIONAL.includes(e.type)
    && Math.min(e.dueDay, daysInMonth(view)) < new Date().getDate();
}

// Longer details shown at the top of the edit sheet.
function detailFor(e) {
  if (e.type === 'savings') {
    const per = monthlyInterest(e.balance, e.apy);
    const note = 'Only the monthly transfer counts toward your budget; the balance is savings.';
    return per > 0 ? `Earns about ${fmt(per)} a month (${fmt(per * 12)} a year) at ${e.apy}% APY. ${note}` : `${note} Add a balance and APY to see the interest it earns.`;
  }
  if (isYearly(e)) {
    const when = nextRenewal(e, view);
    return `Renews in ${monthLabel(when)}${e.dueDay ? ` on the ${ordinal(e.dueDay)}` : ''} for ${fmt(e.payment)}, about ${fmt(e.payment / 12)} a month.`;
  }
  if (e.type === 'bnpl') {
    const left = bnplRemaining(e, view);
    return left === 1 ? 'Last payment this month.' : `${left} payments left, the last in ${monthLabel(bnplEndMonth(e))}.`;
  }
  if (HAS_BALANCE.includes(e.type)) {
    const parts = [];
    if (e.balance > 0) {
      const p = payoff(e.balance, e.apr, e.payment);
      parts.push(isFinite(p.months)
        ? `Paid off in ${duration(p.months)} at this payment${p.interest >= 1 ? `, with about ${fmt(p.interest)} in interest` : ''}.`
        : 'This payment does not cover the interest, so the balance will grow.');
      if (e.type === 'credit' && e.limit > 0) parts.push(`${Math.round((e.balance / e.limit) * 100)}% of your limit is used.`);
    }
    const reward = cashbackFor(e);
    if (reward > 0) {
      const spend = e.cardSpend > 0 ? e.cardSpend : e.payment;
      parts.push(`Earns about ${fmt(reward)} a month in cash back (${e.cashback}% of ${fmt(spend)}), ${fmt(reward * 12)} a year${e.cashbackToBudget === false ? '. It is not added to your budget.' : ', added to your budget each month.'}`);
    }
    if (parts.length) return parts.join(' ');
  }
  if (e.type === 'roth') {
    const year = Number(view.slice(0, 4));
    const y = rothYear(e, year, state.settings.rothLimit);
    return `${fmt(y.total)} of the ${fmt(y.limit)} limit planned for ${year}.`;
  }
  return '';
}

function renderList(s) {
  const { sort, paidLast } = state.settings;
  const ordered = sortExpenses(s.items, sort, s.paidMap, paidLast);
  // Plans not counted this month always sit at the end of the list.
  const skipped = sortExpenses(s.skipped, sort);

  const total = s.items.length + skipped.length;
  $('#empty').hidden = total + s.upcoming.length > 0;
  $('#listTools').hidden = total < 2;
  $('#sortSelect').value = SORTS[sort] ? sort : 'due';
  $('#paidLastBtn').setAttribute('aria-pressed', String(!!paidLast));

  const counted = ordered.map((e) => {
    const isPaid = !!s.paidMap[e.id];
    const late = isLate(e, s.paidMap);
    const verb = { roth: ['Mark contributed', 'Mark not contributed'], savings: ['Mark transferred', 'Mark not transferred'] }[e.type] || ['Mark paid', 'Mark unpaid'];
    return `
      <li class="item ${isPaid ? 'is-paid' : ''} ${late ? 'is-late' : ''}" data-id="${esc(e.id)}">
        <button class="check" type="button" data-action="toggle" aria-pressed="${isPaid}" aria-label="${isPaid ? verb[1] : verb[0]}: ${esc(e.name)}">
          <span>${ICONS.check}</span>
        </button>
        <button class="item-main" type="button" data-action="edit" aria-label="Edit ${esc(e.name)}">
          <span class="item-text"><span class="item-name">${esc(e.name)}</span><span class="item-meta">${metaFor(e, false, late)}</span></span>
          <span class="amt-pill">${fmt(e.payment)}</span>
        </button>
      </li>`;
  });
  const notCounted = skipped.map((e) => `
      <li class="item is-skipped" data-id="${esc(e.id)}">
        <button class="check include" type="button" data-action="include" aria-label="Count ${esc(e.name)} in ${esc(monthLabel(view))}">
          <span>${ICONS.plus}</span>
        </button>
        <button class="item-main" type="button" data-action="edit" aria-label="Edit ${esc(e.name)}">
          <span class="item-text"><span class="item-name">${esc(e.name)}</span><span class="item-meta">${metaFor(e, true)}</span></span>
          <span class="amt-pill">${fmt(e.payment)}</span>
        </button>
      </li>`);
  // Yearly subscriptions that renew in other months, behind a toggle.
  const yearly = [];
  if (s.upcoming.length) {
    const n = s.upcoming.length;
    yearly.push(`<li class="list-toggle"><button type="button" data-action="toggle-yearly" aria-expanded="${showYearly}"><span>${n} yearly subscription${n === 1 ? ' renews' : 's renew'} in other months</span>${ICONS.down}</button></li>`);
    if (showYearly) {
      yearly.push(...s.upcoming.map((e) => `
      <li class="item is-upcoming" data-id="${esc(e.id)}">
        <span class="slot-icon">${ICONS.calendar}</span>
        <button class="item-main" type="button" data-action="edit" aria-label="Edit ${esc(e.name)}">
          <span class="item-text"><span class="item-name">${esc(e.name)}</span><span class="item-meta">${upcomingMeta(e)}</span></span>
          <span class="amt-pill">${fmt(e.payment)}</span>
        </button>
      </li>`));
    }
  }
  $('#list').innerHTML = [...counted, ...notCounted, ...yearly].join('');
}

function renderBreakdown(s) {
  const totals = {};
  for (const e of s.items) totals[e.type] = (totals[e.type] || 0) + e.payment;
  const rows = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  $('#breakdownSection').hidden = rows.length === 0;
  if (!rows.length) return;
  const base = Math.max(s.budget.amount, s.total) || 1;
  const share = (amt) => {
    if (!(s.budget.amount > 0)) return '';
    const p = (amt / s.budget.amount) * 100;
    return ` · ${p > 0 && p < 1 ? '<1' : Math.round(p)}%`;
  };
  $('#breakdown').innerHTML = rows.map(([type, amt]) => `
    <li>
      <button class="brk-row" type="button" data-type="${type}" aria-label="${esc(TYPES[type].label)}, ${fmt(amt)}. Show these expenses">
        <span class="brk-top"><span class="brk-name">${esc(TYPES[type].label)}</span><span class="brk-right"><span class="brk-amt">${fmt(amt)}${esc(share(amt))}</span>${ICONS.chev}</span></span>
        <span class="brk-bar"><span style="width:${(amt / base) * 100}%"></span></span>
      </button>
    </li>`).join('');
}

function renderSettings() {
  const { strategy, currency, lastExport } = state.settings;
  document.querySelectorAll('input[name="strategy"]').forEach((r) => { r.checked = r.value === strategy; });
  $('#strategyHelp').textContent = strategy === 'snowball'
    ? 'Snowball: pay off the smallest balance first for quick wins.'
    : 'Avalanche: pay off the highest APR first to pay the least interest.';
  $('#currency').value = currency;
  const limitInput = $('#rothLimit');
  const year = Number(view.slice(0, 4));
  limitInput.placeholder = `IRS limit for ${year}: ${fmt(rothLimit(year))}`;
  if (document.activeElement !== limitInput) limitInput.value = state.settings.rothLimit ?? '';
  $('#lastBackup').textContent = lastExport
    ? `Last backup ${new Date(lastExport).toLocaleDateString()}.`
    : 'No backup yet.';
}

/* ---------- expense dialog ---------- */

const expenseDialog = $('#expenseDialog');
const expenseForm = $('#expenseForm');

$('#renewMonth').innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${esc(new Date(2000, i, 1).toLocaleDateString(undefined, { month: 'long' }))}</option>`).join('');

$('#typeChips').innerHTML = Object.entries(TYPES).map(([key, t]) => `
  <label><input type="radio" name="type" value="${key}"><span>${esc(t.label)}</span></label>`).join('');

function syncTypeFields() {
  const type = expenseForm.elements.type.value;
  expenseForm.querySelectorAll('[data-show]').forEach((el) => {
    el.hidden = !el.dataset.show.split(' ').includes(type);
  });
  const yearly = type === 'subscription' && expenseForm.elements.billing.value === 'yearly';
  expenseForm.querySelectorAll('[data-yearly]').forEach((el) => { el.hidden = !yearly; });
  if (yearly) $('#recurringRow').hidden = true;
  $('#paymentLabel').textContent = yearly ? 'Yearly price'
    : { roth: 'Monthly contribution', savings: 'Monthly transfer' }[type] || 'Monthly payment';
  $('#dueLabel').textContent = yearly ? 'Renewal day'
    : { roth: 'Contribution day', savings: 'Transfer day' }[type] || 'Due day';
  $('#balanceLabel').textContent = type === 'savings' ? 'Balance' : 'Current balance';
  $('#rateLabel').textContent = type === 'savings' ? 'APY %' : 'APR %';
  expenseForm.elements.payment.placeholder = { credit: 'Minimum or planned', savings: '0 if none' }[type] || '0.00';
  expenseForm.elements.apr.placeholder = type === 'savings' ? '3.6' : '24.99';
  const earns = type === 'credit' && parseNumber(expenseForm.elements.cashback.value) > 0;
  expenseForm.querySelectorAll('[data-cashback]').forEach((el) => { el.hidden = !earns; });
  syncIncludeFields();
}

function syncIncludeFields() {
  const include = expenseForm.elements.includeMonth.checked;
  $('#paymentsLeftLabel').textContent = include
    ? 'Payments left, including this month'
    : `Payments left, starting ${monthLabel(addMonths(view, 1))}`;
}

function openExpense(id = null) {
  editingId = id;
  const e = id ? state.expenses.find((x) => x.id === id) : null;
  const f = expenseForm.elements;
  expenseForm.reset();
  $('#formError').textContent = '';
  expenseForm.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));

  $('#expenseTitle').textContent = e ? 'Edit expense' : 'Add expense';
  $('#expenseDetail').textContent = e ? detailFor(e) : '';
  $('#removeBtn').hidden = !e;
  f.type.value = e ? e.type : 'credit';
  f.name.value = e ? e.name : '';
  f.payment.value = e ? e.payment : '';
  f.dueDay.value = e?.dueDay ?? '';
  f.balance.value = e?.balance ?? '';
  f.apr.value = (e?.type === 'savings' ? e.apy : e?.apr) ?? '';
  f.billing.value = e && isYearly(e) ? 'yearly' : 'monthly';
  f.renewMonth.value = String(e?.renewMonth || Number(view.slice(5)));
  f.limit.value = e?.limit ?? '';
  f.cashback.value = e?.cashback ?? '';
  f.cardSpend.value = e?.cardSpend ?? '';
  f.cashbackToBudget.checked = e ? e.cashbackToBudget !== false : true;
  f.paymentsLeft.value = e && e.type === 'bnpl' ? bnplRemaining(e, view) : '';
  f.recurring.checked = e ? !!e.recurring : true;
  f.includeMonth.checked = !(e && isSkipped(e, view));
  const year = view.slice(0, 4);
  f.rothExtra.value = e?.extra?.[year] ?? '';
  f.catchUp.checked = !!e?.catchUp;
  $('#rothExtraLabel').textContent = `Other contributions in ${year}`;
  $('#catchUpLabel').textContent = `I'm 50 or older in ${year} (adds ${fmt(rothLimit(year, true) - rothLimit(year))} to the limit)`;
  $('#includeLabel').textContent = `Count it in ${monthLabel(view)}`;
  $('#includeHint').textContent = e && e.type === 'bnpl' && monthDiff(e.start, view) > 0
    ? 'Turn off to skip this month. The remaining payments move back one month.'
    : 'Turn off if the first payment is due next month.';
  syncTypeFields();
  expenseDialog.showModal();
  if (!e && matchMedia('(pointer: fine)').matches) f.name.focus();
}

function closeDialog(d) {
  if (d.open) d.close();
}

function fail(input, msg) {
  $('#formError').textContent = msg;
  input.setAttribute('aria-invalid', 'true');
  input.focus();
}

expenseForm.addEventListener('input', (ev) => {
  if (ev.target.name === 'cashback') syncTypeFields();
});

expenseForm.addEventListener('change', (ev) => {
  if (ev.target.name === 'type' || ev.target.name === 'billing') syncTypeFields();
  if (ev.target.name === 'includeMonth') syncIncludeFields();
});

expenseForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = expenseForm.elements;
  expenseForm.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));

  const type = f.type.value;
  const name = f.name.value.trim();
  const payment = parseNumber(f.payment.value);
  const dueRaw = parseInt(f.dueDay.value, 10);

  if (!name) return fail(f.name, 'Give this expense a name.');
  // A savings account can be tracked for its balance alone, so its transfer may be zero.
  if (type === 'savings' ? payment != null && payment < 0 : !(payment > 0)) {
    return fail(f.payment, type === 'savings' ? 'Enter a transfer of zero or more.' : 'Enter an amount greater than zero.');
  }
  if (f.dueDay.value && !(dueRaw >= 1 && dueRaw <= 31)) return fail(f.dueDay, 'Due day should be between 1 and 31.');

  const existing = editingId ? state.expenses.find((x) => x.id === editingId) : null;
  const e = existing ? { ...existing } : { id: uid(), start: view };

  e.name = name.slice(0, 40);
  e.type = type;
  e.payment = payment || 0;
  e.dueDay = f.dueDay.value ? dueRaw : null;

  if (HAS_BALANCE.includes(type) || type === 'savings') {
    const balance = parseNumber(f.balance.value);
    const rate = parseNumber(f.apr.value);
    if (balance != null && balance < 0) return fail(f.balance, 'Balance cannot be negative.');
    if (rate != null && (rate < 0 || rate > 100)) return fail(f.apr, `${type === 'savings' ? 'APY' : 'APR'} should be between 0 and 100.`);
    e.balance = balance;
    e.apr = type === 'savings' ? null : rate;
    e.apy = type === 'savings' ? rate : null;
  } else {
    e.balance = null;
    e.apr = null;
    e.apy = null;
  }

  if (type === 'credit') {
    const limit = parseNumber(f.limit.value);
    const rate = parseNumber(f.cashback.value);
    const spend = parseNumber(f.cardSpend.value);
    if (rate != null && (rate < 0 || rate > 20)) return fail(f.cashback, 'Cash back should be between 0 and 20%.');
    if (spend != null && spend < 0) return fail(f.cardSpend, 'Spending cannot be negative.');
    e.limit = limit > 0 ? limit : null;
    e.cashback = rate > 0 ? rate : null;
    e.cardSpend = rate > 0 && spend > 0 ? spend : null;
    e.cashbackToBudget = f.cashbackToBudget.checked;
  } else {
    e.limit = null;
    delete e.cashback;
    delete e.cardSpend;
    delete e.cashbackToBudget;
  }

  if (type === 'bnpl') {
    const include = f.includeMonth.checked;
    const left = parseInt(f.paymentsLeft.value, 10);
    if (!(left >= 1 && left <= 120)) {
      return fail(f.paymentsLeft, include
        ? 'Enter how many payments are left, including this month.'
        : 'Enter how many payments are left, starting next month.');
    }
    const skip = new Set(type === existing?.type ? e.skip || [] : []);
    if (include) skip.delete(view);
    else skip.add(view);
    e.skip = [...skip].sort();
    // Store the count relative to the plan's start month so earlier months keep their history.
    e.paymentsLeft = left + paymentsBefore(e, view);
    e.recurring = true;
    if (!include && state.paid[view]) delete state.paid[view][e.id];
  } else {
    e.paymentsLeft = null;
    delete e.skip;
    e.recurring = HAS_BALANCE.includes(type) ? true : f.recurring.checked;
  }

  if (type === 'subscription' && f.billing.value === 'yearly') {
    const renew = parseInt(f.renewMonth.value, 10);
    if (!(renew >= 1 && renew <= 12)) return fail(f.renewMonth, 'Pick the month it renews.');
    e.billing = 'yearly';
    e.renewMonth = renew;
    e.recurring = true;
  } else {
    delete e.billing;
    delete e.renewMonth;
  }

  if (type === 'roth') {
    const extra = parseNumber(f.rothExtra.value);
    if (extra != null && extra < 0) return fail(f.rothExtra, 'Other contributions cannot be negative.');
    const year = view.slice(0, 4);
    e.extra = { ...(existing?.type === 'roth' ? existing.extra : {}) };
    if (extra > 0) e.extra[year] = extra;
    else delete e.extra[year];
    e.catchUp = f.catchUp.checked;
  } else {
    delete e.extra;
    delete e.catchUp;
  }

  if (existing) {
    state.expenses = state.expenses.map((x) => (x.id === e.id ? e : x));
  } else {
    state.expenses.push(e);
  }
  save();
  closeDialog(expenseDialog);
  render();
  toast(existing ? 'Saved' : `Added ${e.name}`);
});

$('#removeBtn').addEventListener('click', () => {
  const e = state.expenses.find((x) => x.id === editingId);
  if (!e) return;
  const startedEarlier = monthDiff(e.start, view) > 0;
  const msg = startedEarlier
    ? `Remove ${e.name} from ${monthLabel(view)} onward? Earlier months keep it in their history.`
    : `Delete ${e.name}?`;
  if (!confirm(msg)) return;

  if (startedEarlier) {
    state.expenses = state.expenses.map((x) => (x.id === e.id ? { ...x, end: addMonths(view, -1) } : x));
    for (const [m, map] of Object.entries(state.paid)) {
      if (monthDiff(view, m) >= 0) delete map[e.id];
    }
  } else {
    state.expenses = state.expenses.filter((x) => x.id !== e.id);
    for (const map of Object.values(state.paid)) delete map[e.id];
  }
  save();
  closeDialog(expenseDialog);
  render();
  toast(`Removed ${e.name}`);
});

/* ---------- budget dialog ---------- */

const budgetDialog = $('#budgetDialog');
const budgetForm = $('#budgetForm');

const adjustForm = $('#adjustForm');

function renderBudgetSheet() {
  const s = monthSummary(state, view);
  const name = monthName(view);
  $('#budgetTitle').textContent = `${name} budget`;
  $('#budgetTotal').textContent = fmt(s.budget.amount);
  let breakdown = `${fmt(s.budget.base)} monthly budget`;
  if (s.budget.adjust) breakdown += ` ${s.budget.adjust > 0 ? '+' : '\u2212'} ${fmt(Math.abs(s.budget.adjust))} for ${name}`;
  if (s.budget.rewards) breakdown += ` + ${fmt(s.budget.rewards)} cash back`;
  $('#budgetBreak').textContent = s.budget.adjust || s.budget.rewards
    ? breakdown
    : s.budget.from && s.budget.from !== view ? `Monthly budget, carried over from ${monthLabel(s.budget.from)}` : 'Monthly budget';
  $('#adjustLabel').textContent = `Change ${name} only`;
  $('#adjustSubmit').textContent = adjustForm.elements.sign.value === 'sub' ? `Subtract from ${name}` : `Add to ${name}`;
  $('#adjList').innerHTML = adjustmentsFor(state, view).map((a) => `
    <li>
      <span class="adj-amt ${a.amount >= 0 ? 'up' : 'down'}">${a.amount >= 0 ? '+' : '\u2212'}${fmt(Math.abs(a.amount))}</span>
      <span class="adj-note">${esc(a.note || (a.amount >= 0 ? 'Added' : 'Subtracted'))}</span>
      <button class="icon-btn" type="button" data-adj="${esc(a.id)}" aria-label="Remove this change"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </li>`).join('');
}

// sign: 'add' or 'sub' when opened from the quick + and - buttons.
function openBudget(sign = null) {
  adjustForm.reset();
  budgetForm.reset();
  $('#budgetError').textContent = '';
  $('#adjustError').textContent = '';
  if (sign === 'add' || sign === 'sub') adjustForm.elements.sign.value = sign;
  budgetForm.elements.budget.value = monthSummary(state, view).budget.base || '';
  renderBudgetSheet();
  budgetDialog.showModal();
  if (sign) adjustForm.elements.amount.focus();
}

adjustForm.addEventListener('change', (ev) => {
  if (ev.target.name === 'sign') renderBudgetSheet();
});

adjustForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = adjustForm.elements;
  const amount = parseNumber(f.amount.value);
  if (!(amount > 0)) {
    $('#adjustError').textContent = 'Enter an amount greater than zero.';
    f.amount.setAttribute('aria-invalid', 'true');
    f.amount.focus();
    return;
  }
  const signed = f.sign.value === 'sub' ? -amount : amount;
  (state.adjustments[view] ||= []).push({ id: uid(), amount: signed, note: f.note.value.trim().slice(0, 40) });
  save();
  closeDialog(budgetDialog);
  render();
  toast(`${signed > 0 ? 'Added' : 'Subtracted'} ${fmt(amount)} ${signed > 0 ? 'to' : 'from'} ${monthName(view)}`);
});

$('#adjList').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-adj]');
  if (!btn) return;
  const left = adjustmentsFor(state, view).filter((a) => a.id !== btn.dataset.adj);
  if (left.length) state.adjustments[view] = left;
  else delete state.adjustments[view];
  save();
  render();
  renderBudgetSheet();
  toast('Change removed');
});

function setBudget(value) {
  state.budgets[view] = value;
  save();
  render();
}

budgetForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const v = parseNumber(budgetForm.elements.budget.value);
  if (v == null || v < 0) {
    $('#budgetError').textContent = 'Enter an amount of zero or more.';
    budgetForm.elements.budget.setAttribute('aria-invalid', 'true');
    return;
  }
  budgetForm.elements.budget.removeAttribute('aria-invalid');
  closeDialog(budgetDialog);
  setBudget(v);
  toast('Budget saved');
});

$('#setupForm').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const input = $('#setupBudget');
  const v = parseNumber(input.value);
  if (v == null || v <= 0) {
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  setBudget(v);
  toast('Budget saved. Now add your expenses.');
});

/* ---------- calendar dialog ---------- */

const calendarDialog = $('#calendarDialog');
const calendarForm = $('#calendarForm');

$('#calReminder').innerHTML = Object.entries(REMINDERS)
  .map(([key, r]) => `<option value="${key}">${esc(r.label)}</option>`).join('');

// Events start in the month being viewed, but never in a past month.
const calendarFrom = () => (monthDiff(monthKey(), view) > 0 ? view : monthKey());

function calendarMeta(e, plan) {
  if (!plan) return 'Add a due day to include it';
  if (plan.kind === 'monthly') return `${ordinal(e.dueDay)} of each month`;
  if (plan.kind === 'yearly') return `Every year on ${monthName(plan.first)} ${e.dueDay}, next in ${monthLabel(plan.first, true)}`;
  if (e.type === 'bnpl') {
    const n = plan.months.length;
    return `${n} payment${n === 1 ? '' : 's'} on the ${ordinal(e.dueDay)}, last in ${monthLabel(plan.months[n - 1], true)}`;
  }
  return `One time, ${monthLabel(plan.months[0], true)} ${ordinal(e.dueDay)}`;
}

function openCalendar() {
  const from = calendarFrom();
  $('#calFrom').textContent = monthLabel(from);
  $('#calReminder').value = REMINDERS[state.settings.reminder] ? state.settings.reminder : '1d';
  $('#calError').textContent = '';

  const rows = state.expenses
    .map((e) => ({ e, plan: calendarPlan(e, from) }))
    // Keep expenses that are missing a due day too, so the user knows why they are left out.
    .filter(({ e, plan }) => plan || (!e.dueDay && calendarPlan({ ...e, dueDay: 1 }, from)))
    .sort((a, b) => (a.e.dueDay || 99) - (b.e.dueDay || 99) || a.e.name.localeCompare(b.e.name));

  $('#calList').innerHTML = rows.length
    ? rows.map(({ e, plan }) => `
      <li>
        <label class="cal-item ${plan ? '' : 'is-disabled'}">
          <input type="checkbox" value="${esc(e.id)}" ${plan ? 'checked' : 'disabled'}>
          <span class="cal-text"><span class="cal-name">${esc(e.name)}</span><span class="cal-meta">${esc(calendarMeta(e, plan))}</span></span>
          <span class="cal-amt">${fmt(e.payment)}</span>
        </label>
      </li>`).join('')
    : '<li class="empty-row muted small">No upcoming payments yet. Add expenses with a due day first.</li>';

  $('#calShare').hidden = !canShareFile(new File([''], 'test.ics', { type: 'text/calendar' }));
  calendarDialog.showModal();
}

function makeCalendarFile() {
  $('#calError').textContent = '';
  const ids = [...$('#calList').querySelectorAll('input:checked')].map((i) => i.value);
  if (!ids.length) {
    $('#calError').textContent = 'Choose at least one payment.';
    return null;
  }
  const reminder = $('#calReminder').value;
  const chosen = state.expenses.filter((e) => ids.includes(e.id));
  const { ics, count } = buildICS(chosen, { from: calendarFrom(), reminder, fmt });
  if (!count) {
    $('#calError').textContent = 'None of those payments have upcoming due dates.';
    return null;
  }
  state.settings.reminder = reminder;
  return { file: new File([ics], 'funds-due-dates.ics', { type: 'text/calendar' }), count };
}

function finishCalendar(count, msg) {
  state.settings.calendarExport = new Date().toISOString();
  save();
  closeDialog(calendarDialog);
  render();
  toast(msg || `Calendar file ready with ${count} payment${count === 1 ? '' : 's'}. Open it to add them.`);
}

calendarForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const out = makeCalendarFile();
  if (!out) return;
  downloadFile(out.file);
  finishCalendar(out.count);
});

$('#calShare').addEventListener('click', async () => {
  const out = makeCalendarFile();
  if (!out) return;
  try {
    await navigator.share({ files: [out.file], title: 'Funds due dates' });
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    $('#calError').textContent = 'Sharing did not work on this device. Try Download instead.';
    return;
  }
  finishCalendar(out.count, 'Calendar file shared');
});

$('#calendarBtn').addEventListener('click', openCalendar);

/* ---------- shared dialog behavior ---------- */

/* ---------- settings sheet ---------- */

const settingsDialog = $('#settingsDialog');
$('#settingsBtn').addEventListener('click', () => {
  renderSettings();
  settingsDialog.showModal();
});

/* ---------- chart controls ---------- */

$('#ranges').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-range]');
  if (!btn) return;
  state.settings.chartRange = btn.dataset.range;
  save();
  renderChartArea();
});

// Redraw the chart when its width changes (rotation, window resize).
let chartWidth = 0;
new ResizeObserver(() => {
  const w = $('#chart').clientWidth;
  if (series && w !== chartWidth) {
    chartWidth = w;
    safely('chart', () => renderChart($('#chart'), series, chartHandlers));
  }
}).observe($('#chart'));

$('#recsMore').addEventListener('click', () => {
  recsExpanded = !recsExpanded;
  renderRecs();
});

/* ---------- shared dialog behavior ---------- */

/* ---------- breakdown sheet ---------- */

const typeDialog = $('#typeDialog');

function openType(type) {
  const s = monthSummary(state, view);
  const items = sortExpenses(s.items.filter((e) => e.type === type), 'amount-desc');
  const upcoming = s.upcoming.filter((e) => e.type === type);
  const total = items.reduce((t, e) => t + e.payment, 0);
  let summary = `${fmt(total)} in ${monthLabel(view)}`;
  if (s.budget.amount > 0) {
    const p = (total / s.budget.amount) * 100;
    summary += `, ${p > 0 && p < 1 ? 'under 1' : Math.round(p)}% of your budget`;
  }
  summary += '.';
  if (type === 'subscription') {
    const perYear = items.filter((e) => !isYearly(e)).reduce((t, e) => t + e.payment, 0) * 12
      + [...items, ...upcoming].filter(isYearly).reduce((t, e) => t + e.payment, 0);
    summary += ` About ${fmt(perYear)} a year, counting yearly plans.`;
  }
  $('#typeTitle').textContent = TYPES[type].label;
  $('#typeSummary').textContent = summary;
  const row = (e, meta, cls) => `
    <li class="item ${cls}">
      <button class="item-main" type="button" data-id="${esc(e.id)}" aria-label="Edit ${esc(e.name)}">
        <span class="item-text"><span class="item-name">${esc(e.name)}</span><span class="item-meta">${meta}</span></span>
        <span class="amt-pill">${fmt(e.payment)}</span>
      </button>
    </li>`;
  $('#typeList').innerHTML = [
    ...items.map((e) => {
      const late = isLate(e, s.paidMap);
      return row(e, metaFor(e, false, late), `${s.paidMap[e.id] ? 'is-paid' : ''} ${late ? 'is-late' : ''}`);
    }),
    ...upcoming.map((e) => row(e, upcomingMeta(e), 'is-upcoming')),
  ].join('');
  typeDialog.showModal();
}

$('#breakdown').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-type]');
  if (btn) openType(btn.dataset.type);
});

$('#typeList').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-id]');
  if (!btn) return;
  closeDialog(typeDialog);
  openExpense(btn.dataset.id);
});

for (const d of [expenseDialog, budgetDialog, calendarDialog, settingsDialog, typeDialog]) {
  d.addEventListener('click', (ev) => {
    if (ev.target === d || ev.target.closest('[data-close]')) closeDialog(d);
  });
}

/* ---------- list, nav, settings ---------- */

$('#list').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-action]');
  if (!btn) return;
  if (btn.dataset.action === 'toggle-yearly') {
    showYearly = !showYearly;
    render();
    return;
  }
  const id = btn.closest('.item').dataset.id;
  if (btn.dataset.action === 'edit') return openExpense(id);
  if (btn.dataset.action === 'include') {
    const e = state.expenses.find((x) => x.id === id);
    if (!e) return;
    e.skip = (e.skip || []).filter((k) => k !== view);
    save();
    render();
    toast(`${e.name} counted in ${monthLabel(view)}`);
    return;
  }
  const map = (state.paid[view] ||= {});
  if (map[id]) delete map[id];
  else map[id] = true;
  save();
  render();
});

$('#prevMonth').addEventListener('click', () => { view = addMonths(view, -1); render(); });
$('#nextMonth').addEventListener('click', () => { view = addMonths(view, 1); render(); });
$('#monthLabel').addEventListener('click', () => { view = monthKey(); render(); });
$('#editBudget').addEventListener('click', () => openBudget());
$('#budgetPlus').addEventListener('click', () => openBudget('add'));
$('#budgetMinus').addEventListener('click', () => openBudget('sub'));
$('#addFab').addEventListener('click', () => openExpense());
$('#addInline').addEventListener('click', () => openExpense());

document.querySelectorAll('input[name="strategy"]').forEach((r) => r.addEventListener('change', () => {
  state.settings.strategy = r.value;
  save();
  render();
}));

$('#currency').addEventListener('change', (ev) => {
  state.settings.currency = ev.target.value;
  save();
  render();
});

$('#rothLimit').addEventListener('change', (ev) => {
  const v = parseNumber(ev.target.value);
  state.settings.rothLimit = v > 0 ? v : null;
  save();
  render();
  toast(v > 0 ? `Roth IRA limit set to ${fmt(v)}` : 'Using the IRS limit');
});

$('#sortSelect').innerHTML = Object.entries(SORTS)
  .map(([key, s]) => `<option value="${key}">${esc(s.label)}</option>`).join('');

$('#sortSelect').addEventListener('change', (ev) => {
  state.settings.sort = ev.target.value;
  save();
  render();
});

$('#paidLastBtn').addEventListener('click', () => {
  state.settings.paidLast = !state.settings.paidLast;
  save();
  render();
});

$('#exportBtn').addEventListener('click', async () => {
  const name = `funds-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const json = JSON.stringify(state, null, 2);
  const file = new File([json], name, { type: 'application/json' });
  try {
    if (canShareFile(file)) {
      await navigator.share({ files: [file], title: 'Funds backup' });
    } else {
      downloadFile(file);
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    toast('Export failed');
    return;
  }
  state.settings.lastExport = new Date().toISOString();
  save();
  render();
  toast('Backup exported');
});

$('#importBtn').addEventListener('click', () => $('#importFile').click());

$('#importFile').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.expenses) || typeof data.budgets !== 'object') throw new Error('bad file');
    if (!confirm('Replace everything in Funds with this backup?')) return;
    state = normalize(data);
    save();
    view = monthKey();
    render();
    toast('Backup imported');
  } catch {
    toast('That file is not a Funds backup');
  }
});

$('#eraseBtn').addEventListener('click', () => {
  if (!confirm('Erase your budget and all expenses from this device? This cannot be undone. Export a backup first if you want to keep it.')) return;
  state = blank();
  save();
  view = monthKey();
  render();
  toast('All data erased');
});

// Keep multiple open tabs in sync.
window.addEventListener('storage', (ev) => {
  if (ev.key === STORAGE_KEY) {
    state = load();
    render();
  }
});

// Re-render when returning to the app so due dates stay current.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') render();
});

/* ---------- boot ---------- */

render();
window.fundsReady = true;

// Ask the browser not to evict our storage, and enable offline use.
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
