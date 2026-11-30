import {
  TYPES, HAS_BALANCE, monthKey, addMonths, monthDiff, monthLabel, ordinal,
  bnplRemaining, bnplEndMonth, monthSummary, payoff, duration,
  moneyFormatter, buildRecommendations,
} from './logic.js';

const STORAGE_KEY = 'funds:v1';

/* ---------- state ---------- */

const blank = () => ({
  version: 1,
  budgets: {},
  expenses: [],
  paid: {},
  settings: { strategy: 'avalanche', currency: 'USD', lastExport: null },
});

function normalize(d) {
  const b = blank();
  if (!d || typeof d !== 'object') return b;
  return {
    version: 1,
    budgets: d.budgets && typeof d.budgets === 'object' ? d.budgets : {},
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
};
const REC_ICON = { alert: ICONS.alert, warn: ICONS.alert, tip: ICONS.tip, good: ICONS.check };

/* ---------- rendering ---------- */

function render() {
  const s = monthSummary(state, view);
  const B = s.budget.amount;
  const isCurrent = view === monthKey();

  const label = $('#monthLabel');
  label.innerHTML = `<span class="m-long">${esc(monthLabel(view))}</span><span class="m-short">${esc(monthLabel(view, true))}</span>`;
  label.classList.toggle('is-current', isCurrent);
  label.setAttribute('aria-label', `${monthLabel(view)}${isCurrent ? '' : ', tap to jump to this month'}`);

  $('#setup').hidden = Object.keys(state.budgets).length > 0;

  // Summary
  const remaining = $('#remaining');
  remaining.textContent = fmt(Math.abs(s.remaining));
  remaining.classList.toggle('is-negative', s.remaining < 0);
  $('#remainingLabel').textContent = s.remaining < 0 ? 'Over budget by' : 'Left after expenses';

  const used = B > 0 ? s.total / B : s.total > 0 ? 1 : 0;
  const bar = $('#bar');
  bar.classList.toggle('is-over', B > 0 && s.total > B);
  bar.setAttribute('aria-valuenow', String(Math.min(100, Math.round(used * 100))));
  $('#barFill').style.width = `${Math.min(100, used * 100)}%`;
  $('#barCaption').textContent = B > 0
    ? `${Math.round(used * 100)}% of your budget is committed`
    : 'Set a budget to see how much you have left';

  $('#budgetValue').textContent = fmt(B);
  $('#budgetFrom').textContent = s.budget.from && s.budget.from !== view ? `from ${monthLabel(s.budget.from, true)}` : '';
  $('#totalValue').textContent = fmt(s.total);
  $('#countValue').textContent = `${s.items.length} item${s.items.length === 1 ? '' : 's'}`;
  $('#dueValue').textContent = fmt(s.due);
  $('#paidValue').textContent = `${fmt(s.paid)} paid`;

  renderRecs();
  renderList(s);
  renderBreakdown(s);
  renderSettings();
}

function renderRecs() {
  const recs = buildRecommendations(state, view);
  $('#recs').innerHTML = recs.map((r) => `
    <li class="rec ${r.level}">
      <span class="rec-icon">${REC_ICON[r.level]}</span>
      <div><h3>${esc(r.title)}</h3><p>${esc(r.body)}</p></div>
    </li>`).join('');
}

function metaFor(e, paid) {
  const bits = [`<span class="tag">${esc(TYPES[e.type].short)}</span>`];
  if (e.dueDay) bits.push(`<span>Due ${ordinal(e.dueDay)}</span>`);

  if (e.type === 'bnpl') {
    const left = bnplRemaining(e, view);
    bits.push(`<span>${left === 1 ? 'Last payment' : `${left} payments left`}</span>`);
    if (left > 1) bits.push(`<span>ends ${esc(monthLabel(bnplEndMonth(e), true))}</span>`);
  } else if (HAS_BALANCE.includes(e.type)) {
    if (e.balance != null) bits.push(`<span>${fmt(e.balance)} balance</span>`);
    if (e.apr != null) bits.push(`<span>${e.apr}% APR</span>`);
    if (e.type === 'credit' && e.limit > 0 && e.balance != null) {
      const u = e.balance / e.limit;
      bits.push(`<span class="${u >= 0.3 ? 'flag' : ''}">${Math.round(u * 100)}% used</span>`);
    }
    if (e.balance > 0) {
      const p = payoff(e.balance, e.apr, e.payment);
      bits.push(`<span class="${isFinite(p.months) ? '' : 'flag'}">${isFinite(p.months) ? `paid off in ${duration(p.months)}` : 'payment too low'}</span>`);
    }
  } else if (!e.recurring) {
    bits.push('<span>One time</span>');
  }

  if (!paid && view === monthKey() && e.dueDay) {
    const day = new Date().getDate();
    if (e.dueDay < day) bits.push('<span class="flag">past due</span>');
  }
  return bits.join('');
}

function renderList(s) {
  const dueSort = (a, b) => (a.dueDay || 99) - (b.dueDay || 99) || b.payment - a.payment;
  const unpaid = s.items.filter((e) => !s.paidMap[e.id]).sort(dueSort);
  const paid = s.items.filter((e) => s.paidMap[e.id]).sort(dueSort);

  $('#empty').hidden = s.items.length > 0;
  $('#list').innerHTML = [...unpaid, ...paid].map((e) => {
    const isPaid = !!s.paidMap[e.id];
    return `
      <li class="item ${isPaid ? 'is-paid' : ''}" data-id="${esc(e.id)}">
        <button class="check" type="button" data-action="toggle" aria-pressed="${isPaid}" aria-label="${isPaid ? 'Mark unpaid' : 'Mark paid'}: ${esc(e.name)}">
          <span>${ICONS.check}</span>
        </button>
        <button class="item-main" type="button" data-action="edit" aria-label="Edit ${esc(e.name)}">
          <span class="item-top"><span class="item-name">${esc(e.name)}</span><span class="item-amt">${fmt(e.payment)}</span></span>
          <span class="item-meta">${metaFor(e, isPaid)}</span>
        </button>
      </li>`;
  }).join('');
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
      <div class="brk-top"><span>${esc(TYPES[type].label)}</span><span>${fmt(amt)}${esc(share(amt))}</span></div>
      <div class="brk-bar"><span style="width:${(amt / base) * 100}%"></span></div>
    </li>`).join('');
}

function renderSettings() {
  const { strategy, currency, lastExport } = state.settings;
  document.querySelectorAll('input[name="strategy"]').forEach((r) => { r.checked = r.value === strategy; });
  $('#strategyHelp').textContent = strategy === 'snowball'
    ? 'Snowball: pay off the smallest balance first for quick wins.'
    : 'Avalanche: pay off the highest APR first to pay the least interest.';
  $('#currency').value = currency;
  $('#lastBackup').textContent = lastExport
    ? `Last backup ${new Date(lastExport).toLocaleDateString()}.`
    : 'No backup yet.';
}

/* ---------- expense dialog ---------- */

const expenseDialog = $('#expenseDialog');
const expenseForm = $('#expenseForm');

$('#typeChips').innerHTML = Object.entries(TYPES).map(([key, t]) => `
  <label><input type="radio" name="type" value="${key}"><span>${esc(t.label)}</span></label>`).join('');

function syncTypeFields() {
  const type = expenseForm.elements.type.value;
  expenseForm.querySelectorAll('[data-show]').forEach((el) => {
    el.hidden = !el.dataset.show.split(' ').includes(type);
  });
  $('#paymentLabel').textContent = type === 'credit' ? 'Monthly payment (min or planned)' : 'Monthly payment';
}

function openExpense(id = null) {
  editingId = id;
  const e = id ? state.expenses.find((x) => x.id === id) : null;
  const f = expenseForm.elements;
  expenseForm.reset();
  $('#formError').textContent = '';
  expenseForm.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));

  $('#expenseTitle').textContent = e ? 'Edit expense' : 'Add expense';
  $('#removeBtn').hidden = !e;
  f.type.value = e ? e.type : 'credit';
  f.name.value = e ? e.name : '';
  f.payment.value = e ? e.payment : '';
  f.dueDay.value = e?.dueDay ?? '';
  f.balance.value = e?.balance ?? '';
  f.apr.value = e?.apr ?? '';
  f.limit.value = e?.limit ?? '';
  f.paymentsLeft.value = e && e.type === 'bnpl' ? bnplRemaining(e, view) : '';
  f.recurring.checked = e ? !!e.recurring : true;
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

expenseForm.addEventListener('change', (ev) => {
  if (ev.target.name === 'type') syncTypeFields();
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
  if (!(payment > 0)) return fail(f.payment, 'Enter a monthly payment greater than zero.');
  if (f.dueDay.value && !(dueRaw >= 1 && dueRaw <= 31)) return fail(f.dueDay, 'Due day should be between 1 and 31.');

  const existing = editingId ? state.expenses.find((x) => x.id === editingId) : null;
  const e = existing ? { ...existing } : { id: uid(), start: view };

  e.name = name.slice(0, 40);
  e.type = type;
  e.payment = payment;
  e.dueDay = f.dueDay.value ? dueRaw : null;

  if (HAS_BALANCE.includes(type)) {
    const balance = parseNumber(f.balance.value);
    const apr = parseNumber(f.apr.value);
    if (balance != null && balance < 0) return fail(f.balance, 'Balance cannot be negative.');
    if (apr != null && (apr < 0 || apr > 100)) return fail(f.apr, 'APR should be between 0 and 100.');
    e.balance = balance;
    e.apr = apr;
  } else {
    e.balance = null;
    e.apr = null;
  }

  if (type === 'credit') {
    const limit = parseNumber(f.limit.value);
    e.limit = limit > 0 ? limit : null;
  } else {
    e.limit = null;
  }

  if (type === 'bnpl') {
    const left = parseInt(f.paymentsLeft.value, 10);
    if (!(left >= 1 && left <= 120)) return fail(f.paymentsLeft, 'Enter how many payments are left, including this month.');
    // Store the count relative to the plan's start month so earlier months keep their history.
    e.paymentsLeft = left + Math.max(0, monthDiff(e.start, view));
    e.recurring = true;
  } else {
    e.paymentsLeft = null;
    e.recurring = HAS_BALANCE.includes(type) ? true : f.recurring.checked;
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

function openBudget() {
  budgetForm.reset();
  $('#budgetError').textContent = '';
  $('#budgetFieldLabel').textContent = `Budget for ${monthLabel(view)}`;
  const amount = monthSummary(state, view).budget.amount;
  budgetForm.elements.budget.value = amount || '';
  budgetDialog.showModal();
  if (matchMedia('(pointer: fine)').matches) budgetForm.elements.budget.select();
}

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

/* ---------- shared dialog behavior ---------- */

for (const d of [expenseDialog, budgetDialog]) {
  d.addEventListener('click', (ev) => {
    if (ev.target === d || ev.target.closest('[data-close]')) closeDialog(d);
  });
}

/* ---------- list, nav, settings ---------- */

$('#list').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-action]');
  if (!btn) return;
  const id = btn.closest('.item').dataset.id;
  if (btn.dataset.action === 'edit') return openExpense(id);
  const map = (state.paid[view] ||= {});
  if (map[id]) delete map[id];
  else map[id] = true;
  save();
  render();
});

$('#prevMonth').addEventListener('click', () => { view = addMonths(view, -1); render(); });
$('#nextMonth').addEventListener('click', () => { view = addMonths(view, 1); render(); });
$('#monthLabel').addEventListener('click', () => { view = monthKey(); render(); });
$('#editBudget').addEventListener('click', openBudget);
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

$('#exportBtn').addEventListener('click', async () => {
  const name = `funds-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const json = JSON.stringify(state, null, 2);
  const file = new File([json], name, { type: 'application/json' });
  const coarse = matchMedia('(pointer: coarse)').matches;
  try {
    if (coarse && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Funds backup' });
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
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

// Ask the browser not to evict our storage, and enable offline use.
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
