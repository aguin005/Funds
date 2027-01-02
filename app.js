import {
  TYPES, HAS_BALANCE, monthKey, addMonths, monthDiff, monthLabel, ordinal,
  isSkipped, paymentsBefore, bnplRemaining, bnplEndMonth, monthSummary, payoff, duration,
  moneyFormatter, numberFormat, dateText, SORTS, sortExpenses, rothYear, rothLimit,
  daysInMonth, monthTimeline, monthsTimeline, OPTIONAL, isYearly, nextRenewal, monthlyInterest, adjustmentsFor, cashbackFor,
  DEFAULT_CATEGORIES, categorySummary, dailyAllowance, rolloverChoice, spendingShares, spendingTrend, spendingHistory,
  statementFor, statementIn, rolledOver,
  periodOf, periodRange, billMonth, dueDate, isPaidIn, crossingBills, budgetStartDay, startsOnPayday, addDays, daysBetween, paydaysToEnter,
  workOn, timeCard, cardBefore, cardAfter, paydayAfter, hoursIn, takeHomeShare, nextHoursPay, cardPay,
} from './logic.js?v=28';
import { buildRecommendations, budgetForecast } from './insights.js?v=28';
import { REMINDERS, calendarPlan, buildICS } from './calendar.js?v=28';
import { renderChart, renderRidge, walkRidge, renderRidges, renderPace, renderPie } from './chart.js?v=28';
import { curve, horizonSVG, moonSVG, drawStars, between, smooth } from './sky.js?v=28';
import { isGone, balanceAfterPaid, debtPlan, paycheckPlan, goalProgress, netWorth, netWorthSeries } from './plan.js?v=28';
import { suggestNames, guessType } from './suggest.js?v=28';
import { encodeData, decodeData, makeLinks, parsePart, addPart } from './transfer.js?v=28';
import { encodeQR, byteCapacity } from './qr.js?v=28';
import { createKeypad } from './keypad.js?v=28';
import { enableSwipe, enableRun } from './swipe.js?v=28';

const STORAGE_KEY = 'funds:v1';
const HIDE_KEY = 'funds:hide';
const INCOMING_KEY = 'funds:incoming';
const BUY_DATE_KEY = 'funds:buy-date';

/* ---------- state ---------- */

const blank = () => ({
  version: 1,
  budgets: {},
  adjustments: {},
  expenses: [],
  paid: {},
  purchases: [],
  categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
  goals: [],
  paySchedule: null,
  // Paychecks entered on payday, by date ('YYYY-MM-DD'), when the pay schedule asks for them.
  paychecks: {},
  // What happened to each ended month's leftover money, by month.
  rollovers: {},
  // Hours tracking: { rate, close, tax } (null when off), and hours worked by date.
  work: null,
  hours: {},
  // Net worth as last seen in each month ({ assets, debts }), for the net worth chart.
  worth: {},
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
    planExtra: 0,
    lastCat: null,
    // 'carry' moves each ended month's leftover into the next month on its own, from rolloverFrom on.
    rollover: 'ask',
    rolloverFrom: null,
    // Set once the "When do you get paid?" card on Home is answered or put off.
    payAsked: false,
    // Tips hidden from Insights and Home: each tip's id, with the budget month it was hidden in.
    hiddenTips: {},
  },
});

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

// Card statements are kept on the card, by the month they are due: { 'YYYY-MM': { balance, paying } }.
function cleanStatements(e) {
  if (!('statements' in e)) return e;
  const { statements, ...rest } = e;
  const good = Object.entries(isObj(statements) ? statements : {})
    .filter(([m, s]) => /^\d{4}-\d{2}$/.test(m) && isObj(s) && Number(s.balance) > 0 && Number(s.paying) >= 0)
    .map(([m, s]) => [m, { balance: Number(s.balance), paying: Number(s.paying) }]);
  return good.length ? { ...rest, statements: Object.fromEntries(good) } : rest;
}

// A goal that followed a savings account which was removed keeps the amount it had.
const keepSaved = (goals, acct) => goals.map((g) => (g.savingsId === acct.id ? { ...g, savingsId: null, saved: Number(acct.balance) || 0 } : g));

function normalize(d) {
  const b = blank();
  if (!isObj(d)) return b;
  const cats = Array.isArray(d.categories) ? d.categories.filter((c) => c && c.id && c.name) : [];
  const s = {
    version: 1,
    budgets: isObj(d.budgets) ? d.budgets : {},
    adjustments: isObj(d.adjustments) ? d.adjustments : {},
    expenses: Array.isArray(d.expenses)
      ? d.expenses.filter((e) => e && e.id && TYPES[e.type] && /^\d{4}-\d{2}$/.test(e.start || '')).map(cleanStatements)
      : [],
    paid: isObj(d.paid) ? d.paid : {},
    purchases: Array.isArray(d.purchases)
      ? d.purchases.filter((p) => p && p.id && Number(p.amount) > 0 && /^\d{4}-\d{2}-\d{2}$/.test(p.date || ''))
      : [],
    categories: cats.length ? cats : b.categories,
    goals: Array.isArray(d.goals) ? d.goals.filter((g) => g && g.id && g.name && Number(g.target) > 0) : [],
    paySchedule: isObj(d.paySchedule) ? d.paySchedule : null,
    paychecks: isObj(d.paychecks) ? d.paychecks : {},
    rollovers: isObj(d.rollovers) ? d.rollovers : {},
    worth: isObj(d.worth) ? d.worth : {},
    work: isObj(d.work) && Number(d.work.rate) > 0 ? d.work : null,
    hours: isObj(d.hours)
      ? Object.fromEntries(Object.entries(d.hours)
        .filter(([k, v]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && Number(v) > 0 && Number(v) <= 24)
        .map(([k, v]) => [k, Number(v)]))
      : {},
    settings: {
      ...b.settings,
      ...(isObj(d.settings) ? d.settings : {}),
      hiddenTips: isObj(d.settings?.hiddenTips) ? d.settings.hiddenTips : {},
    },
  };
  for (const e of s.expenses) if (e.type === 'savings' && isGone(s, e)) s.goals = keepSaved(s.goals, e);
  return s;
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? normalize(JSON.parse(raw)) : blank();
  } catch {
    return blank();
  }
}

// Keep this month's net worth up to date, so past months can be charted later.
// Returns true when it changed.
function recordWorth() {
  const now = monthKey();
  const w = netWorth(state, now);
  const had = state.worth[now];
  if (!w.tracked && !had) return false;
  if (had && had.assets === w.assets && had.debts === w.debts) return false;
  state.worth[now] = { assets: w.assets, debts: w.debts };
  return true;
}

function save() {
  try { recordWorth(); } catch (err) { console.error('Funds: could not record net worth', err); }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    toast('Could not save. Browser storage may be full or turned off.');
  }
}

let state = load();
// The budget month today falls in. With a payday start, it changes on payday, not on the 1st.
const nowMonth = () => periodOf(state);
let view = nowMonth();
// The budget month that was current when the page was last drawn.
let seenNow = view;
let editingId = null;
let tab = 'home';
let expView = 'bills';
let hidden = false;
try { hidden = localStorage.getItem(HIDE_KEY) === '1'; } catch { /* private mode */ }

/* ---------- helpers ---------- */

const $ = (sel) => document.querySelector(sel);
const round2 = (n) => Math.round(n * 100) / 100;
const realFmt = (n) => moneyFormatter(state.settings.currency)(n);

// With amounts hidden, every amount shows as the currency sign and dots.
function maskedMoney() {
  try {
    const parts = numberFormat(state.settings.currency).formatToParts(0);
    let done = false;
    return parts.map((p) => {
      if (['integer', 'group', 'decimal', 'fraction'].includes(p.type)) {
        if (done) return '';
        done = true;
        return '••••';
      }
      return p.value;
    }).join('');
  } catch {
    return '••••';
  }
}

const fmt = (n) => (hidden ? maskedMoney() : realFmt(n));
// Whole amounts for short labels, like $2,400.
const realWhole = (n) => {
  try {
    return numberFormat(state.settings.currency, 0).format(n);
  } catch {
    return realFmt(n);
  }
};
const fmtWhole = (n) => (hidden ? maskedMoney() : realWhole(n));

// Shows a formatted amount large, with small cents, sized so long ones fit.
// `room` is the longest text to leave room for, so the size can hold while the number changes.
const bigSize = (n) => (n <= 7 ? 'xl' : n <= 9 ? 'l' : n <= 11 ? 'm' : 's');
function setBig(el, text, room = 0) {
  el.innerHTML = esc(text).replace(/[.,]\d\d(?=\D*$)/, '<small>$&</small>');
  el.dataset.size = bigSize(Math.max(text.length, room));
}

// A number rolls from what it shows to its new value, if it can be seen. `write` shows a value.
const rolls = new WeakMap();
function rollTo(el, value, write) {
  const was = rolls.get(el);
  cancelAnimationFrame(was?.frame);
  const roll = { shown: value, frame: 0 };
  rolls.set(el, roll);
  if (!was || was.shown === value || hidden || reducedMotion() || el.closest('[hidden]')) {
    write(value);
    return;
  }
  const from = was.shown;
  let start = 0;
  const step = (now) => {
    start ||= now;
    const t = Math.min(1, (now - start) / 520);
    roll.shown = t < 1 ? round2(from + (value - from) * (1 - (1 - t) ** 3)) : value;
    write(roll.shown);
    if (t < 1) roll.frame = requestAnimationFrame(step);
  };
  roll.shown = from;
  write(from);
  roll.frame = requestAnimationFrame(step);
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function parseNumber(v) {
  if (v == null) return null;
  // A single comma with one or two digits after it is a decimal comma: 12,50 or 1.234,56.
  const text = String(v).replace(/^([^,]*),(\d\d?)\D*$/, (_, whole, cents) => `${whole.replace(/\./g, '')}.${cents}`);
  const clean = text.replace(/[^0-9.\-]/g, '');
  if (clean === '' || clean === '.' || clean === '-') return null;
  const n = Number(clean);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const monthName = (m) => { const [y, mo] = m.split('-').map(Number); return dateText(y, mo, 1, { month: 'long' }); };
const shortDate = (ymd) => { const [y, mo, d] = ymd.split('-').map(Number); return dateText(y, mo, d, { month: 'short', day: 'numeric' }); };
// "Tue, Jan 5"
const longDate = (ymd) => { const [y, mo, d] = ymd.split('-').map(Number); return dateText(y, mo, d, { weekday: 'short', month: 'short', day: 'numeric' }); };
// "8 h", "7.5 h", "7.75 h"
const hoursText = (h) => `${Number.isInteger(h) ? h : h.toFixed(2).replace(/0$/, '')} h`;

/* ---------- toast with Undo ---------- */

let toastTimer;
let toastRun = null;
// An open sheet makes the rest of the page untappable, so a toast shown while one is open
// goes inside the top sheet, where its Undo can be tapped. Otherwise it sits on the page.
function placeToast() {
  const el = $('#toast');
  const sheets = [...document.querySelectorAll('dialog[open]')].filter((d) => d.matches(':modal'));
  const host = sheets.length ? sheets[sheets.length - 1] : document.body;
  if (el.parentElement !== host) host.appendChild(el);
  el.classList.toggle('in-sheet', host !== document.body);
  el.style.setProperty('--scrolled', `${host === document.body ? 0 : host.scrollTop}px`);
}

function toast(msg, action = null, stay = action ? 6000 : 2600) {
  const el = $('#toast');
  placeToast();
  $('#toastText').textContent = msg;
  const btn = $('#toastAction');
  toastRun = action ? action.run : null;
  btn.hidden = !action;
  btn.textContent = action ? action.label : '';
  el.classList.toggle('has-action', !!action);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), stay);
}

$('#toastAction').addEventListener('click', () => {
  const run = toastRun;
  toastRun = null;
  $('#toast').classList.remove('show');
  if (run) run();
});

// Notes how things stand before a change. Undo goes back to it, and keeps a setting picked since,
// like the chart's range.
function undoPoint() {
  const before = JSON.stringify(state);
  let after = {};
  return {
    done() { after = JSON.parse(JSON.stringify(state.settings)); },
    back() {
      const since = Object.entries(state.settings).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(after[k]));
      state = normalize(JSON.parse(before));
      Object.assign(state.settings, Object.fromEntries(since));
    },
  };
}

// Make a change, save it, and offer to undo it. Replaces the browser's confirm boxes.
// `message` can be a function, to describe the result after the change.
function withUndo(message, change) {
  const point = undoPoint();
  const wasView = view;
  change();
  const jumped = view !== wasView;
  point.done();
  gliding = {};
  save();
  render();
  toast(typeof message === 'function' ? message() : message, {
    label: 'Undo',
    run: () => {
      point.back();
      if (jumped) view = wasView;
      gliding = {};
      save();
      render();
      toast('Undone');
    },
  });
}

const ICONS = {
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  alert: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v6M12 17h.01"/></svg>',
  tip: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 11v6M12 7h.01"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3v4M16 3v4M4 10h16"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
};
const REC_ICON = { alert: ICONS.alert, warn: ICONS.alert, tip: ICONS.tip, good: ICONS.check };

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

/* ---------- sheets ---------- */

const EASE_OUT = 'cubic-bezier(0.16, 0.9, 0.25, 1)';
const leaving = new Map(); // sheets on their way out, and what ends that
const shade = document.createElement('div'); // the dimmed page, while it brightens again
shade.className = 'shade';

function openDialog(d) {
  // One still on its way out is caught where it is, and comes back from there.
  const at = leaving.has(d) ? getComputedStyle(d) : null;
  const from = at && { transform: at.transform, opacity: at.opacity };
  leaving.get(d)?.();
  d.showModal();
  if (from) d.animate([from, {}], { duration: 320, easing: EASE_OUT });
}

// Closed means closed: the page answers again and the next sheet can open. Only the picture of the
// sheet is still leaving, at the speed (px per ms) of the finger that pulled it down.
function closeDialog(d, speed = 0) {
  if (!d.open) return;
  // It lets go of its field first, so the phone's keyboard closes before the field is gone.
  if (d.contains(document.activeElement)) document.activeElement.blur();
  if (reducedMotion()) {
    d.close();
    return;
  }
  const { transform, opacity } = getComputedStyle(d);
  const scrolled = d.scrollTop;
  const dim = parseFloat(getComputedStyle(d, '::backdrop').opacity);
  d.classList.add('is-leaving');
  d.close();
  d.scrollTop = scrolled;
  const css = getComputedStyle(d);
  const to = { transform: css.getPropertyValue('--away'), opacity: css.getPropertyValue('--away-seen') };
  const rest = d.offsetHeight - new DOMMatrix(transform).m42;
  const duration = speed > 0 ? Math.min(300, Math.max(140, (2.2 * rest) / speed)) : 300;
  const out = d.animate([{ transform, opacity }, to], { duration, easing: 'cubic-bezier(0.25, 0.55, 0.4, 1)' });
  document.body.append(shade);
  const brighten = shade.animate([{ opacity: dim >= 0 ? dim : 1 }, { opacity: 0 }], { duration, easing: 'ease-out', fill: 'forwards' });
  brighten.onfinish = () => shade.remove();
  const gone = () => {
    out.onfinish = null;
    out.cancel();
    leaving.delete(d);
    d.classList.remove('is-leaving');
    d.style.transform = '';
    d.style.removeProperty('--shade');
  };
  out.onfinish = gone;
  leaving.set(d, gone);
}

// Pull a sheet down by its top to put it away. It follows the finger, and let go too early it goes back up.
function enablePull(d) {
  let pull = null;
  d.addEventListener('pointerdown', (ev) => {
    const el = ev.target.closest('.crest, .sheet-head, .pad-amount, .pad-hint');
    // Only a sheet that stands on the bottom edge can go down there.
    if (!ev.isPrimary || ev.button || !el || innerHeight - d.getBoundingClientRect().bottom > 12) return;
    pull = { id: ev.pointerId, el, x: ev.clientX, y: ev.clientY, on: false, at: 0, trail: [] };
  });
  d.addEventListener('pointermove', (ev) => {
    if (!pull || ev.pointerId !== pull.id) return;
    if (!pull.on) {
      const dy = ev.clientY - pull.y;
      if (Math.hypot(ev.clientX - pull.x, dy) < 8) return;
      if (dy < Math.abs(ev.clientX - pull.x)) { pull = null; return; }
      pull.on = true;
      try { pull.el.setPointerCapture(ev.pointerId); } catch { /* not supported */ }
      // Still on its way up, it is caught where it is.
      pull.y += 8 - new DOMMatrix(getComputedStyle(d).transform).m42;
      d.getAnimations().forEach((a) => a.finish());
    }
    pull.at = Math.max(0, ev.clientY - pull.y);
    pull.trail = [...pull.trail.slice(-3), [ev.timeStamp, ev.clientY]];
    d.style.transform = `translateY(${pull.at}px)`;
    d.style.setProperty('--shade', (1 - pull.at / d.offsetHeight).toFixed(3));
  });
  const letGo = (ev) => {
    if (!pull || ev.pointerId !== pull.id) return;
    const { on, at, trail } = pull;
    pull = null;
    if (!on) return;
    const [from, to] = [trail[0], trail.at(-1)];
    const speed = to[0] > from[0] && ev.timeStamp - to[0] < 60 ? (to[1] - from[1]) / (to[0] - from[0]) : 0;
    if (ev.type === 'pointerup' && speed > -0.2 && (speed > 0.5 || at > d.offsetHeight * 0.35)) {
      closeDialog(d, Math.max(speed, 0.8));
      return;
    }
    d.style.transform = '';
    d.style.removeProperty('--shade');
    if (!reducedMotion()) d.animate([{ transform: `translateY(${at}px)` }, { transform: 'none' }], { duration: 360, easing: EASE_OUT });
  };
  d.addEventListener('pointerup', letGo);
  d.addEventListener('pointercancel', letGo);
}

// After its keyboard closes, an iPhone can keep the fixed bars where the keyboard had pushed them:
// they look right, but taps land beside them. Laying them out anew, with a scroll of one pixel and
// back, puts them where they show.
function settleBars() {
  for (const bar of [$('#tabbar'), $('#addFab')]) {
    bar.style.display = 'none';
    void bar.offsetHeight;
    bar.style.display = '';
  }
  const y = scrollY;
  scrollTo({ top: y + 1, behavior: 'instant' });
  requestAnimationFrame(() => scrollTo({ top: y, behavior: 'instant' }));
}
{
  let keyboard = false;
  const v = window.visualViewport;
  v?.addEventListener('resize', () => {
    const open = innerHeight - v.height > 150;
    if (keyboard && !open) settleBars();
    keyboard = open;
  });
}

// The second tap of a quick double tap must not press what the first one just put under the finger:
// the bill below, when marking one paid moves the list up, or a button of the sheet it opened.
let lastTap = null;
let finger = false;
// An iPhone shows the pressed look of a button only on a page that listens for touches.
document.addEventListener('touchstart', () => {}, { passive: true });
document.addEventListener('pointerdown', (ev) => { finger = ev.pointerType === 'touch'; }, true);
document.addEventListener('click', (ev) => {
  if (!ev.detail) return; // from the keyboard
  const before = lastTap;
  lastTap = { el: ev.target, sheet: ev.target.closest('dialog'), x: ev.clientX, y: ev.clientY, at: ev.timeStamp };
  // A mouse counts its clicks itself.
  if (!before || !(finger || ev.detail > 1) || ev.timeStamp - before.at > 350 || Math.hypot(ev.clientX - before.x, ev.clientY - before.y) > 24) return;
  if (before.el.isConnected && before.sheet === lastTap.sheet) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
}, true);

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

/* ---------- tabs ---------- */

const TABS = ['home', 'expenses', 'insights', 'settings'];
const TITLES = { home: 'funds', expenses: 'Expenses', insights: 'Insights', settings: 'Settings' };
const entered = new Set();
let enterTimer;

// Each screen opens once with its own small sunrise. Anything that changes the page ends it.
function enterScreen(name) {
  clearTimeout(enterTimer);
  const first = !!name && !entered.has(name);
  document.body.classList.toggle('enter', first);
  if (!first) return;
  entered.add(name);
  enterTimer = setTimeout(() => document.body.classList.remove('enter'), 2600);
}

function showTab(name, { push = true, sub = null } = {}) {
  if (!TABS.includes(name)) name = 'home';
  if (sub) expView = sub;
  const changed = name !== tab;
  tab = name;
  if (changed) drawRest();
  document.querySelectorAll('.screen').forEach((el) => { el.hidden = el.dataset.screen !== name; });
  $('#brand').textContent = TITLES[name];
  if (changed || !entered.size) enterScreen(name);
  document.querySelectorAll('#tabbar [data-tab]').forEach((b) => {
    if (b.dataset.tab === name) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  syncExpView();
  syncFab();
  placeLens($('#tabbar'));
  placeLens($('#ranges'));
  placeLens($('#spendAs'));
  if (push) {
    const hash = name === 'home' ? '' : name === 'expenses' && expView === 'spending' ? '#spending' : `#${name}`;
    if (location.hash !== hash && !(hash === '' && !location.hash)) history.pushState(null, '', hash || location.pathname + location.search);
  }
  if (changed) window.scrollTo(0, 0);
}

function syncExpView() {
  $('#billsView').hidden = expView !== 'bills';
  $('#spendView').hidden = expView !== 'spending';
  document.querySelectorAll('.view-seg [data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === expView)));
  placeLens($('.view-seg'));
  placeSky();
}

/* ---------- the sky ---------- */

// The hour of the night: 0 is the first night of the budget month, 1 is the morning of payday.
function setHour(p) {
  for (const el of [$('#sky'), $('#chart')]) el.style.setProperty('--p', p.toFixed(3));
}

// Where the words are, so that no star sits on them.
function wordBoxes(limit) {
  const boxes = [];
  const add = (r) => { if (r.width && r.top + scrollY < limit) boxes.push({ left: r.left, right: r.right, top: r.top + scrollY, bottom: r.bottom + scrollY }); };
  for (const root of [$('#top'), $(`#screen-${tab}`)]) {
    const range = document.createRange();
    const words = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, (n) => (n.data.trim() && !n.parentElement.closest('svg, .sr-only') ? 1 : 2));
    while (words.nextNode()) {
      range.selectNodeContents(words.currentNode);
      const rects = range.getClientRects();
      if (rects.length && rects[0].top + scrollY > limit) break;
      for (const r of rects) add(r);
    }
    for (const el of root.querySelectorAll('.btn, .icon-btn, .view-seg, .toggle-chip, .check span, .nights svg')) add(el.getBoundingClientRect());
  }
  return boxes;
}

// Places the sky once the page has its new layout, before it is painted.
let skyDue = 0;
const skySoon = () => {
  cancelAnimationFrame(skyDue);
  skyDue = requestAnimationFrame(placeSky);
};

// The sky reaches down to the land, wherever that is: the ridge on Home, or the horizon after the
// last bill.
function placeSky() {
  cancelAnimationFrame(skyDue);
  safely('sky', () => {
    const sky = $('#sky');
    const horizon = tab === 'expenses' && expView === 'bills' ? $('#list .horizon') : null;
    const land = tab === 'home' ? $('#chart') : horizon;
    sky.dataset.sky = tab === 'home' ? 'home' : horizon ? 'path' : tab === 'insights' && $('#ridges').offsetHeight ? 'hills' : 'night';
    if (sky.dataset.sky === 'hills') {
      sky.style.setProperty('--ground', `${Math.round($('#ridges').getBoundingClientRect().top + scrollY) + 130}px`);
    } else if (land) {
      const foot = (tab === 'home' ? land : land.querySelector('.horizon-hills')).getBoundingClientRect().bottom;
      // It ends just behind the land. Level with its edge, a sliver of sky would show under it.
      sky.style.setProperty('--ground', `${Math.floor(foot + scrollY) - 2}px`);
    } else {
      sky.style.removeProperty('--ground');
    }
    if (horizon) {
      const from = $('#list .path-start');
      // Measured where the rows belong, since one may still be gliding there.
      if (from) horizon.style.setProperty('--path', `${horizon.offsetTop - from.offsetTop - Math.round(from.offsetHeight / 2)}px`);
    }
    const [w, h] = [sky.clientWidth, sky.clientHeight];
    drawStars($('#stars'), w, h, wordBoxes(h));
  });
}

// Runs a change that makes the page above `el` longer or shorter, and keeps `el` under the finger.
function keepInPlace(el, change) {
  const top = el.getBoundingClientRect().top;
  change();
  scrollBy({ top: el.getBoundingClientRect().top - top, behavior: 'instant' });
}

// The glass lens slides under the open tab, or the chosen view. It appears in place the
// first time and whenever the layout changes, and glides on taps.
function placeLens(bar, animate = true) {
  const lens = bar && bar.querySelector('.lens');
  const on = bar && bar.querySelector('[aria-current="page"], [aria-pressed="true"]');
  if (!lens || !on || !on.offsetWidth) return;
  const still = !animate || !lens.classList.contains('is-placed');
  if (still) lens.classList.add('no-move');
  lens.style.width = `${on.offsetWidth}px`;
  lens.style.height = `${on.offsetHeight}px`;
  lens.style.transform = `translate(${on.offsetLeft}px, ${on.offsetTop}px)`;
  lens.classList.add('is-placed');
  if (still) {
    void lens.offsetWidth;
    lens.classList.remove('no-move');
  }
}
window.addEventListener('resize', () => {
  placeLens($('#tabbar'), false);
  placeLens($('.view-seg'), false);
  placeLens($('#ranges'), false);
  placeLens($('#spendAs'), false);
});

function syncFab() {
  const fab = $('#addFab');
  // On phones the button sits in the middle of the tab bar, so it shows on every tab.
  fab.hidden = false;
  const bill = tab === 'expenses' && expView === 'bills';
  $('#fabLabel').textContent = bill ? 'Add' : 'Log';
  fab.setAttribute('aria-label', bill ? 'Add a bill' : 'Log a purchase');
}

function tabFromHash() {
  const h = location.hash.replace('#', '');
  if (h === 'spending') return showTab('expenses', { push: false, sub: 'spending' });
  if (h === 'expenses') return showTab('expenses', { push: false, sub: 'bills' });
  if (TABS.includes(h)) return showTab(h, { push: false });
  return showTab('home', { push: false });
}

$('#tabbar').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-tab]');
  if (!btn) return;
  // The open tab goes back to its top.
  if (btn.dataset.tab === tab) scrollTo({ top: 0, behavior: reducedMotion() ? 'instant' : 'smooth' });
  showTab(btn.dataset.tab, { sub: btn.dataset.tab === 'expenses' ? expView : null });
});

document.querySelector('.view-seg').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-view]');
  if (!btn) return;
  showTab('expenses', { sub: btn.dataset.view });
});

window.addEventListener('popstate', () => {
  if (location.hash.startsWith('#import=')) return;
  // Going back leaves the sheet too, instead of keeping it over another screen.
  document.querySelectorAll('dialog[open]').forEach(closeDialog);
  tabFromHash();
});

/* ---------- hide amounts ---------- */

function setHidden(on) {
  hidden = on;
  try { localStorage.setItem(HIDE_KEY, on ? '1' : '0'); } catch { /* private mode */ }
  heroShown = null;
  render();
  toast(on ? 'Amounts hidden' : 'Amounts shown');
}

$('#hideBtn').addEventListener('click', () => setHidden(!hidden));
$('#hideSwitch').addEventListener('change', (ev) => setHidden(ev.target.checked));

/* ---------- hero number and chart ---------- */

let recsExpanded = false;
let showYearly = false;
let series = null;
let heroShown = null;
let heroTween = 0;
let heroRoom = 0; // the longest number shown while the chart is being read

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function setHeroLabel(label, negative) {
  $('#remainingLabel').textContent = label;
  $('#remaining').classList.toggle('is-negative', negative);
}

// The big number rolls from its old value to the new one.
function showHeroValue(value, animate) {
  const el = $('#remaining');
  cancelAnimationFrame(heroTween);
  const from = heroShown;
  heroShown = value;
  if (!animate || hidden || from == null || from === value || reducedMotion()) {
    setBig(el, fmt(Math.abs(value)));
    return;
  }
  const start = performance.now();
  const duration = 520;
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - t) ** 3;
    setBig(el, fmt(Math.abs(from + (value - from) * eased)));
    if (t < 1) heroTween = requestAnimationFrame(step);
  };
  heroTween = requestAnimationFrame(step);
}

function setDelta(text, tone = '') {
  const d = $('#delta');
  d.textContent = text;
  d.className = `delta ${tone}`;
}

// With the budget starting on payday, the hero says when the money has to last until.
function heroLabel(m) {
  if (budgetStartDay(state) === 1) return 'Left to spend';
  return `Left until payday, ${shortDate(addDays(periodRange(state, m).end, 1))}`;
}

// Amounts in the three small stat boxes: cents only under a thousand, so they fit.
const statMoney = (n) => (Math.abs(n) >= 1000 ? fmtWhole(n) : fmt(n));

// "Dec 5 to Jan 4" for a budget month that starts on payday.
function periodSpan(m) {
  const r = periodRange(state, m);
  return `${shortDate(r.start)} to ${shortDate(r.end)}`;
}

// One short line under the budget: where it comes from.
function budgetNote(s) {
  const b = s.budget;
  if (b.carry) return `${b.carry > 0 ? '+' : '−'}${statMoney(Math.abs(b.carry))} carried`;
  if (b.adjust) return `${b.adjust > 0 ? '+' : '−'}${statMoney(Math.abs(b.adjust))} changed`;
  if (b.rewards) return `+${statMoney(b.rewards)} cash back`;
  if (b.pay) {
    const checks = b.pay.checks;
    if (!checks.length) return 'No payday';
    if (checks.length === 1) {
      const c = checks[0];
      return c.entered ? `Paid ${shortDate(c.date)}` : `${c.fromHours ? 'From hours' : 'Estimate'}, ${shortDate(c.date)}`;
    }
    const got = checks.filter((c) => c.entered).length;
    if (got === checks.length) return `${got} paychecks`;
    return got ? `${got} of ${checks.length} entered` : `Estimate, ${checks.length} paychecks`;
  }
  return b.from && b.from !== view ? `Since ${monthLabel(b.from, true)}` : 'Monthly';
}

// On payday (and until it is entered), ask how much the paycheck was.
function renderPaydayCard() {
  const card = $('#paydayCard');
  const todo = view === nowMonth() ? paydaysToEnter(state) : [];
  card.hidden = !todo.length;
  if (!todo.length) return;
  const c = todo[0];
  const isToday = c.date === todayISO();
  $('#paydayTitle').textContent = isToday ? 'Payday! How much did you get?' : `How much did you get paid on ${shortDate(c.date)}?`;
  $('#paydaySub').textContent = c.fromHours
    ? `Your ${hoursText(c.hours)} come to about ${fmt(c.amount)}. ${monthName(view)}'s budget uses that until you enter it.`
    : c.estimate
      ? `${monthName(view)}'s budget uses ${fmt(c.amount)} until you enter it.`
      : `It becomes ${monthName(view)}'s budget.`;
  const same = $('#paydaySame');
  same.hidden = !c.estimate;
  const amt = Number.isInteger(c.amount) ? fmtWhole(c.amount) : fmt(c.amount);
  same.textContent = c.fromHours ? `Use ${amt}` : `Same, ${amt}`;
  card.dataset.date = c.date;
  card.dataset.amount = String(c.amount);
}

// Ask once how this person gets paid, until they answer or put it off.
function renderPayAsk() {
  $('#payAskCard').hidden = !!state.paySchedule || !!state.settings.payAsked || view !== nowMonth()
    || !(state.expenses.length || Object.keys(state.budgets).length);
}

// How soon a date is, in words, when it is within a week: "Due today", "Due in 3 days".
// Savings and other optional transfers read "Today", "In 3 days". Further out, or past, it is ''.
function soonText(due, today, optional = false) {
  if (!due) return '';
  const n = daysBetween(today, due);
  if (n < 0 || n > 7) return '';
  const when = n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`;
  return optional ? when[0].toUpperCase() + when.slice(1) : `Due ${when}`;
}

// Unpaid bills from the budget months on either side that come due during this one, because a
// weekend moved payday past their due day. Each is { e, due, month }.
const crossingUnpaid = () => (view === nowMonth()
  ? crossingBills(state, view).filter((x) => !isPaidIn(state, x.e, x.month))
  : []);

// The next few unpaid bills in the month being viewed, by due date.
function renderUpNext(s) {
  const today = todayISO();
  const own = s.items
    .filter((e) => !s.paidMap[e.id])
    .map((e) => ({ e, due: dueDate(state, e, view), month: view }));
  const rows = [...crossingUnpaid(), ...own]
    .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || b.e.payment - a.e.payment)
    .slice(0, 3);
  $('#upNextAll').hidden = !s.items.length && !rows.length;
  if (!rows.length) {
    $('#upNext').innerHTML = `<li class="next-empty">${s.items.length ? `Everything for ${esc(monthName(view))} is marked paid.` : 'Add your bills to see what is due next.'}</li>`;
    return;
  }
  const next = rows.map(({ e, due, month }) => {
    const late = !!due && due < today && view === nowMonth() && !OPTIONAL.includes(e.type);
    const soon = late ? '' : soonText(due, today, OPTIONAL.includes(e.type));
    const kind = soon
      || (e.type === 'bnpl' ? `Pay later, ${bnplRemaining(e, billMonth(state, e, month))} left` : TYPES[e.type].label);
    return `
      <li data-id="${esc(e.id)}" data-month="${esc(month)}">
        <button class="next-row${late ? ' is-late' : ''}" type="button" data-next="${esc(e.id)}" aria-label="${esc(`${e.name}, ${fmt(e.payment)}, ${due ? `due ${shortDate(due)}` : 'no due day'}${late ? ', late' : ''}`)}">
          ${whenHTML(due)}
          <span class="row-text"><span class="row-title">${esc(e.name)}</span><span class="row-sub${late ? ' flag' : soon ? ' soon' : ''}">${late ? 'Late' : esc(kind)}</span></span>
          <span class="row-value">${esc(fmt(e.payment))}</span>
        </button>
      </li>`;
  });
  glideRows($('#upNext'), () => { $('#upNext').innerHTML = next.join(''); });
}

// The date that opens a row: "Dec 21", or "Any day" when it has none.
const whenHTML = (iso) => `<span class="when">${iso ? esc(shortDate(iso)) : 'Any day'}</span>`;

// What stands over the ridge for month m: the money left, the lines under it, and the hour of its sky.
function heroOf(m) {
  const s = monthSummary(state, m);
  const B = s.budget.amount;
  const r = periodRange(state, m);
  const now = nowMonth();
  let days = ['', ''];
  safely('day line', () => { days = dayLines(m, s); });
  return {
    m,
    value: s.remaining,
    label: s.remaining < 0 ? 'Over budget by' : heroLabel(m),
    days,
    delta: B > 0 ? [hidden ? `${fmt(s.committed)} committed` : `${fmt(s.committed)} committed, ${Math.round((s.committed / B) * 100)}% of budget`, s.committed > B ? 'down' : 'up']
      : [s.committed ? `${fmt(s.committed)} committed, set a budget` : 'Set a budget to get started'],
    // A month that is over ends in daylight, and one still to come waits in the dark.
    hour: m === now ? daysBetween(r.start, todayISO()) / Math.max(1, r.days - 1) : monthDiff(m, now) > 0 ? 1 : 0,
  };
}

// The hero when nobody is scrubbing the chart: this month's money left.
function heroDefault() {
  heroRoom = 0;
  $('#heroHead').classList.remove('is-reading');
  const h = heroOf(view);
  setHeroLabel(h.label, h.value < 0);
  showHeroValue(h.value, true);
  $('#scrubReadout').textContent = '';
  setDayLines(h.days);
  setHour(h.hour);

  if (series && series.mode === 'line') {
    const first = series.points[0];
    const last = series.points[series.points.length - 1];
    const diff = round2(last.value - first.value);
    if (Math.abs(diff) < 0.01) {
      setDelta(`No change through ${monthLabel(last.month, true)}`);
    } else {
      setDelta(`${diff > 0 ? '▲' : '▼'} ${fmt(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} left by ${monthLabel(last.month, true)}`, diff > 0 ? 'up' : 'down');
    }
    return;
  }
  setDelta(...h.delta);
}

function buildSeries(m = view) {
  const range = state.settings.chartRange || '1M';
  const zeroLabel = realWhole(0);

  if (range === '1M') {
    const t = monthTimeline(state, m);
    const { paidMap } = monthSummary(state, m);
    const points = t.points.map((p) => ({
      ...p,
      label: shortDate(p.date),
      mark: p.items.length ? (p.items.every((e) => paidMap[e.id]) ? 'paid' : 'due') : '',
    }));
    const end = points[points.length - 1].value;
    return {
      mode: 'step',
      start: t.start,
      points,
      marker: m === nowMonth() ? daysBetween(t.range.start, todayISO()) : null,
      zeroLabel,
      summary: `Money left through ${monthLabel(m)}, from ${fmt(t.start)} down to ${fmt(end)} as payments come due and purchases are logged.`,
    };
  }

  const n = { '3M': 3, '6M': 6, '1Y': 12 }[range] || 6;
  const points = monthsTimeline(state, m, n).map((p) => ({ ...p, label: monthLabel(p.month, true) }));
  return {
    mode: 'line',
    points,
    marker: null,
    zeroLabel,
    summary: `Money left after expenses for ${n} months from ${monthLabel(m)}: ${points.map((p) => `${p.label} ${fmt(p.value)}`).join(', ')}.`,
  };
}

// One day or month on the chart, while a finger, the mouse or an arrow key points at it. Its bills
// and purchases take the two lines under the number, one each, so nothing below moves.
function onScrub(i) {
  const p = series.points[i];
  let label;
  let lines; // [what, amount]
  if (series.mode === 'step') {
    label = `Left on ${p.label}`;
    lines = [
      ...p.items.map((e) => [e.name, `−${fmt(e.payment)}`]),
      ...(p.buys || []).map((b) => [b.note || catName(b.cat), `−${fmt(b.amount)}`]),
    ];
    if (p.moved) lines.push([movedLabel(view, p.rollover), `${p.moved > 0 ? '−' : '+'}${fmt(Math.abs(p.moved))}`]);
    if (!lines.length) lines.push(['Nothing due this day']);
  } else {
    label = `Left in ${monthLabel(p.month)}`;
    lines = [[`${fmt(p.budget)} budget`], [`${fmt(p.total)} in bills`]];
  }
  const more = lines.length > 2 ? ` and ${lines.length - 2} more` : '';
  const text = fmt(p.value);
  cancelAnimationFrame(heroTween);
  heroShown = p.value;
  heroRoom = Math.max(heroRoom, text.length);
  setHeroLabel(label, p.value < 0);
  setBig($('#remaining'), text, heroRoom);
  $('#heroHead').classList.add('is-reading');
  $('#heroDay').innerHTML = lines.slice(0, 2).map(([what, amount], k) => (
    `<p><span class="hero-day-name">${esc(what)}</span>${amount ? ` <span>${esc(amount)}</span>` : ''}${k ? more : ''}</p>`)).join('');
  // The sky takes that day's hour: dark on the first night, bright by payday. It lies behind the page and moves nothing.
  if (series.mode === 'step') setHour(i / Math.max(1, series.points.length - 1));
  $('#scrubReadout').textContent = `${label}: ${text}. ${lines.slice(0, 2).map((l) => l.join(' ')).join(', ')}${more}.`;
}

const chartHandlers = { onScrub, onEnd: heroDefault };

function renderChartArea() {
  series = buildSeries();
  heroDefault();
  const range = state.settings.chartRange || '1M';
  renderRidge($('#chart'), series, chartHandlers);
  document.querySelectorAll('#ranges button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.range === range)));
  placeLens($('#ranges'));
}

/* ---------- render ---------- */

// When a new budget month starts while Funds is open, move to it, unless another month is
// being looked at. An open sheet keeps its month until it closes.
function followNow() {
  const now = nowMonth();
  if (now === seenNow || document.querySelector('dialog[open]')) return;
  if (view === seenNow) view = now;
  seenNow = now;
}

let rest = []; // what the hidden screens still have to draw, as [name, function]
let restDue = 0;
function drawRest() {
  clearTimeout(restDue);
  const parts = rest;
  rest = [];
  for (const [name, fn] of parts) safely(name, fn);
}

// The month in the top bar.
function setMonthLabel(m) {
  const label = $('#monthLabel');
  const isCurrent = m === nowMonth();
  label.innerHTML = `<span class="m-long">${esc(monthLabel(m))}</span><span class="m-short">${esc(monthLabel(m, true))}</span>`;
  label.classList.toggle('is-current', isCurrent);
  const span = budgetStartDay(state) > 1 ? periodSpan(m) : '';
  label.setAttribute('aria-label', `${monthLabel(m)}${span ? `, ${span}` : ''}${isCurrent ? '' : ', tap to jump to this month'}`);
  label.title = span || (isCurrent ? '' : 'Jump to this month');
}

function render() {
  endWalk(false);
  ready = null;
  followNow();
  const s = monthSummary(state, view);
  setMonthLabel(view);

  $('#setup').hidden = Object.keys(state.budgets).length > 0 || !!(state.paySchedule && state.paySchedule.ask);
  $('#hideBtn').setAttribute('aria-pressed', String(hidden));
  $('#hideBtn').setAttribute('aria-label', hidden ? 'Show amounts' : 'Hide amounts');
  $('#remaining').title = hidden ? 'Tap to show amounts' : 'Tap to hide amounts';

  safely('chart', renderChartArea);

  const stat = (sel, value) => rollTo($(sel), value, (n) => { $(sel).textContent = statMoney(n); });
  stat('#budgetValue', s.budget.amount);
  $('#budgetFrom').textContent = budgetNote(s);

  const planned = state.categories.reduce((t, c) => t + (c.limit > 0 ? c.limit : 0), 0);
  stat('#spentValue', s.spent);
  $('#spentSub').textContent = planned > 0
    ? `of ${Number.isInteger(planned) ? fmtWhole(planned) : statMoney(planned)}`
    : s.purchases.length ? `${s.purchases.length} purchase${s.purchases.length === 1 ? '' : 's'}` : 'Nothing logged';
  stat('#dueValue', s.due);
  const unpaid = s.items.filter((e) => !s.paidMap[e.id]).length;
  $('#paidValue').textContent = s.items.length ? (unpaid ? `${unpaid} bill${unpaid === 1 ? '' : 's'}` : 'All paid') : 'No bills';
  $('#countValue').textContent = s.items.length ? String(s.items.length) : '';

  // The open screen is drawn now. The hidden ones wait until its motion is over, or until one is opened.
  clearTimeout(restDue);
  rest = [];
  const on = (screens, name, fn) => {
    if (!window.fundsReady || screens.includes(tab)) safely(name, fn);
    else rest.push([name, fn]);
  };
  on('home', 'payday card', renderPaydayCard);
  on('home', 'pay question', renderPayAsk);
  on('home', 'leftover card', renderLeftoverCard);
  on('home', 'hours', renderHoursHome);
  if (hoursDialog.open) safely('time card', renderHoursSheet);
  if (budgetDialog.open) safely('budget', renderBudgetSheet);
  if (expenseDialog.open) safely('statement', renderStatement);
  on('home', 'up next', () => renderUpNext(s));
  on('insights', 'forecast', renderForecast);
  on('home insights', 'recommendations', renderRecs);
  on('expenses', 'bills', () => renderList(s));
  on('expenses', 'spending', () => renderSpending(s));
  on('insights', 'plan', renderPlan);
  on('insights', 'paychecks', renderPaychecks);
  on('insights', 'goals', renderGoals);
  on('insights', 'net worth', renderWorth);
  on('insights', 'spending pie', renderPieChart);
  on('insights', 'trends', renderTrends);
  on('insights', 'breakdown', () => renderBreakdown(s));
  on('settings', 'settings', renderSettings);
  if (rest.length) restDue = setTimeout(drawRest, 700);
  gliding = null;
  if (window.fundsReady) enterScreen(null);
  skySoon();
}

// The last tips drawn, by id, so a tap on one can find what its button does.
let tips = new Map();

function recHTML(r) {
  return `
    <li class="rec ${r.level}" data-tip="${esc(r.id)}">
      <span class="rec-icon">${REC_ICON[r.level]}</span>
      <div>
        <h3>${esc(r.title)}</h3>
        <p>${esc(r.body)}</p>
        ${r.action ? `<button class="btn small rec-do" type="button" data-tip-do aria-label="${esc(`${r.action.label}: ${r.title}`)}">${esc(r.action.label)}</button>` : ''}
      </div>
      <button class="icon-btn rec-hide" type="button" data-tip-hide aria-label="${esc(`Hide: ${r.title}`)}">${ICONS.close}</button>
    </li>`;
}

// Where the month is heading, once there are enough purchases to go on. Only for the current month.
function renderForecast() {
  const f = budgetForecast(state, view);
  $('#forecastSection').hidden = !f;
  if (!f) return;
  const until = f.payday ? shortDate(f.payday) : `the end of ${monthName(view)}`;
  const pace = f.paceDays === 28 ? 'the last 4 weeks' : `the last ${f.paceDays} days`;
  const usual = `At about ${dayAmount(f.perDay)} a day, your pace over ${pace}`;
  const away = f.runsOut ? daysBetween(f.runsOut, f.payday || addDays(f.end, 1)) : 0;
  $('#forecastTitle').textContent = f.payday ? 'Payday forecast' : 'Month forecast';
  $('#forecastBig').textContent = f.left < 0 ? `About ${fmtWhole(Math.ceil(-f.left))} short` : `About ${fmtWhole(Math.floor(f.left))} left`;
  const delta = $('#forecastDelta');
  delta.className = `delta ${f.left < 0 ? 'down' : 'up'}`;
  let sub;
  if (f.left >= 0) {
    delta.textContent = f.payday ? `On track for payday, ${longDate(f.payday)}` : `On track for the end of ${monthName(view)}`;
    sub = `${usual}. Every bill due by then is already set aside.`;
  } else if (f.runsOut) {
    delta.textContent = `Runs out around ${shortDate(f.runsOut)}, ${away} day${away === 1 ? '' : 's'} before ${f.payday ? 'payday' : 'the month ends'}`;
    sub = `${usual}. Keep it to ${dayAmount(f.keepTo)} a day to make it to ${until}.`;
  } else {
    delta.textContent = f.have < 0 ? `Already ${fmt(-f.have)} over budget` : 'Nothing left after bills';
    sub = `Counts about ${dayAmount(f.perDay)} a day until ${until}, your pace over ${pace}.`;
  }
  if (f.big.length) {
    sub += ` Leaves out ${f.big.length === 1 ? 'a one-time buy' : `${f.big.length} one-time buys`}: ${f.big.map((p) => `${p.note || catName(p.cat)}, ${fmt(p.amount)}`).join('; ')}.`;
  }
  $('#forecastSub').textContent = sub;
  renderForecastPlot(f);
}

// The forecast drawn: what was left to spend each day, and where the usual pace leads from here.
let paceShown = null;
function renderForecastPlot(f) {
  paceShown = f;
  const s = monthSummary(state, view);
  const r = periodRange(state, view);
  const today = daysBetween(r.start, todayISO()) + 1;
  const start = round2(s.budget.amount - s.total);
  const past = [[0, start]];
  for (let d = 1; d < today; d += 1) {
    const day = addDays(r.start, d - 1);
    past.push([d, round2(start - s.purchases.reduce((t, p) => (p.date <= day ? t + (Number(p.amount) || 0) : t), 0))]);
  }
  past.push([today, f.have]);
  const box = $('#pace').parentElement.querySelectorAll('.pace, #paceAxis, .chart-key');
  box.forEach((el) => { el.hidden = f.have <= 0; });
  if (f.have <= 0) return;
  const out = f.left < 0 && f.runsOut ? daysBetween(r.start, f.runsOut) + 1 : null;
  const last = f.payday || r.end;
  const at = renderPace($('#pace'), {
    past,
    to: out != null ? [out, 0, true] : [r.days, f.left, false],
    days: r.days,
    summary: `${fmt(f.have)} left to spend now, ${out != null ? `gone around ${shortDate(f.runsOut)}` : `about ${fmtWhole(f.left)} left on ${shortDate(last)}`} at your pace.`,
  });
  const where = at.now / at.width;
  $('#paceAxis').innerHTML = `<span>${where < 0.2 ? '' : esc(shortDate(r.start))}</span><span class="axis-at" style="left:${(where * 100).toFixed(1)}%">today</span><span>${where > 0.8 ? '' : esc(shortDate(last))}</span>`;
}

function renderRecs() {
  const all = buildRecommendations(state, view, new Date(), { fmt, whole: fmtWhole });
  const off = state.settings.hiddenTips;
  const recs = all.filter((r) => !off[r.id]);
  tips = new Map(recs.map((r) => [r.id, r]));
  // The forecast at the top of Insights already says it, so its tip only shows on Home.
  const listed = recs.filter((r) => !r.id.startsWith('forecast:'));
  glideRows($('#recs'), () => {
    $('#recs').innerHTML = listed.map(recHTML).join('')
      || '<li class="rec-empty">Nothing needs your attention right now.</li>';
  });
  const hiddenNow = all.length - recs.length;
  $('#recsHidden').hidden = !hiddenNow;
  $('#recsHidden').textContent = `Show ${hiddenNow} hidden`;
  // Home shows the most urgent three; the rest are in Insights.
  $('#homeRecsSection').hidden = !recs.length;
  glideRows($('#homeRecs'), () => { $('#homeRecs').innerHTML = recs.slice(0, 3).map(recHTML).join(''); });
  const more = $('#homeRecsMore');
  more.hidden = recs.length <= 3;
  more.textContent = `See all ${recs.length} in Insights`;
}

// Hide a tip. Tips about one month are gone after it, so old ones are cleared out here.
function hideTip(id) {
  withUndo('Tip hidden. Insights can show it again', () => {
    const now = nowMonth();
    const keep = Object.entries(state.settings.hiddenTips).filter(([k]) => {
      const m = /@(\d{4}-\d{2})$/.exec(k);
      return !m || monthDiff(m[1], now) <= 0;
    });
    state.settings.hiddenTips = { ...Object.fromEntries(keep), [id]: now };
  });
}

function showInsight(section) {
  showTab('insights');
  $(section).scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
}

// What each tip's button does.
const TIP_DO = {
  budget: () => openBudget(),
  bills: () => showTab('expenses', { sub: 'bills' }),
  spending: () => showTab('expenses', { sub: 'spending' }),
  plan: () => showInsight('#planSection'),
  bill: (a) => openExpense(a.id),
  statement: (a) => openPad('statement', { id: a.id }),
  'pay-statement': (a) => payWholeStatement(a.id),
  type: (a) => openType(a.type),
  category: (a) => openCategory(a.id, a.limit),
  paid: (a) => payBills(a.bills),
  goal: (a) => addToGoal(a.id, a.amount),
  'new-goal': () => openGoal(),
  hours: (a) => openHours(a.date),
  month: (a) => { view = a.month; render(); showTab('expenses', { sub: 'bills' }); },
  calendar: () => openCalendar(),
  backup: () => exportBackup(),
};

function onTipTap(ev) {
  const li = ev.target.closest('[data-tip]');
  const tip = li && tips.get(li.dataset.tip);
  if (!tip) return;
  if (ev.target.closest('[data-tip-hide]')) hideTip(tip.id);
  else if (ev.target.closest('[data-tip-do]')) TIP_DO[tip.action.do](tip.action);
}
$('#recs').addEventListener('click', onTipTap);
$('#homeRecs').addEventListener('click', onTipTap);
$('#recsHidden').addEventListener('click', () => {
  withUndo('Showing every tip', () => { state.settings.hiddenTips = {}; });
});

/* ---------- bill rows ---------- */

// One short subtitle per row: the single most useful detail. Its date opens the row.
function metaFor(e, skipped = false, late = false) {
  const bits = [];
  const bm = billMonth(state, e, view);

  if (skipped) {
    bits.push('<span>Not counted this month</span>');
    if (e.type === 'bnpl') {
      const left = bnplRemaining(e, bm);
      bits.push(`<span>${left} payment${left === 1 ? '' : 's'} from ${esc(monthLabel(addMonths(bm, 1), true))}</span>`);
    }
    return bits.join('');
  }

  if (late) bits.push('<span class="flag">Late</span>');

  if (e.type === 'bnpl') {
    const left = bnplRemaining(e, bm);
    bits.push(`<span>${left === 1 ? 'Last payment' : `${left} payments left`}</span>`);
  } else if (statementFor(e, bm)) {
    const st = statementIn(e, bm);
    bits.push(st.rolled > 0
      ? `<span class="${st.interest === 0 ? '' : 'flag'}">${fmt(st.rolled)} rolls over</span>`
      : '<span>Full statement</span>');
  } else if (cashbackFor(e) > 0 && !(e.balance > 0)) {
    bits.push(`<span>${e.cashback}% cash back</span>`);
  } else if (HAS_BALANCE.includes(e.type) && e.balance != null) {
    bits.push(`<span>${fmtWhole(e.balance)}${e.apr != null ? ` at ${esc(e.apr)}%` : ' balance'}</span>`);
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

// When a yearly subscription renews in another month: "Mar 4", or "March" without a day.
function renewalText(e) {
  const when = nextRenewal(e, billMonth(state, e, view));
  const [y, mo] = when.split('-').map(Number);
  return dateText(y, mo, Math.min(e.dueDay || 1, daysInMonth(when)), e.dueDay ? { month: 'short', day: 'numeric' } : { month: 'long' });
}

// Unpaid and past its due date in the current month. Contributions and transfers are never late.
function isLate(e, paidMap) {
  const due = dueDate(state, e, view);
  return !paidMap[e.id] && view === nowMonth() && !!due && !OPTIONAL.includes(e.type) && due < todayISO();
}

const DONE_WORD = { roth: ['Contributed', 'contributed'], savings: ['Transferred', 'transferred'] };
const doneWord = (e) => (DONE_WORD[e.type] || ['Paid', 'paid']);

// Longer details shown at the top of the edit sheet.
function detailFor(e) {
  if (e.type === 'savings') {
    const per = monthlyInterest(e.balance, e.apy);
    const note = 'Only the monthly transfer counts toward your budget; the balance is savings.';
    return per > 0 ? `Earns about ${fmt(per)} a month (${fmt(per * 12)} a year) at ${e.apy}% APY. ${note}` : `${note} Add a balance and APY to see the interest it earns.`;
  }
  if (isYearly(e)) {
    const when = nextRenewal(e, billMonth(state, e, view));
    return `Renews in ${monthLabel(when)}${e.dueDay ? ` on the ${ordinal(e.dueDay)}` : ''} for ${fmt(e.payment)}, about ${fmt(e.payment / 12)} a month.`;
  }
  if (e.type === 'bnpl') {
    const left = bnplRemaining(e, billMonth(state, e, view));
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
    return `${fmt(y.total)} of the ${fmt(y.limit)} limit planned for ${year}.${e.balance > 0 ? ` Account value ${fmt(e.balance)}.` : ''}`;
  }
  return '';
}

// A list row. With `swipe`, it slides to reveal "Paid" on the left and Edit and Remove on the right.
// `month` is set when the row belongs to another budget month than the one being viewed, and
// `days` is how far it stands from the one before it on the path to payday.
function rowHTML({ id, cls = '', when = '', left = '', name, meta, amount, swipe = null, rightLabel = 'Paid', label, month = null, days = null }) {
  const under = swipe ? `
        <div class="swipe-under" aria-hidden="true">
          <span class="swipe-paid">${ICONS.check} ${esc(rightLabel)}</span>
          <span class="swipe-btns"><button type="button" tabindex="-1" data-swipe-act="edit">Edit</button><button type="button" tabindex="-1" class="swipe-remove" data-swipe-act="remove">Remove</button></span>
        </div>` : '';
  return `
      <li class="item ${cls}" data-id="${esc(id)}"${month ? ` data-month="${esc(month)}"` : ''}${swipe ? ` data-swipe="${swipe}"` : ''}${days != null ? ` style="--days:${days}"` : ''}>${under}
        <div class="item-row">
          <span class="when">${esc(when)}</span>
          ${left}
          <button class="item-main" type="button" data-action="edit" aria-label="${esc(label || `Edit ${name}`)}">
            <span class="item-text"><span class="item-name">${esc(name)}</span><span class="item-meta">${meta}</span></span>
            <span class="amt-pill">${amount}</span>
          </button>
        </div>
      </li>`;
}

// The sort menu is as wide as the words it shows, so its arrow stands beside them.
let fitted = null;
function fitSort() {
  const el = $('#sortSelect');
  if (fitted === el.value) return;
  fitted = el.value;
  const css = getComputedStyle(el);
  const ink = document.createElement('canvas').getContext('2d');
  ink.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
  el.style.width = `${Math.ceil(ink.measureText(el.selectedOptions[0].text).width) + 50}px`;
}
document.fonts?.ready.then(() => { fitted = null; fitSort(); });

let takes = new Map(); // what each unpaid bill in the list takes, by lightOf
const lightOf = (id, month) => `${id}|${month || ''}`;

// What the bills still take, and how many there are.
function showOwed(due, n) {
  rollTo($('#owedBig'), due, (left) => setBig($('#owedBig'), fmt(left)));
  const until = startsOnPayday(state) ? 'payday' : monthName(addMonths(view, 1));
  $('#owedSub').textContent = n
    ? `still due, ${n} bill${n === 1 ? '' : 's'} ${view !== nowMonth() ? `in ${monthName(view)}` : startsOnPayday(state) ? 'before payday' : 'this month'}`
    : `due. Clear sky until ${until}.`;
}

function renderList(s) {
  lightRun.callOff();
  const { sort, paidLast } = state.settings;
  const ordered = sortExpenses(s.items, sort, s.paidMap, paidLast, budgetStartDay(state));
  // Plans not counted this month always sit at the end of the list.
  const skipped = sortExpenses(s.skipped, sort, {}, true, budgetStartDay(state));

  const crossing = crossingUnpaid();
  const total = s.items.length + skipped.length + crossing.length;
  $('#empty').hidden = total + s.upcoming.length > 0;
  $('#swipeHint').hidden = s.items.length + crossing.length === 0 || swipedOnce();
  $('#listTools').hidden = total < 2;
  $('#sortSelect').value = SORTS[sort] ? sort : 'due';
  fitSort();
  $('#paidLastBtn').setAttribute('aria-pressed', String(!!paidLast));

  const now = nowMonth();
  const billRow = ({ e, due, isPaid, late, meta, month = null }, days = null) => {
    const [done] = doneWord(e);
    const check = `
          <button class="check" type="button" data-action="toggle" aria-pressed="${isPaid}" aria-label="${isPaid ? `Mark not ${done.toLowerCase()}` : `Mark ${done.toLowerCase()}`}: ${esc(e.name)}">
            <span>${ICONS.check}</span>
          </button>`;
    return rowHTML({
      id: e.id,
      cls: `${isPaid ? 'is-paid' : ''} ${late ? 'is-late' : ''}`,
      when: due ? shortDate(due) : 'Any day',
      left: check,
      name: e.name,
      meta,
      amount: fmt(e.payment),
      swipe: 'bill',
      rightLabel: isPaid ? `Not ${done.toLowerCase()}` : done,
      month,
      days,
    });
  };
  const own = ordered.map((e) => {
    const late = isLate(e, s.paidMap);
    return { e, due: dueDate(state, e, view), isPaid: !!s.paidMap[e.id], late, meta: metaFor(e, false, late) };
  });
  // Bills the months on either side pay for: last month's come first, next month's after this
  // month's unpaid ones. They say whose budget they are in, since this month's totals leave them out.
  const today = todayISO();
  const crossRow = ({ e, due, month }) => {
    const late = due < today && !OPTIONAL.includes(e.type);
    return { e, due, isPaid: false, late, month, meta: `${late ? '<span class="flag">Late</span>' : ''}<span>${esc(monthName(month))}'s budget</span>` };
  };
  const firstPaid = paidLast ? own.findIndex((x) => x.isPaid) : -1;
  const ahead = firstPaid < 0 ? own : own.slice(0, firstPaid);
  const behind = firstPaid < 0 ? [] : own.slice(firstPaid);
  ahead.push(...crossing.filter((x) => x.month > view).map(crossRow));
  ahead.unshift(...crossing.filter((x) => x.month < view).map(crossRow));

  // By due date, the bills stand along the path to payday, as far apart as the days between them.
  // With no bills yet, the path is still there, all the way to the sunrise.
  const onPath = (own.length > 0 || !total) && $('#sortSelect').value === 'due';
  $('#list').classList.toggle('is-path', onPath);
  const counted = onPath ? pathRows(ahead, billRow, today) : ahead.map((x) => billRow(x));
  if (onPath && behind.length) counted.push(`<li class="list-head">${behind.length === 1 ? '1 bill' : `${behind.length} bills`} paid, ${esc(fmt(s.paid))}</li>`);
  counted.push(...behind.map((x) => billRow(x)));
  const notCounted = skipped.map((e) => rowHTML({
    id: e.id,
    cls: 'is-skipped',
    when: e.dueDay ? shortDate(dueDate(state, e, view)) : '',
    left: `
          <button class="check include" type="button" data-action="include" aria-label="Count ${esc(e.name)} in ${esc(monthLabel(view))}">
            <span>${ICONS.plus}</span>
          </button>`,
    name: e.name,
    meta: metaFor(e, true),
    amount: fmt(e.payment),
    swipe: 'skip',
  }));
  // Yearly subscriptions that renew in other months, behind a toggle.
  const yearly = [];
  if (s.upcoming.length) {
    const n = s.upcoming.length;
    yearly.push(`<li class="list-toggle"><button type="button" data-action="toggle-yearly" aria-expanded="${showYearly}"><span>${n} yearly subscription${n === 1 ? ' renews' : 's renew'} in other months</span>${ICONS.down}</button></li>`);
    if (showYearly) {
      yearly.push(...s.upcoming.map((e) => rowHTML({
        id: e.id,
        cls: 'is-upcoming',
        when: renewalText(e),
        left: `<span class="slot-icon">${ICONS.calendar}</span>`,
        name: e.name,
        meta: '<span>Renews yearly</span>',
        amount: fmt(e.payment),
        swipe: 'skip',
      })));
    }
  }
  glideRows($('#list'), () => { $('#list').innerHTML = [...counted, ...notCounted, ...yearly].join(''); });

  const unpaid = own.filter((x) => !x.isPaid);
  takes = new Map([...unpaid, ...crossing].map(({ e, month }) => [lightOf(e.id, month), e.payment]));
  $('#owed').hidden = !s.items.length;
  showOwed(s.due, unpaid.length);
}

// The path from tonight, past each bill, down to where the sun comes up.
function pathRows(rows, billRow, today) {
  const r = periodRange(state, view);
  const morning = addDays(r.end, 1);
  const out = [];
  let from = null;
  // Days from the stop before. The first stop has none before it, and a bill without a date
  // stands with the one above it.
  const gap = (day) => {
    const n = from && day ? Math.max(0, daysBetween(from, day)) : 0;
    if (day && (!from || day > from)) from = day;
    return n;
  };
  let waiting = view === nowMonth();
  const tonight = () => {
    waiting = false;
    const days = gap(today);
    out.push(`<li class="tonight${out.length ? '' : ' path-start'}" style="--days:${days}"><span class="when">${esc(shortDate(today))}</span><i></i><span>Today</span></li>`);
  };
  for (const x of rows) {
    if (waiting && (!x.due || x.due >= today)) tonight();
    const days = gap(x.due);
    const row = billRow(x, days);
    out.push(out.length ? row : row.replace('class="item ', 'class="item path-start '));
  }
  if (waiting) tonight();
  const what = startsOnPayday(state) ? 'Payday' : `${monthName(addMonths(view, 1))} begins`;
  const [y, mo, d] = morning.split('-').map(Number);
  out.push(`<li class="horizon" style="--days:${gap(morning)}"><i class="horizon-sun"></i>${horizonSVG()}<span class="horizon-name">${esc(what)}, ${esc(dateText(y, mo, d, { weekday: 'long', month: 'short', day: 'numeric' }))}</span></li>`);
  return out;
}

// After a change someone made, every row that has a new place glides there, and a new row comes in.
// `gliding` is set for that one render: {}, or { flare: id } for a bill that was marked, whose light flares.
let gliding = null;
// Under a sheet that is still leaving, the change waits a moment, so that it is seen.
const onceSeen = () => ({ delay: leaving.size ? 160 : 0, fill: 'backwards' });
function glideRows(list, change) {
  if (!gliding || reducedMotion() || list.closest('[hidden]')) {
    change();
    return;
  }
  // A bill can stand here twice, for two budget months.
  const key = (li) => `${li.dataset.id || li.dataset.tip || li.classList[0]}|${li.dataset.month || ''}`;
  const rows = () => [...list.children].filter((li) => !li.matches('.horizon'));
  const tops = () => new Map(rows().map((li) => [key(li), li.getBoundingClientRect().top]));
  const was = tops();
  change();
  const is = tops();
  for (const li of rows()) {
    const dy = was.get(key(li)) - is.get(key(li));
    if (Math.abs(dy) > 1) li.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 640, easing: EASE_OUT, ...onceSeen() });
    else if (Number.isNaN(dy)) li.animate([{ transform: 'translateY(-14px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 420, easing: 'ease-out', ...onceSeen() });
    if (gliding.flare && li.dataset.id === gliding.flare) li.classList.add('is-flaring');
  }
}

// Mark a bill paid for budget month `month`. While looking at the current month this also updates
// its balance: a card or loan goes down by the payment minus a month of interest, or by the payment alone
// when the card's statement is in; savings go up.
// Returns the new balance, or null when it did not change.
function markPaid(e, month) {
  const bm = billMonth(state, e, month);
  const next = view === nowMonth() ? balanceAfterPaid(e, bm) : null;
  (state.paid[bm] ||= {})[e.id] = next != null ? { delta: round2(next - Number(e.balance)) } : true;
  if (next != null) e.balance = next;
  return next;
}

// Mark every bill in a tip paid at once: [{ id, month }].
function payBills(bills) {
  const list = bills
    .map((b) => ({ e: state.expenses.find((x) => x.id === b.id), month: b.month }))
    .filter((x) => x.e && !isPaidIn(state, x.e, x.month));
  if (!list.length) return;
  if (list.length === 1) {
    togglePaid(list[0].e.id, list[0].month);
    return;
  }
  withUndo(`${list.length} bills marked paid`, () => list.forEach((x) => markPaid(x.e, x.month)));
}

// Toggle paid for a bill. `month` is its budget month, when it is not the one being viewed.
function togglePaid(id, month = view) {
  const e = state.expenses.find((x) => x.id === id);
  if (!e) return;
  const point = undoPoint();
  const map = (state.paid[billMonth(state, e, month)] ||= {});
  let balance = null;
  if (map[id]) {
    const rec = map[id];
    if (isObj(rec) && typeof rec.delta === 'number' && e.balance != null) {
      e.balance = Math.max(0, round2(Number(e.balance) - rec.delta));
      balance = e.balance;
    }
    delete map[id];
  } else {
    balance = markPaid(e, month);
  }
  gliding = { flare: id };
  point.done();
  save();
  render();
  // Always shown, so an Undo left over from an earlier change cannot take this one back too.
  const [, done] = doneWord(e);
  const what = map[id] ? `${e.name} marked ${done}` : `${e.name} marked not ${done}`;
  toast(`${what}${balance != null ? `. Balance ${fmt(balance)}` : ''}`, {
    label: 'Undo',
    run: () => {
      point.back();
      gliding = {};
      save();
      render();
    },
  });
}

function removeExpense(id, month = view) {
  const e = state.expenses.find((x) => x.id === id);
  if (!e) return;
  const bm = billMonth(state, e, month);
  const startedEarlier = monthDiff(e.start, bm) > 0;
  withUndo(startedEarlier ? `${e.name} removed from ${monthLabel(month)} on` : `${e.name} removed`, () => {
    if (startedEarlier) {
      state.expenses = state.expenses.map((x) => (x.id === e.id ? { ...x, end: addMonths(bm, -1) } : x));
      for (const [m, map] of Object.entries(state.paid)) {
        if (monthDiff(bm, m) >= 0) delete map[e.id];
      }
    } else {
      state.expenses = state.expenses.filter((x) => x.id !== e.id);
      for (const map of Object.values(state.paid)) delete map[e.id];
    }
    const left = state.expenses.find((x) => x.id === e.id);
    if (e.type === 'savings' && (!left || isGone(state, left))) state.goals = keepSaved(state.goals, e);
  });
}

$('#list').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-action]');
  if (!btn) return;
  if (btn.dataset.action === 'toggle-yearly') {
    showYearly = !showYearly;
    gliding = {};
    render();
    return;
  }
  const { id, month } = btn.closest('.item').dataset;
  if (btn.dataset.action === 'edit') return openExpense(id);
  if (btn.dataset.action === 'include') {
    const e = state.expenses.find((x) => x.id === id);
    if (!e) return;
    e.skip = (e.skip || []).filter((k) => k !== billMonth(state, e, view));
    save();
    render();
    toast(`${e.name} counted in ${monthLabel(view)}`);
    return;
  }
  togglePaid(id, month);
});

// The swipe hint goes away once a swipe has been used.
const swipedOnce = () => { try { return localStorage.getItem('funds:swiped') === '1'; } catch { return false; } };
const markSwiped = () => { try { localStorage.setItem('funds:swiped', '1'); } catch { /* private mode */ } };

enableSwipe($('#list'), {
  onRight: (id, month) => { markSwiped(); togglePaid(id, month); },
  onEdit: (id) => { markSwiped(); openExpense(id); },
  onRemove: (id, month) => { markSwiped(); removeExpense(id, month); },
});

// Running down the lights: the total and the message say what letting go would do.
function showRun(rows) {
  const left = new Map(takes);
  let sum = 0;
  for (const li of rows || []) {
    const light = lightOf(li.dataset.id, li.dataset.month);
    sum = round2(sum + left.get(light));
    left.delete(light);
  }
  // Bills from another month's budget are not in this month's total.
  const own = [...left].filter(([light]) => light.endsWith('|'));
  showOwed(round2(own.reduce((t, [, amount]) => t + amount, 0)), own.length);
  learned('run');
  // It stays for as long as the finger does.
  toast(rows?.length ? `${rows.length} bill${rows.length === 1 ? '' : 's'}, ${fmt(sum)}` : 'Let go to keep them', null, 600000);
  if (!rows) $('#toast').classList.remove('show');
}

const lightRun = enableRun($('#list'), {
  lights: () => [...$('#list').querySelectorAll('.item[data-swipe="bill"]')].filter((li) => takes.has(lightOf(li.dataset.id, li.dataset.month))),
  show: showRun,
  take: (rows) => payBills(rows.map(({ dataset: { id, month } }) => ({ id, month: month || view }))),
});

/* ---------- breakdown ---------- */

function renderBreakdown(s) {
  const totals = {};
  for (const e of s.items) totals[e.type] = (totals[e.type] || 0) + e.payment;
  if (s.spent > 0) totals.spending = s.spent;
  const rows = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  $('#breakdownSection').hidden = rows.length === 0;
  if (!rows.length) return;
  const base = Math.max(s.budget.amount, s.committed) || 1;
  const share = (amt) => {
    if (!(s.budget.amount > 0) || hidden) return '';
    const p = (amt / s.budget.amount) * 100;
    return `, ${p > 0 && p < 1 ? '<1' : Math.round(p)}%`;
  };
  const labelOf = (type) => (type === 'spending' ? 'Everyday spending' : TYPES[type].label);
  $('#breakdown').innerHTML = rows.map(([type, amt]) => `
    <li>
      <button class="brk-row" type="button" data-type="${type}" aria-label="${esc(labelOf(type))}, ${fmt(amt)}. Show these expenses">
        <span class="brk-top"><span class="brk-name">${esc(labelOf(type))}</span><span class="brk-right"><span class="brk-amt">${fmt(amt)}${esc(share(amt))}</span>${ICONS.chev}</span></span>
        <span class="brk-bar"><span style="width:${(amt / base) * 100}%"></span></span>
      </button>
    </li>`).join('');
}

const typeDialog = $('#typeDialog');

function openType(type) {
  if (type === 'spending') {
    showTab('expenses', { sub: 'spending' });
    return;
  }
  const s = monthSummary(state, view);
  const items = sortExpenses(s.items.filter((e) => e.type === type), 'amount-desc');
  const upcoming = s.upcoming.filter((e) => e.type === type);
  const total = items.reduce((t, e) => t + e.payment, 0);
  let summary = `${fmt(total)} in ${monthLabel(view)}`;
  if (s.budget.amount > 0 && !hidden) {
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
  $('#typeList').innerHTML = [
    ...items.map((e) => {
      const late = isLate(e, s.paidMap);
      return rowHTML({ id: e.id, cls: `${s.paidMap[e.id] ? 'is-paid' : ''} ${late ? 'is-late' : ''}`, when: e.dueDay ? shortDate(dueDate(state, e, view)) : 'Any day', name: e.name, meta: metaFor(e, false, late), amount: fmt(e.payment) });
    }),
    ...upcoming.map((e) => rowHTML({ id: e.id, cls: 'is-upcoming', when: renewalText(e), name: e.name, meta: '<span>Renews yearly</span>', amount: fmt(e.payment) })),
  ].join('');
  openDialog(typeDialog);
}

$('#breakdown').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-type]');
  if (btn) openType(btn.dataset.type);
});

$('#typeList').addEventListener('click', (ev) => {
  const btn = ev.target.closest('.item');
  if (!btn) return;
  closeDialog(typeDialog);
  openExpense(btn.dataset.id);
});

/* ---------- everyday spending ---------- */

const catOf = (id) => state.categories.find((c) => c.id === id);
const catName = (id) => (catOf(id) || catOf('other') || state.categories[state.categories.length - 1] || { name: 'Other' }).name;

let barWas = new Map(); // how wide each category's bar is, in percent
function renderSpending(s) {
  const cats = categorySummary(state, view);
  const planned = cats.reduce((t, c) => t + (c.limit > 0 ? c.limit : 0), 0);
  $('#spendTotal').innerHTML = `<strong>${esc(fmt(s.spent))}</strong> spent in ${esc(monthName(view))}${planned > 0 ? ` of ${esc(fmt(planned))} planned` : ''}`;
  const maxSpent = Math.max(1, ...cats.map((c) => c.spent));
  const wide = new Map();
  $('#catList').innerHTML = cats.map((c) => {
    const over = c.limit > 0 && c.spent > c.limit;
    const width = c.limit > 0 ? Math.min(100, (c.spent / c.limit) * 100) : (c.spent / maxSpent) * 100;
    wide.set(c.id, width);
    const amount = c.limit > 0 ? `${fmt(c.spent)} of ${fmt(c.limit)}` : fmt(c.spent);
    // Over its limit, the words say by how much; the usual "x of y" moves under the bar.
    const shown = over ? `${fmt(round2(c.spent - c.limit))} over` : amount;
    return `
      <li>
        <button class="cat-row" type="button" data-cat="${esc(c.id)}" aria-label="${esc(c.name)}: ${esc(over ? `${shown}, ${amount}` : amount)}. Edit category">
          <span class="brk-top"><span class="brk-name">${esc(c.name)}</span><span class="brk-right"><span class="brk-amt cat-amt ${over ? 'over' : ''}">${esc(shown)}</span>${ICONS.chev}</span></span>
          <span class="brk-bar"><span class="${over ? 'over' : ''}" style="width:${width}%"></span></span>${over ? `
          <span class="cat-note">${esc(amount)}</span>` : ''}
        </button>
      </li>`;
  }).join('');
  // A bar grows or shrinks from where it was, when it can be seen.
  if (!reducedMotion() && !$('#catList').closest('[hidden]')) {
    for (const row of $('#catList').querySelectorAll('[data-cat]')) {
      const [from, to] = [barWas.get(row.dataset.cat), wide.get(row.dataset.cat)];
      if (from != null && to && from !== to) row.querySelector('.brk-bar span').animate([{ transform: `scaleX(${from / to})` }, { transform: 'none' }], { duration: 640, easing: EASE_OUT, ...onceSeen() });
    }
  }
  barWas = wide;
  glideRows($('#buyList'), () => { $('#buyList').innerHTML = s.purchases.map(buyRow).join(''); });
  $('#buyEmpty').hidden = s.purchases.length > 0;
  $('#buyEmpty').textContent = `No purchases logged in ${monthName(view)} yet. Tap Log to add one.`;
}

function buyRow(p) {
  return rowHTML({
    id: p.id,
    cls: 'is-buy',
    when: shortDate(p.date),
    name: p.note || catName(p.cat),
    meta: p.note ? `<span>${esc(catName(p.cat))}</span>` : '',
    amount: fmt(p.amount),
    swipe: 'buy',
    label: `Edit purchase: ${p.note || catName(p.cat)}`,
  });
}

function removePurchase(id) {
  const p = state.purchases.find((x) => x.id === id);
  if (!p) return;
  withUndo(`Removed ${fmt(p.amount)} ${p.note ? `for ${p.note}` : `from ${catName(p.cat)}`}`, () => {
    state.purchases = state.purchases.filter((x) => x.id !== id);
  });
}

$('#buyList').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-action="edit"]');
  if (btn) openPad('buy', { id: btn.closest('.item').dataset.id });
});

enableSwipe($('#buyList'), {
  onEdit: (id) => openPad('buy', { id }),
  onRemove: (id) => removePurchase(id),
});

/* ---------- categories ---------- */

const catDialog = $('#catDialog');
const catForm = $('#catForm');
let editingCat = null;

// `suggest` fills in a limit to start from when the category has none yet.
function openCategory(id = null, suggest = null) {
  editingCat = id;
  const c = id ? catOf(id) : null;
  catForm.reset();
  $('#catError').textContent = '';
  $('#catTitle').textContent = c ? c.name : 'New category';
  catForm.elements.name.value = c ? c.name : '';
  catForm.elements.limit.value = c?.limit ?? suggest ?? '';
  $('#catDelete').hidden = !c || state.categories.length <= 1;
  const buys = c ? monthSummary(state, view).purchases.filter((p) => (catOf(p.cat) ? p.cat : 'other') === c.id) : [];
  $('#catDetail').textContent = c
    ? `${fmt(buys.reduce((t, p) => t + p.amount, 0))} spent in ${monthName(view)} across ${buys.length} purchase${buys.length === 1 ? '' : 's'}.`
    : 'Group purchases however you like, and set a monthly limit to get a heads-up before you go over.';
  $('#catBuys').innerHTML = buys.map((p) => rowHTML({
    id: p.id,
    cls: 'is-buy',
    name: p.note || c.name,
    meta: `<span>${esc(shortDate(p.date))}</span>`,
    amount: fmt(p.amount),
    label: `Edit purchase: ${p.note || c.name}`,
  })).join('');
  openDialog(catDialog);
}

catForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const name = catForm.elements.name.value.trim().slice(0, 24);
  const limit = parseNumber(catForm.elements.limit.value);
  if (!name) {
    $('#catError').textContent = 'Give the category a name.';
    return;
  }
  if (limit != null && limit < 0) {
    $('#catError').textContent = 'The limit cannot be negative.';
    return;
  }
  if (state.categories.some((c) => c.id !== editingCat && c.name.toLowerCase() === name.toLowerCase())) {
    $('#catError').textContent = 'There is already a category with that name.';
    return;
  }
  if (editingCat) {
    state.categories = state.categories.map((c) => (c.id === editingCat ? { ...c, name, limit: limit > 0 ? limit : null } : c));
  } else {
    state.categories.push({ id: uid(), name, limit: limit > 0 ? limit : null });
  }
  save();
  closeDialog(catDialog);
  gliding = {};
  render();
  toast(editingCat ? 'Category saved' : `Added ${name}`);
});

$('#catDelete').addEventListener('click', () => {
  const c = catOf(editingCat);
  if (!c || state.categories.length <= 1) return;
  closeDialog(catDialog);
  const rest = state.categories.filter((x) => x.id !== c.id);
  const to = rest.find((x) => x.id === 'other') || rest[0];
  withUndo(`Removed ${c.name}. Its purchases moved to ${to.name}`, () => {
    state.categories = rest;
    state.purchases = state.purchases.map((p) => (p.cat === c.id ? { ...p, cat: to.id } : p));
  });
});

$('#catBuys').addEventListener('click', (ev) => {
  const li = ev.target.closest('.item');
  if (!li) return;
  closeDialog(catDialog);
  openPad('buy', { id: li.dataset.id });
});

$('#catList').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-cat]');
  if (btn) openCategory(btn.dataset.cat);
});
$('#addCat').addEventListener('click', () => openCategory());

/* ---------- keypad sheet: log a purchase or change the budget ---------- */

const padDialog = $('#padDialog');
{
  // The sheet's top edge is a ridge.
  const line = curve([[-10, 22], [48, 14], [96, 24], [150, 8], [206, 26], [262, 16], [318, 30], [400, 20]]);
  padDialog.querySelector('.crest-edge').setAttribute('d', line);
  padDialog.querySelector('.crest-land').setAttribute('d', `${line}L400 41L-10 41Z`);
}
const pad = createKeypad($('#keypad'), () => updatePad());
let padMode = { kind: 'buy', id: null };
let padCat = null;

// The date of the last purchase logged, as { date, view, on }: the month that was showing and the
// day it was logged. Logging several purchases from another day then starts on that day. It only
// lasts for the day it was logged on, so tomorrow's first purchase starts on tomorrow.
let lastBuy = null;
try { lastBuy = JSON.parse(localStorage.getItem(BUY_DATE_KEY) || 'null'); } catch { /* private mode */ }

function rememberBuyDate(date) {
  lastBuy = { date, view, on: todayISO() };
  try { localStorage.setItem(BUY_DATE_KEY, JSON.stringify(lastBuy)); } catch { /* private mode */ }
}

function defaultBuyDate() {
  const last = isObj(lastBuy) && lastBuy.on === todayISO() && /^\d{4}-\d{2}-\d{2}$/.test(lastBuy.date) ? lastBuy : null;
  // Moving to another month since then starts over, unless that is the month the date is in.
  if (last && (last.view === view || periodOf(state, last.date) === view)) return last.date;
  if (view === nowMonth()) return todayISO();
  return periodRange(state, view).start;
}

function renderPadCats() {
  $('#padCats').innerHTML = state.categories.map((c) => `<button type="button" role="radio" data-cat="${esc(c.id)}" aria-checked="${c.id === padCat}">${esc(c.name)}</button>`).join('');
}

// Decimals the currency has: 2 for dollars, none for yen.
function moneyPlaces() {
  try {
    const f = new Intl.NumberFormat(undefined, { style: 'currency', currency: state.settings.currency });
    return Math.min(2, f.resolvedOptions().maximumFractionDigits);
  } catch {
    return 2;
  }
}

// A new purchase on another day stands out, with a way back to today.
function syncBuyDate() {
  const other = padMode.kind === 'buy' && !padMode.id && $('#padDate').value !== todayISO();
  $('#padDate').classList.toggle('is-other-day', other);
  $('#padToday').hidden = !other;
}

/* A card's statement: two amounts on one keypad, with what rolls over worked out as they change. */

// The statement being entered. `field` is the amount the keypad types into. `mode` is how the
// payment was chosen: 'full' and 'usual' follow the statement as it is typed, 'typed' stays as
// entered. `carried` is what rolled over from the statement before it.
let stmt = null;

const cardById = (id) => state.expenses.find((e) => e.id === id && e.type === 'credit');

function openStatementPad(id) {
  const e = cardById(id);
  const month = billMonth(state, e, view);
  const had = statementFor(e, month);
  const before = statementIn(e, addMonths(month, -1));
  stmt = {
    id, month, balance: had?.balance || 0, paying: had?.paying || 0, mode: 'usual', field: 'balance', apr: e.apr, carried: before?.rolled || 0,
  };
  // Whoever paid the last statement in full most likely does so again.
  if (had) stmt.mode = had.paying === had.balance ? 'full' : 'typed';
  else if (before && !before.rolled) stmt.mode = 'full';
  $('#padTitle').textContent = e.name;
  const due = dueDate(state, e, view);
  $('#padHint').textContent = due ? `Statement due ${shortDate(due)}` : `${monthName(view)} statement`;
  $('#stmtApr').value = '';
  $('#stmtAprRow').hidden = e.apr != null;
  $('#payUsual').textContent = `Usual ${realFmt(e.payment)}`;
  $('#padDelete').hidden = !had;
  pickStatementField('balance');
}

function pickStatementField(field) {
  stmt.field = field;
  // The first digit typed starts a new amount instead of adding to the one shown.
  pad.set(stmt[field], { replace: true, places: moneyPlaces() });
}

function payStatement(mode) {
  stmt.mode = mode;
  followStatement();
  if (stmt.field === 'paying') pickStatementField('paying');
  else updatePad();
}

function followStatement() {
  if (stmt.mode === 'full') stmt.paying = stmt.balance;
  if (stmt.mode === 'usual') stmt.paying = Math.min(stmt.balance, cardById(stmt.id).payment);
}

function updateStatementPad() {
  const typed = pad.value();
  if (stmt.field === 'balance') {
    stmt.balance = typed;
    followStatement();
  } else if (typed !== stmt.paying) {
    stmt.paying = typed;
    stmt.mode = 'typed';
  }
  for (const [key, el] of [['balance', '#stmtBalance'], ['paying', '#stmtPaying']]) {
    const text = realFmt(stmt[key]);
    $(el).textContent = text;
    // Large amounts get smaller type, so every digit shows.
    $(el).dataset.size = text.length > 11 ? 's' : text.length > 9 ? 'm' : 'l';
    $(el).closest('button').setAttribute('aria-pressed', String(stmt.field === key));
    $(el).closest('button').classList.toggle('is-empty', !stmt[key]);
  }
  const usual = cardById(stmt.id).payment;
  $('#payUsual').hidden = stmt.balance > 0 && usual >= stmt.balance;
  $('#payFull').setAttribute('aria-pressed', String(stmt.balance > 0 && stmt.paying === stmt.balance));
  $('#payUsual').setAttribute('aria-pressed', String(stmt.balance > 0 && stmt.paying === usual));
  showStatementResult();
}

// Whether interest rolls over, in words.
function showStatementResult() {
  const { balance, paying, apr, carried } = stmt;
  const { rolled, interest } = rolledOver(balance, paying, apr);
  const box = $('#stmtResult');
  let head;
  let body;
  if (!(balance > 0)) {
    head = 'Will interest roll over?';
    body = `${carried ? `${realFmt(carried)} rolled over last time. ` : ''}Type the balance on your statement, then how much you are paying.`;
  } else if (!rolled) {
    head = 'Nothing rolls over';
    body = carried
      ? 'You are paying it all. The next statement can still show a little interest from last time.'
      : 'You are paying the whole statement, so there is no interest on it.';
  } else {
    head = `${realFmt(rolled)} rolls over`;
    if (interest == null) body = "Add the card's APR below to see the interest.";
    else if (interest === 0) body = `No interest at ${apr}% APR.`;
    else body = `About ${realFmt(interest)} in interest next month at ${apr}% APR. New purchases usually start to collect interest too.`;
    if (!paying) body += ' Skipping a payment usually adds a late fee.';
  }
  box.className = `stmt-result ${!(balance > 0) ? '' : rolled && interest !== 0 ? 'is-rolling' : 'is-clear'}`;
  box.querySelector('strong').textContent = head;
  box.querySelector('span').textContent = body;
}

// Save a card's statement, or remove it when `next` is null. When the card is already marked paid
// this month, its balance is worked out again from the new amount.
function setStatement(e, month, next) {
  const rec = state.paid[month]?.[e.id];
  const redo = view === nowMonth() && isObj(rec) && typeof rec.delta === 'number' && e.balance != null;
  if (redo) e.balance = Math.max(0, round2(Number(e.balance) - rec.delta));
  const all = { ...e.statements };
  if (next) all[month] = next;
  else delete all[month];
  if (Object.keys(all).length) e.statements = all;
  else delete e.statements;
  if (redo) {
    const balance = balanceAfterPaid(e, month);
    rec.delta = round2(balance - Number(e.balance));
    e.balance = balance;
  }
}

const statementSaved = ({ rolled }) => `Statement saved. ${rolled ? `${fmt(rolled)} rolls over` : 'Nothing rolls over'}`;

function saveStatement() {
  const { id, month, balance, paying, apr } = stmt;
  if (!(balance > 0)) {
    pickStatementField('balance');
    $('#padError').textContent = 'Enter the balance on the statement.';
    return;
  }
  if (apr != null && !(apr >= 0 && apr <= 100)) {
    $('#padError').textContent = 'APR should be between 0 and 100.';
    return;
  }
  closeDialog(padDialog);
  withUndo(statementSaved(rolledOver(balance, paying, apr)), () => {
    const e = cardById(id);
    e.apr = apr;
    setStatement(e, month, { balance, paying });
  });
}

// From a tip: pay the rest of the statement too.
function payWholeStatement(id) {
  const e = cardById(id);
  const month = e && billMonth(state, e, view);
  const s = e && statementFor(e, month);
  if (!s) return;
  withUndo(`Paying the full ${fmt(s.balance)} on ${e.name}`, () => setStatement(e, month, { ...s, paying: s.balance }));
}

for (const btn of document.querySelectorAll('[data-stmt]')) btn.addEventListener('click', () => pickStatementField(btn.dataset.stmt));
$('#payFull').addEventListener('click', () => payStatement('full'));
$('#payUsual').addEventListener('click', () => payStatement('usual'));
$('#stmtApr').addEventListener('input', (ev) => {
  stmt.apr = parseNumber(ev.target.value);
  $('#padError').textContent = '';
  showStatementResult();
});

// What a purchase leaves for each day until payday, while it is typed. '' when it is in another
// month or there is no budget.
function leavesText(amount) {
  const now = nowMonth();
  const date = $('#padDate').value;
  const s = monthSummary(state, now);
  if (!(s.budget.amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || periodOf(state, date) !== now) return '';
  // Editing one that is already counted gives its old amount back first.
  const old = state.purchases.find((p) => p.id === padMode.id);
  const left = round2(s.remaining + (old && periodOf(state, old.date) === now ? Number(old.amount) || 0 : 0) - amount);
  if (left < 0) return amount ? `${fmt(-left)} more than you have left` : `Already ${fmt(-left)} over budget`;
  const a = dailyAllowance(left, now, new Date(), state);
  if (!amount) return a.days === 1 ? `${dayAmount(left)} left to spend today` : `${dayAmount(a.perDay)} a day is yours to spend`;
  return a.days === 1 ? `Leaves ${dayAmount(left)} for today`
    : `Leaves ${dayAmount(a.perDay)} a day until ${startsOnPayday(state) ? 'payday' : monthName(addMonths(now, 1))}`;
}

function updatePad() {
  $('#padError').textContent = '';
  if (padMode.kind === 'statement') {
    $('#padSave').textContent = 'Save statement';
    updateStatementPad();
    return;
  }
  const buf = pad.text();
  const amount = $('#padAmount');
  setBig(amount, padMode.kind === 'hours' ? `${buf || '0'} h` : realFmt(pad.value()));
  amount.classList.toggle('is-empty', !buf);
  if (padMode.kind === 'hours') {
    const rate = Number(state.work?.rate) || 0;
    $('#padHint').textContent = buf ? `${fmt(round2(pad.value() * rate))} before taxes` : `At ${fmt(rate)} an hour`;
    $('#padSave').textContent = state.hours[$('#padDate').value] ? 'Save' : 'Log hours';
  } else if (padMode.kind === 'adjust') {
    const sub = document.querySelector('input[name="padSign"]:checked').value === 'sub';
    $('#padTitle').textContent = sub ? `Subtract from ${monthName(view)}` : `Add to ${monthName(view)}`;
    $('#padSave').textContent = sub ? `Subtract from ${monthName(view)}` : `Add to ${monthName(view)}`;
  } else if (padMode.kind === 'paycheck') {
    $('#padSave').textContent = 'Save paycheck';
  } else {
    $('#padHint').textContent = leavesText(pad.value());
    $('#padSave').textContent = 'Save';
    if (!padMode.id) paintTiles();
  }
}

/* A new purchase: the categories stand under the keys, and a tap on one logs it. Every tap is
   saved right away. The sheet stays a moment for the next purchase, and once it is gone, the page
   takes them all in at once, with one Undo. */

const PAD_STAY = 1700;
let justLogged = []; // the purchases since the sheet opened
let padGoes = 0; // the timer that closes it
let loggedAt = 0;
const padStays = () => clearTimeout(padGoes);
const padLeaves = () => {
  padStays();
  padGoes = setTimeout(() => closeDialog(padDialog), PAD_STAY);
};
const isNewBuy = () => padMode.kind === 'buy' && !padMode.id;
const tileOf = (cat) => [...$('#padTiles').children].find((b) => b.dataset.cat === cat);

function loggedText(p) {
  const month = periodOf(state, p.date);
  const elsewhere = month !== view ? ` in ${monthLabel(month)}` : p.date !== todayISO() ? ` on ${shortDate(p.date)}` : '';
  return `Logged ${fmt(p.amount)} for ${catName(p.cat)}${elsewhere}`;
}

// What each category has left, counting the amount that is being typed.
function paintTiles() {
  const box = $('#padTiles');
  const amount = pad.value();
  const date = $('#padDate').value;
  const cats = categorySummary(state, /^\d{4}-\d{2}-\d{2}$/.test(date) ? periodOf(state, date) : view);
  if ([...box.children].map((b) => b.dataset.cat + b.firstElementChild.textContent).join() !== cats.map((c) => c.id + c.name).join()) {
    box.innerHTML = cats.map((c) => `<button class="tile" type="button" data-cat="${esc(c.id)}"><b>${esc(c.name)}</b><small></small><i></i><span class="tile-lit"></span></button>`).join('');
    box.classList.toggle('is-nine', cats.length > 6 && cats.length < 10);
    box.classList.toggle('is-many', cats.length > 9);
  }
  const short = (n) => (n > 0 && n < 10 ? fmt(n) : fmtWhole(Math.floor(n)));
  cats.forEach((c, k) => {
    const tile = box.children[k];
    const sum = round2(c.spent + amount);
    const left = round2(c.limit - sum);
    const over = c.limit > 0 && left < 0;
    const text = c.limit > 0 ? `${short(Math.abs(left))} ${over ? 'over' : 'left'}` : `${short(sum)} so far`;
    const [, small, bar] = tile.children;
    small.textContent = text;
    bar.hidden = !(c.limit > 0);
    tile.classList.toggle('is-over', over);
    tile.style.setProperty('--spent', Math.min(1, c.spent / (c.limit || 1)).toFixed(3));
    tile.style.setProperty('--would', Math.min(1, sum / (c.limit || 1)).toFixed(3));
    tile.setAttribute('aria-label', `Log for ${c.name}, ${text}`);
  });
  box.classList.toggle('has-amount', amount > 0);
  if (amount > 0) {
    padStays();
    sayLogged('');
  }
}

// In place of the hint.
function sayLogged(text) {
  $('#padLogged').hidden = !text;
  $('#padLogged span').textContent = text;
  $('#padHint').hidden = !!text;
}

// The amount goes to its category, in a curve, or comes back from there.
function flyAmount(tile, back = false) {
  if (reducedMotion() || !tile) return;
  const big = $('#padAmount');
  const home = padDialog.getBoundingClientRect();
  const from = big.getBoundingClientRect();
  const to = tile.children[1].getBoundingClientRect();
  const across = document.createElement('div');
  across.className = 'flying';
  across.setAttribute('aria-hidden', 'true');
  const down = big.cloneNode(true);
  down.removeAttribute('id');
  down.removeAttribute('aria-live');
  across.append(down);
  padDialog.append(across);
  const at = (box) => [box.left - home.left, box.top - home.top + padDialog.scrollTop];
  const [[x0, y0], [x1, y1]] = [at(from), at(to)];
  const time = { duration: back ? 340 : 430, direction: back ? 'reverse' : 'normal', fill: 'both' };
  across.animate([{ transform: `translateX(${x0}px)` }, { transform: `translateX(${x1}px)` }], { ...time, easing: 'cubic-bezier(0.3, 0, 0.3, 1)' });
  down.animate([{ transform: `translateY(${y0}px)` }, { transform: `translateY(${y1 - 4}px) scale(0.24)` }], { ...time, easing: 'cubic-bezier(0.55, 0.05, 0.6, 1)' });
  down.animate([{ opacity: 1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], time).onfinish = () => across.remove();
  if (back) {
    big.animate([{ opacity: 0 }, { opacity: 0, offset: 0.85 }, { opacity: 1 }], time.duration);
  } else {
    big.animate([{ opacity: 0 }, { opacity: 0, offset: 0.35 }, { opacity: 1 }], { duration: 520, easing: 'ease-out' });
    tile.lastElementChild.animate([{ opacity: 0 }, { opacity: 0.55, offset: 0.25 }, { opacity: 0 }], { duration: 900, delay: 330, easing: 'ease-out' });
  }
}

function logPurchase(cat) {
  const amount = pad.value();
  const date = $('#padDate').value;
  if (!(amount > 0)) {
    // The second tap of a double tap.
    if (performance.now() - loggedAt < 600) {
      padLeaves();
      return;
    }
    sayLogged('');
    $('#padError').textContent = 'Type the amount first.';
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    $('#padError').textContent = 'Pick the date of the purchase.';
    return;
  }
  const p = { id: uid(), amount, cat, note: $('#padNote').value.trim().slice(0, 40), date, at: Date.now() };
  flyAmount(tileOf(cat));
  justLogged.push({ ...p, lastCat: state.settings.lastCat });
  rememberBuyDate(date);
  state.settings.lastCat = cat;
  state.purchases.push(p);
  save();
  loggedAt = performance.now();
  $('#padNote').value = '';
  pad.set(0, { replace: true, places: moneyPlaces() });
  sayLogged(loggedText(p));
  padLeaves();
}

// Undo in the sheet gives the last amount back, ready for the right category.
$('#padUndo').addEventListener('click', () => {
  const p = justLogged.pop();
  if (!p) return;
  padStays();
  state.purchases = state.purchases.filter((x) => x.id !== p.id);
  state.settings.lastCat = p.lastCat;
  save();
  $('#padNote').value = p.note;
  $('#padDate').value = p.date;
  syncBuyDate();
  pad.set(p.amount, { replace: true, places: moneyPlaces() });
  flyAmount(tileOf(p.cat), true);
});

padDialog.addEventListener('close', () => {
  padStays();
  for (const el of padDialog.querySelectorAll('.flying')) el.remove();
  const ids = new Set(justLogged.map((p) => p.id));
  const first = justLogged[0];
  justLogged = [];
  const buys = state.purchases.filter((p) => ids.has(p.id));
  if (!buys.length) return;
  const { lastCat } = state.settings;
  state.purchases = state.purchases.filter((p) => !ids.has(p.id));
  state.settings.lastCat = first.lastCat;
  const text = buys.length === 1 ? loggedText(buys[0]) : `Logged ${buys.length} purchases, ${fmt(round2(buys.reduce((s, p) => s + p.amount, 0)))}`;
  withUndo(text, () => {
    state.purchases.push(...buys);
    state.settings.lastCat = lastCat;
  });
});

$('#padTiles').addEventListener('click', (ev) => {
  const tile = ev.target.closest('.tile');
  if (tile) logPurchase(tile.dataset.cat);
});
// Whoever goes on in the sheet is not done yet.
padDialog.addEventListener('pointerdown', padStays);
padDialog.addEventListener('focusin', (ev) => { if (ev.target.matches('input')) padStays(); });

// Enter goes on to the categories, on the one used last. Another Enter logs it there.
function toTiles() {
  if (!(pad.value() > 0)) {
    sayLogged('');
    $('#padError').textContent = 'Type the amount first.';
  }
  const tile = tileOf(state.settings.lastCat) || $('#padTiles').firstElementChild;
  // A phone has a finger for that, and only puts its keyboard away.
  if (matchMedia('(pointer: coarse)').matches) document.activeElement?.blur();
  else if (pad.value() > 0) tile.focus();
}

function openPad(kind, opts = {}) {
  padMode = { kind, id: opts.id || null, date: opts.date || null };
  $('#padError').textContent = '';
  const isBuy = kind === 'buy';
  const isPay = kind === 'paycheck';
  const isHours = kind === 'hours';
  const isStatement = kind === 'statement';
  $('#padAmount').hidden = isStatement;
  $('#padStmt').hidden = !isStatement;
  $('#padNote').hidden = isPay || isHours || isStatement;
  $('#padSign').hidden = isBuy || isPay || isHours || isStatement;
  // A new purchase is logged with a tap on its category. Any other sheet has a button to save it.
  const isNew = isNewBuy();
  padDialog.classList.toggle('is-new', isNew);
  $('#padCats').hidden = !isBuy || isNew;
  $('#padSave').hidden = isNew;
  $('#padTiles').hidden = !isNew;
  sayLogged('');
  $('#padDate').hidden = !isBuy && !isHours;
  $('#padHint').hidden = !isBuy && !isHours && !isStatement;
  $('#padToBill').hidden = !isBuy || !!opts.id;
  $('#padDelete').hidden = !opts.id && !(isPay && state.paychecks[opts.date] != null);
  if (isStatement) {
    openStatementPad(opts.id);
  } else if (isHours) {
    $('#padDate').value = opts.date || todayISO();
    syncHoursPad();
  } else if (isPay) {
    $('#padTitle').textContent = `Paycheck, ${shortDate(opts.date)}`;
    const had = state.paychecks[opts.date];
    const est = (monthSummary(state, periodOf(state, opts.date)).budget.pay?.checks || []).find((c) => c.date === opts.date);
    // The first digit typed starts a new amount instead of adding to the one shown.
    pad.set(had != null ? Number(had) : est && est.estimate ? est.amount : 0, { replace: true, places: moneyPlaces() });
  } else if (isBuy) {
    const p = opts.id ? state.purchases.find((x) => x.id === opts.id) : null;
    $('#padTitle').textContent = p ? 'Edit purchase' : 'Log a purchase';
    const wanted = p ? p.cat : state.settings.lastCat;
    padCat = catOf(wanted) ? wanted : state.categories[0].id;
    renderPadCats();
    $('#padNote').value = p ? p.note || '' : '';
    $('#padDate').value = p ? p.date : defaultBuyDate();
    pad.set(p ? p.amount : 0, { replace: true, places: moneyPlaces() });
  } else {
    document.querySelector(`input[name="padSign"][value="${opts.sign === 'sub' ? 'sub' : 'add'}"]`).checked = true;
    $('#padNote').value = '';
    pad.set(0, { places: moneyPlaces() });
  }
  updatePad();
  syncBuyDate();
  openDialog(padDialog);
  // With more categories than fit, the one used last is in sight.
  if (isNew) tileOf(state.settings.lastCat)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
}

$('#padCats').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-cat]');
  if (!btn) return;
  padCat = btn.dataset.cat;
  // Marked in place, so the button keeps the focus and typing goes on.
  for (const b of $('#padCats').children) b.setAttribute('aria-checked', String(b === btn));
  updatePad();
});

$('#padSign').addEventListener('change', updatePad);

// Logging hours: a day that already has hours opens with them, to change or remove.
function syncHoursPad() {
  const date = $('#padDate').value;
  const had = /^\d{4}-\d{2}-\d{2}$/.test(date) ? state.hours[date] : null;
  $('#padTitle').textContent = had ? `Hours, ${longDate(date)}` : 'Log hours';
  $('#padDelete').hidden = !had;
  $('#padError').textContent = '';
  // Typing replaces the hours already logged, so 8 on a day with 8 h stays 8, not 88.
  pad.set(had || 0, { replace: true });
}

$('#padDate').addEventListener('change', () => {
  if (padMode.kind === 'hours') {
    syncHoursPad();
  } else {
    syncBuyDate();
    updatePad();
  }
});
$('#padToday').addEventListener('click', () => {
  $('#padDate').value = todayISO();
  syncBuyDate();
  updatePad();
});

// Typing on a keyboard works too, except while writing the note or picking a date.
padDialog.addEventListener('keydown', (ev) => {
  if (ev.target.matches('input, textarea, select')) {
    if (ev.key === 'Enter' && ['padNote', 'stmtApr'].includes(ev.target.id)) {
      ev.preventDefault();
      if (isNewBuy()) toTiles();
      else $('#padSave').click();
    }
    return;
  }
  // On a category or one of the links, Enter presses it.
  if (ev.key === 'Enter' && ev.target.closest('.pad-links, .tile, .pad-logged')) return;
  if (/^\d$/.test(ev.key)) pad.press(ev.key);
  else if (ev.key === '.' || ev.key === ',') pad.press('.');
  else if (ev.key === 'Backspace') pad.press('back');
  else if (ev.key === 'Enter' && isNewBuy()) toTiles();
  else if (ev.key === 'Enter') $('#padSave').click();
  else return;
  ev.preventDefault();
});

$('#padSave').addEventListener('click', () => {
  if (padMode.kind === 'statement') {
    saveStatement();
    return;
  }
  if (padMode.kind === 'hours') {
    const h = pad.value();
    const date = $('#padDate').value;
    if (!(h > 0) || h > 24) {
      $('#padError').textContent = 'Enter the hours you worked that day, up to 24.';
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      $('#padError').textContent = 'Pick the day you worked.';
      return;
    }
    if (date > todayISO()) {
      $('#padError').textContent = 'That day has not happened yet.';
      return;
    }
    closeDialog(padDialog);
    withUndo(`Logged ${hoursText(h)} for ${shortDate(date)}`, () => { state.hours[date] = h; });
    return;
  }
  const amount = pad.value();
  if (!(amount > 0)) {
    $('#padError').textContent = 'Enter an amount.';
    return;
  }
  const note = $('#padNote').value.trim().slice(0, 40);
  if (padMode.kind === 'paycheck') {
    closeDialog(padDialog);
    savePaycheck(padMode.date, amount);
    return;
  }
  if (padMode.kind === 'adjust') {
    const signed = document.querySelector('input[name="padSign"]:checked').value === 'sub' ? -amount : amount;
    closeDialog(padDialog);
    withUndo(`${signed > 0 ? 'Added' : 'Subtracted'} ${fmt(amount)} ${signed > 0 ? 'to' : 'from'} ${monthName(view)}`, () => {
      (state.adjustments[view] ||= []).push({ id: uid(), amount: signed, note });
    });
    return;
  }
  const date = $('#padDate').value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    $('#padError').textContent = 'Pick the date of the purchase.';
    return;
  }
  const editing = padMode.id;
  closeDialog(padDialog);
  withUndo('Purchase saved', () => {
    state.settings.lastCat = padCat;
    state.purchases = state.purchases.map((p) => (p.id === editing ? { ...p, amount, cat: padCat, note, date } : p));
  });
});

$('#padDelete').addEventListener('click', () => {
  closeDialog(padDialog);
  if (padMode.kind === 'statement') {
    const { id, month } = stmt;
    withUndo('Statement removed', () => setStatement(cardById(id), month, null));
    return;
  }
  if (padMode.kind === 'hours') {
    const date = $('#padDate').value;
    withUndo(`Hours for ${shortDate(date)} removed`, () => { delete state.hours[date]; });
    return;
  }
  if (padMode.kind === 'paycheck') {
    const date = padMode.date;
    withUndo(`Paycheck for ${shortDate(date)} removed`, () => { delete state.paychecks[date]; });
    return;
  }
  removePurchase(padMode.id);
});

// Save what a paycheck was. It sets the budget for the budget month it lands in.
function savePaycheck(date, amount) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !(amount >= 0)) return;
  const m = periodOf(state, date);
  withUndo(() => `Paycheck saved. ${monthName(m)} budget is ${fmt(monthSummary(state, m).budget.amount)}`, () => { state.paychecks[date] = round2(amount); });
}

$('#padToBill').addEventListener('click', () => {
  closeDialog(padDialog);
  openExpense();
});

$('#logBtn').addEventListener('click', () => openPad('buy'));

/* ---------- bill form ---------- */

const expenseDialog = $('#expenseDialog');
const expenseForm = $('#expenseForm');
let typeTouched = false;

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
  $('#balanceLabel').textContent = { savings: 'Balance', roth: 'Account value' }[type] || 'Current balance';
  $('#rateLabel').textContent = type === 'savings' ? 'APY %' : 'APR %';
  $('#balanceHint').textContent = {
    savings: 'Marking the transfer done adds it, plus a month of interest, to the balance.',
    roth: 'Optional, for your net worth. Marking the contribution done adds it to the value.',
  }[type] || 'Marking it paid takes the payment, minus a month of interest, off the balance.';
  expenseForm.elements.payment.placeholder = { credit: 'Minimum', savings: '0 if none' }[type] || '0.00';
  expenseForm.elements.apr.placeholder = type === 'savings' ? '3.6' : '24.99';
  const earns = type === 'credit' && parseNumber(expenseForm.elements.cashback.value) > 0;
  expenseForm.querySelectorAll('[data-cashback]').forEach((el) => { el.hidden = !earns; });
  syncIncludeFields();
  renderStatement();
}

// Balance and APR as last filled in, so the form can follow a statement saved while it is open.
let filled = {};
const fieldText = (v) => String(v ?? '');

// The card's statement at the top of its form: this month's, and what earlier ones left.
function renderStatement() {
  const e = editingId ? cardById(editingId) : null;
  const f = expenseForm.elements;
  $('#stmtBox').hidden = !e || f.type.value !== 'credit';
  if (!e) return;
  for (const key of ['balance', 'apr']) {
    if (f[key].value === filled[key]) f[key].value = fieldText(e[key]);
    filled[key] = fieldText(e[key]);
  }
  const month = billMonth(state, e, view);
  const st = statementIn(e, month);
  const due = dueDate(state, e, view);
  const paid = isPaidIn(state, e, view);
  $('#stmtTitle').textContent = due ? `Statement due ${shortDate(due)}` : `${monthName(view)} statement`;
  $('#stmtValue').textContent = st ? fmt(st.balance) : 'Add';
  $('#stmtValue').classList.toggle('is-add', !st);
  const sub = $('#stmtSub');
  sub.classList.toggle('flag', !!st && st.rolled > 0 && st.interest !== 0);
  if (!st) sub.textContent = 'See if interest rolls over';
  else if (!st.rolled) sub.textContent = paid ? 'Paid in full, nothing rolls over' : 'Paying in full, nothing rolls over';
  else {
    const cost = st.interest == null ? '' : st.interest ? `, about ${fmt(st.interest)} in interest` : ', no interest';
    sub.textContent = `${paid ? 'Paid' : 'Paying'} ${fmt(st.paying)}. ${fmt(st.rolled)} rolls over${cost}`;
  }
  const past = Object.keys(e.statements || {}).filter((m) => m < month).sort().reverse().slice(0, 6);
  $('#stmtPast').innerHTML = past.map((m) => {
    const s = statementIn(e, m);
    return `<li><span class="adj-note">${esc(monthLabel(m, true))}</span><span class="stmt-was">${esc(fmt(s.balance))}<span>${s.rolled ? `${esc(fmt(s.rolled))} rolled over` : 'Paid in full'}</span></span></li>`;
  }).join('');
}

$('#stmtBtn').addEventListener('click', () => openPad('statement', { id: editingId }));

function syncIncludeFields() {
  const include = expenseForm.elements.includeMonth.checked;
  $('#paymentsLeftLabel').textContent = include
    ? 'Payments left, including this month'
    : `Payments left, starting ${monthLabel(addMonths(view, 1))}`;
}

// Suggestions under the name, and the type filled in for known names.
function renderSuggestions() {
  const list = editingId ? [] : suggestNames(expenseForm.elements.name.value)
    .filter((x) => !state.expenses.some((e) => e.name.toLowerCase() === x.name.toLowerCase()));
  $('#nameSuggest').innerHTML = list.map((x) => `<button type="button" data-name="${esc(x.name)}" data-type="${x.type}">${esc(x.name)} <span>${esc(TYPES[x.type].label)}</span></button>`).join('');
}

function openExpense(id = null) {
  editingId = id;
  typeTouched = false;
  const e = id ? state.expenses.find((x) => x.id === id) : null;
  const f = expenseForm.elements;
  expenseForm.reset();
  $('#formError').textContent = '';
  $('#nameSuggest').innerHTML = '';
  expenseForm.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));

  $('#expenseTitle').textContent = e ? 'Edit bill' : 'Add bill';
  $('#expenseDetail').textContent = e ? detailFor(e) : '';
  $('#removeBtn').hidden = !e;
  f.type.value = e ? e.type : 'credit';
  f.name.value = e ? e.name : '';
  f.payment.value = e ? e.payment : '';
  filled = { balance: fieldText(e?.balance), apr: fieldText(e?.type === 'savings' ? e.apy : e?.apr) };
  f.dueDay.value = e?.dueDay ?? '';
  f.balance.value = e?.balance ?? '';
  f.apr.value = (e?.type === 'savings' ? e.apy : e?.apr) ?? '';
  f.billing.value = e && isYearly(e) ? 'yearly' : 'monthly';
  f.renewMonth.value = String(e?.renewMonth || Number(view.slice(5)));
  f.limit.value = e?.limit ?? '';
  f.cashback.value = e?.cashback ?? '';
  f.cardSpend.value = e?.cardSpend ?? '';
  f.cashbackToBudget.checked = e ? e.cashbackToBudget !== false : true;
  f.paymentsLeft.value = e && e.type === 'bnpl' ? bnplRemaining(e, billMonth(state, e, view)) : '';
  f.recurring.checked = e ? !!e.recurring : true;
  f.includeMonth.checked = !(e && isSkipped(e, billMonth(state, e, view)));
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
  openDialog(expenseDialog);
  if (!e && matchMedia('(pointer: fine)').matches) f.name.focus();
}

function fail(input, msg) {
  $('#formError').textContent = msg;
  input.setAttribute('aria-invalid', 'true');
  input.focus();
}

expenseForm.addEventListener('input', (ev) => {
  if (ev.target.name === 'cashback') syncTypeFields();
  if (ev.target.name === 'name') {
    renderSuggestions();
    if (!editingId && !typeTouched) {
      const guess = guessType(ev.target.value);
      if (guess && guess !== expenseForm.elements.type.value) {
        expenseForm.elements.type.value = guess;
        syncTypeFields();
      }
    }
  }
});

expenseForm.addEventListener('change', (ev) => {
  if (ev.target.name === 'type') typeTouched = true;
  if (ev.target.name === 'type' || ev.target.name === 'billing') syncTypeFields();
  if (ev.target.name === 'includeMonth') syncIncludeFields();
});

$('#nameSuggest').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-name]');
  if (!btn) return;
  const f = expenseForm.elements;
  f.name.value = btn.dataset.name;
  f.type.value = btn.dataset.type;
  typeTouched = true;
  $('#nameSuggest').innerHTML = '';
  syncTypeFields();
  f.payment.focus();
});

expenseForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = expenseForm.elements;
  expenseForm.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));

  const type = f.type.value;
  const name = f.name.value.trim();
  const payment = parseNumber(f.payment.value);
  const dueRaw = parseInt(f.dueDay.value, 10);

  if (!name) return fail(f.name, 'Give this bill a name.');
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
  // A new bill starts with its first payment in this budget month, which for a bill due
  // before payday is next calendar month's.
  if (!existing) e.start = billMonth(state, e, view);
  const bm = billMonth(state, e, view);
  // A due day moved across payday changes which calendar month this budget month's payment is in.
  // Everything saved by month moves with it, so the bill stays in the same budget months.
  const moved = existing ? monthDiff(billMonth(state, existing, view), bm) : 0;
  if (moved) {
    e.start = addMonths(e.start, moved);
    if (e.end) e.end = addMonths(e.end, moved);
    if (e.skip) e.skip = e.skip.map((k) => addMonths(k, moved));
    if (e.statements) e.statements = Object.fromEntries(Object.entries(e.statements).map(([k, s]) => [addMonths(k, moved), s]));
  }

  if (HAS_BALANCE.includes(type) || type === 'savings' || type === 'roth') {
    const balance = parseNumber(f.balance.value);
    const rate = type === 'roth' ? null : parseNumber(f.apr.value);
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
    delete e.statements;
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
    if (include) skip.delete(bm);
    else skip.add(bm);
    e.skip = [...skip].sort();
    // Store the count relative to the plan's start month so earlier months keep their history.
    e.paymentsLeft = left + paymentsBefore(e, bm);
    e.recurring = true;
    if (!include && state.paid[bm]) delete state.paid[bm][e.id];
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
    if (moved) {
      const marks = Object.entries(state.paid).filter(([, map]) => map[e.id]).map(([k, map]) => [k, map[e.id]]);
      for (const [k] of marks) delete state.paid[k][e.id];
      for (const [k, mark] of marks) (state.paid[addMonths(k, moved)] ||= {})[e.id] = mark;
    }
    state.expenses = state.expenses.map((x) => (x.id === e.id ? e : x));
  } else {
    state.expenses.push(e);
  }
  save();
  closeDialog(expenseDialog);
  gliding = {};
  render();
  toast(existing ? 'Saved' : `Added ${e.name}`);
});

$('#removeBtn').addEventListener('click', () => {
  const id = editingId;
  closeDialog(expenseDialog);
  removeExpense(id);
});

/* ---------- daily allowance and month-end leftover ---------- */

const leftoverDialog = $('#leftoverDialog');
let leftoverMonth = null;
let leftoverReturn = null;

const goalById = (id) => state.goals.find((g) => g.id === id);
const goalNameOf = (r) => goalById(r.goal)?.name || r.name || 'a goal';

// Where a month's leftover went, for the chart readout on its last day.
function movedLabel(m, r) {
  if (!r) return '';
  return r.to === 'goal' ? `To ${goalNameOf(r)}` : `Carried to ${monthName(addMonths(m, 1))}`;
}

// A day's amount, in whole units once it reaches 10.
const dayAmount = (n) => (n >= 10 ? fmtWhole(Math.floor(n)) : fmt(n));

// What happened to an ended month's leftover, or null when there is nothing to say.
// One line, with the amount only where the big number above it does not say it already.
function leftoverStatus(m, s) {
  if (!s.budget.from) return null;
  const L = s.leftover;
  const r = s.rollover;
  if (r && r.to === 'goal') return `Added ${fmt(r.amount)} to ${goalNameOf(r)}`;
  if (Math.abs(L) < 0.01) return null;
  const next = monthName(addMonths(m, 1));
  if (!r) return L > 0 ? 'Carry it over or save it' : 'Choose what happens';
  if (r.to === 'next') return `Carried ${L > 0 ? '' : '−'}${fmt(Math.abs(L))} to ${next}${r.auto ? ' automatically' : ''}`;
  return `Stays in ${monthName(m)}`;
}

// Under the big number: how much is safe to spend each day, or for an ended month, where its leftover went.
// Gives both as HTML, '' for the one that does not show.
function dayLines(m, s) {
  const a = dailyAllowance(s.remaining, m, new Date(), state);
  if (a) {
    if (!(s.budget.amount > 0 && s.remaining > 0)) return ['', ''];
    return [a.days === 1
      ? `<strong>${esc(dayAmount(s.remaining))}</strong> left to spend today`
      : `<strong>${esc(dayAmount(a.perDay))}</strong> a day for ${a.days} days`, ''];
  }
  const text = leftoverStatus(m, s);
  return ['', text ? `<span>${esc(text)}</span>${ICONS.chev}` : ''];
}

function setDayLines(lines) {
  ['#perDay', '#leftoverLine'].forEach((id, k) => {
    $(id).hidden = !lines[k];
    $(id).innerHTML = lines[k];
  });
}

// On Home in the current month: last month ended and nobody has said what to do with what is left.
function renderLeftoverCard() {
  const card = $('#leftoverCard');
  const now = nowMonth();
  const prev = addMonths(now, -1);
  const ps = view === now ? monthSummary(state, prev) : null;
  // With a pay schedule, a month before Funds was in use still has an estimated budget.
  // Only a month with a bill, a purchase or an entered paycheck has a leftover to ask about.
  const used = !!ps && (ps.items.length > 0 || ps.purchases.length > 0 || !ps.budget.pay || ps.budget.pay.checks.some((c) => c.entered));
  const show = used && !ps.rollover && !!ps.budget.from && Math.abs(ps.leftover) >= 0.01;
  card.hidden = !show;
  if (!show) return;
  const L = ps.leftover;
  const pm = monthName(prev);
  const nm = monthName(now);
  $('#leftoverCardTitle').textContent = L > 0 ? `${pm} ended with ${fmt(L)} left` : `${pm} went ${fmt(-L)} over budget`;
  $('#leftoverCardSub').textContent = L > 0
    ? `Carry it into ${nm} or put it toward a goal.`
    : `Carry it into ${nm} so this month's budget covers it, or leave it in ${pm}.`;
  $('#leftoverCarry').textContent = `Carry to ${nm}`;
}

function choiceHTML({ key, title, sub, on = false, isNew = false }) {
  return `
    <li>
      <button class="choice${isNew ? ' new' : ''}" type="button" data-choice="${esc(key)}"${isNew ? '' : ` aria-pressed="${on}"`}>
        <span class="choice-mark">${isNew ? ICONS.plus : ICONS.check}</span>
        <span class="row-text"><span class="row-title">${esc(title)}</span><span class="row-sub">${esc(sub)}</span></span>
      </button>
    </li>`;
}

function renderLeftover() {
  const m = leftoverMonth;
  const s = monthSummary(state, m);
  const L = s.leftover;
  const r = s.rollover;
  const name = monthName(m);
  const next = monthName(addMonths(m, 1));
  $('#leftoverTitle').textContent = L < 0 ? `${name} overspending` : `${name} leftover`;
  const amt = $('#leftoverAmount');
  amt.textContent = fmt(Math.abs(L));
  amt.classList.toggle('is-negative', L < 0);
  const minus = [`${fmt(s.total)} in bills`];
  if (s.spent) minus.push(`${fmt(s.spent)} spent`);
  $('#leftoverBreak').textContent = `${fmt(s.budget.amount)} budget minus ${minus.join(' and ')}.`;

  const items = [choiceHTML({
    key: 'next',
    title: `Carry to ${next}`,
    sub: `${L >= 0 ? `Adds ${fmt(L)} to` : `Takes ${fmt(-L)} out of`} ${next}'s budget${r && r.auto ? '. Happens on its own with Carry over on' : ''}`,
    on: !!r && r.to === 'next',
  })];
  if (L > 0) {
    const now = monthKey();
    for (const g of state.goals) {
      const p = goalProgress(g, state, now);
      const sent = !!r && r.to === 'goal' && r.goal === g.id;
      items.push(choiceHTML({
        key: `goal:${g.id}`,
        title: `Add to ${g.name}`,
        sub: sent
          ? `Added ${fmt(r.amount)}, now ${fmt(p.current)} of ${fmt(p.target)}`
          : `${fmt(p.current)} of ${fmt(p.target)}${p.acct ? `. Adds to ${p.acct.name}` : ''}`,
        on: sent,
      }));
    }
    if (!state.goals.length) items.push(choiceHTML({ key: 'new-goal', title: 'Start a savings goal', sub: 'Then add this money to it', isNew: true }));
  }
  items.push(choiceHTML({ key: 'keep', title: `Leave it in ${name}`, sub: 'Nothing moves', on: !!r && r.to === 'keep' }));
  $('#leftoverChoices').innerHTML = items.join('');
  $('#leftoverAuto').checked = state.settings.rollover === 'carry';
}

function openLeftover(m) {
  if (monthDiff(m, nowMonth()) <= 0) return;
  leftoverMonth = m;
  renderLeftover();
  if (!leftoverDialog.open) openDialog(leftoverDialog);
}

// Take back a goal transfer made with a month's leftover.
function reverseRollover(r) {
  if (!r || r.to !== 'goal' || !(r.amount > 0)) return;
  const acct = r.acct ? state.expenses.find((e) => e.id === r.acct && !isGone(state, e)) : null;
  if (acct) {
    acct.balance = round2((Number(acct.balance) || 0) - r.amount);
    return;
  }
  const g = goalById(r.goal);
  if (g && !g.savingsId) g.saved = round2(Math.max(0, (Number(g.saved) || 0) - r.amount));
}

// Add money to a goal, or to the savings account it follows. Returns that account's id, or null.
function putInGoal(g, amount) {
  const acct = g.savingsId ? state.expenses.find((e) => e.id === g.savingsId && e.type === 'savings') : null;
  if (acct) acct.balance = round2((Number(acct.balance) || 0) + amount);
  else g.saved = round2((Number(g.saved) || 0) + amount);
  return acct ? acct.id : null;
}

// Move money from this month's budget to a goal. It leaves the budget as a change that names the goal.
function addToGoal(id, amount) {
  const g = goalById(id);
  if (!g || !(amount > 0)) return;
  withUndo(`Added ${fmt(amount)} to ${g.name}`, () => {
    const acct = putInGoal(g, amount);
    (state.adjustments[view] ||= []).push({ id: uid(), amount: -amount, note: `To ${g.name}`, goal: g.id, acct });
  });
}

function setRollover(m, choice) {
  const s = monthSummary(state, m);
  const L = s.leftover;
  const cur = s.rollover;
  if (cur && cur.to === choice.to && (choice.to !== 'goal' || cur.goal === choice.goal)) return;
  const name = monthName(m);
  const next = monthName(addMonths(m, 1));
  let msg;
  if (choice.to === 'next') {
    msg = L >= 0 ? `Carried ${fmt(L)} to ${next}` : `${next}'s budget is ${fmt(-L)} lower to cover ${name}`;
  } else if (choice.to === 'goal') {
    const g = goalById(choice.goal);
    if (!g || !(L > 0)) return;
    msg = `Added ${fmt(L)} to ${g.name}`;
  } else {
    msg = L >= 0 ? `${fmt(L)} stays in ${name}` : `Overspending stays in ${name}`;
  }
  withUndo(msg, () => {
    reverseRollover(state.rollovers[m]);
    if (choice.to === 'goal') {
      const g = goalById(choice.goal);
      const amount = round2(L);
      state.rollovers[m] = { to: 'goal', goal: g.id, name: g.name, amount, acct: putInGoal(g, amount) };
    } else {
      state.rollovers[m] = { to: choice.to };
    }
  });
}

// Carry over every month on its own. Turning it off keeps the carries that already happened.
function setAutoCarry(on, from = null) {
  const now = nowMonth();
  withUndo(on ? 'Leftover money now carries over each month' : 'Carry over turned off', () => {
    if (on) {
      state.settings.rollover = 'carry';
      state.settings.rolloverFrom = from && monthDiff(from, now) > 0 ? from : now;
      return;
    }
    const first = state.settings.rolloverFrom || Object.keys(state.budgets).sort()[0] || now;
    for (let k = first; monthDiff(k, now) > 0; k = addMonths(k, 1)) {
      const c = rolloverChoice(state, k);
      if (c && c.auto) state.rollovers[k] = { to: 'next' };
    }
    state.settings.rollover = 'ask';
    state.settings.rolloverFrom = null;
  });
}

$('#leftoverChoices').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-choice]');
  if (!btn) return;
  const key = btn.dataset.choice;
  const m = leftoverMonth;
  closeDialog(leftoverDialog);
  if (key === 'new-goal') {
    leftoverReturn = m;
    openGoal();
  } else if (key.startsWith('goal:')) {
    setRollover(m, { to: 'goal', goal: key.slice(5) });
  } else {
    setRollover(m, { to: key });
  }
});

$('#leftoverAuto').addEventListener('change', (ev) => {
  const m = leftoverMonth;
  closeDialog(leftoverDialog);
  setAutoCarry(ev.target.checked, m);
});
$('#rolloverSwitch').addEventListener('change', (ev) => setAutoCarry(ev.target.checked));
$('#leftoverCarry').addEventListener('click', () => setRollover(addMonths(nowMonth(), -1), { to: 'next' }));
$('#leftoverOptions').addEventListener('click', () => openLeftover(addMonths(nowMonth(), -1)));
$('#leftoverLine').addEventListener('click', () => openLeftover(view));

/* ---------- budget sheet ---------- */

const budgetDialog = $('#budgetDialog');
const budgetForm = $('#budgetForm');

function renderBudgetSheet() {
  const s = monthSummary(state, view);
  const name = monthName(view);
  const pay = s.budget.pay;
  $('#budgetTitle').textContent = `${name} budget`;
  $('#budgetTotal').textContent = fmt(s.budget.amount);
  $('#budgetForm').hidden = !!pay;
  $('#checkBox').hidden = !pay;
  if (pay) {
    $('#checkList').innerHTML = pay.checks.length ? pay.checks.map((c) => `
      <li>
        <span class="adj-amt ${c.entered ? 'up' : ''}">${esc(fmt(c.amount))}</span>
        <span class="adj-note">${esc(c.entered ? `Paycheck ${shortDate(c.date)}` : `${shortDate(c.date)}, ${c.date <= todayISO() ? 'not entered' : 'estimate'}`)}</span>
        <button class="carry-btn" type="button" data-check="${esc(c.date)}">${c.entered ? 'Edit' : 'Enter'}</button>
      </li>`).join('') : '<li><span class="adj-note">No payday falls in this month.</span></li>';
  }
  const prev = addMonths(view, -1);
  let breakdown = pay
    ? `${fmt(s.budget.base)} from ${pay.checks.length === 1 ? 'your paycheck' : `${pay.checks.length} paychecks`}`
    : `${fmt(s.budget.base)} monthly budget`;
  if (s.budget.carry) breakdown += ` ${s.budget.carry > 0 ? '+' : '−'} ${fmt(Math.abs(s.budget.carry))} from ${monthName(prev)}`;
  if (s.budget.adjust) breakdown += ` ${s.budget.adjust > 0 ? '+' : '−'} ${fmt(Math.abs(s.budget.adjust))} for ${name}`;
  if (s.budget.rewards) breakdown += ` + ${fmt(s.budget.rewards)} cash back`;
  const span = budgetStartDay(state) > 1 ? `. ${periodSpan(view).replace(/ (\d)/g, '\u00a0$1')}` : '';
  $('#budgetBreak').textContent = (s.budget.adjust || s.budget.rewards || s.budget.carry || pay
    ? breakdown
    : s.budget.from && s.budget.from !== view ? `Monthly budget, set in ${monthLabel(s.budget.from)}` : 'Monthly budget') + span;
  const carryRow = s.budget.carry ? `
    <li>
      <span class="adj-amt ${s.budget.carry >= 0 ? 'up' : 'down'}">${s.budget.carry >= 0 ? '+' : '−'}${fmt(Math.abs(s.budget.carry))}</span>
      <span class="adj-note">${esc(s.budget.carry >= 0 ? `Left over from ${monthName(prev)}` : `Overspent in ${monthName(prev)}`)}</span>
      <button class="carry-btn" type="button" data-carry="${esc(prev)}">Change</button>
    </li>` : '';
  $('#adjList').innerHTML = carryRow + adjustmentsFor(state, view).map((a) => `
    <li>
      <span class="adj-amt ${a.amount >= 0 ? 'up' : 'down'}">${a.amount >= 0 ? '+' : '−'}${fmt(Math.abs(a.amount))}</span>
      <span class="adj-note">${esc(a.note || (a.amount >= 0 ? 'Added' : 'Subtracted'))}</span>
      <button class="icon-btn" type="button" data-adj="${esc(a.id)}" aria-label="Remove this change"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </li>`).join('');
}

function openBudget() {
  budgetForm.reset();
  $('#budgetError').textContent = '';
  budgetForm.elements.budget.value = monthSummary(state, view).budget.base || '';
  renderBudgetSheet();
  openDialog(budgetDialog);
}

$('#adjList').addEventListener('click', (ev) => {
  const carry = ev.target.closest('[data-carry]');
  if (carry) {
    closeDialog(budgetDialog);
    openLeftover(carry.dataset.carry);
    return;
  }
  const btn = ev.target.closest('[data-adj]');
  if (!btn) return;
  withUndo('Change removed', () => {
    const gone = adjustmentsFor(state, view).find((a) => a.id === btn.dataset.adj);
    // Money that went to a goal comes back out of it.
    if (gone && gone.goal) reverseRollover({ to: 'goal', goal: gone.goal, amount: -gone.amount, acct: gone.acct });
    const left = adjustmentsFor(state, view).filter((a) => a.id !== btn.dataset.adj);
    if (left.length) state.adjustments[view] = left;
    else delete state.adjustments[view];
  });
});

function setBudget(value) {
  state.budgets[view] = value;
  save();
  render();
}

budgetForm.elements.budget.addEventListener('input', () => {
  $('#budgetError').textContent = '';
  budgetForm.elements.budget.removeAttribute('aria-invalid');
});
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
  toast('Budget saved. Now add your bills.');
});

$('#editBudget').addEventListener('click', () => openBudget());
$('#checkList').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-check]');
  if (!btn) return;
  closeDialog(budgetDialog);
  openPad('paycheck', { date: btn.dataset.check });
});
$('#checkSchedule').addEventListener('click', () => { closeDialog(budgetDialog); openPay(); });
$('#sheetPlus').addEventListener('click', () => { closeDialog(budgetDialog); openPad('adjust', { sign: 'add' }); });
$('#sheetMinus').addEventListener('click', () => { closeDialog(budgetDialog); openPad('adjust', { sign: 'sub' }); });
$('#paydayEnter').addEventListener('click', () => openPad('paycheck', { date: $('#paydayCard').dataset.date }));
$('#paydaySame').addEventListener('click', () => {
  const card = $('#paydayCard');
  savePaycheck(card.dataset.date, Number(card.dataset.amount));
});
$('#payAskSet').addEventListener('click', () => openPay());
$('#payAskLater').addEventListener('click', () => {
  state.settings.payAsked = true;
  save();
  render();
  toast('You can set it any time in Settings');
});
$('#setupPay').addEventListener('click', () => openPay());
$('#upNextAll').addEventListener('click', () => showTab('expenses', { sub: 'bills' }));
$('#upNext').addEventListener('click', (ev) => {
  const row = ev.target.closest('[data-next]');
  if (row) openExpense(row.dataset.next);
});
$('#spentRow').addEventListener('click', () => showTab('expenses', { sub: 'spending' }));
$('#dueRow').addEventListener('click', () => showTab('expenses', { sub: 'bills' }));
$('#homeRecsMore').addEventListener('click', () => showInsight('#recsSection'));

/* ---------- debt-free plan ---------- */

// The words above a chart change while it is read. They keep their room, so the chart stays in place.
const holdStill = (head, { onScrub, onEnd }) => ({
  onScrub: (i) => { head.style.minHeight ||= `${head.getBoundingClientRect().height}px`; onScrub(i); },
  onEnd: () => { onEnd(); head.style.minHeight = ''; },
});

let planSeries = null;
let lastPlanKey = '';

function planHandlersFor(plan) {
  return holdStill($('#planBig').parentElement, {
    onScrub: (i) => {
      const p = planSeries.points[i];
      // The chart shows the month itself, above the point.
      $('#planBig').textContent = `${fmt(p.value)} ${p.start ? 'owed now' : 'left'}`;
      $('#planReadout').textContent = p.start ? `${fmt(p.value)} owed now` : `${fmt(p.value)} left after ${monthLabel(p.month, true)}`;
    },
    onEnd: () => { $('#planBig').textContent = `Debt-free by ${monthLabel(plan.debtFree)}`; },
  });
}

function renderPlan() {
  const now = monthKey();
  const plan = debtPlan(state, {
    strategy: state.settings.strategy,
    extra: state.settings.planExtra || 0,
    start: now,
    paidNow: state.paid[now] || {},
  });
  const chart = $('#planChart');
  const extraInput = $('#planExtra');
  if (document.activeElement !== extraInput) extraInput.value = state.settings.planExtra || '';
  if (!plan) {
    $('#planBig').textContent = 'No debt to plan';
    $('#planSub').textContent = 'Add a credit card or loan with its balance to see the month you will be debt-free.';
    chart.hidden = true;
    $('#planExtraBox').hidden = true;
    $('#planOrder').innerHTML = '';
    return;
  }
  $('#planExtraBox').hidden = false;
  const strategy = state.settings.strategy === 'snowball' ? 'snowball' : 'avalanche';
  if (!plan.debtFree) {
    $('#planBig').textContent = 'Payments do not cover the interest';
    $('#planSub').textContent = `${fmt(plan.monthly)} a month is not enough to shrink ${fmt(plan.total)} of debt. Raise a payment or add extra below.`;
    chart.hidden = true;
    $('#planSave').textContent = '';
    $('#planOrder').innerHTML = '';
    return;
  }
  $('#planBig').textContent = `Debt-free by ${monthLabel(plan.debtFree)}`;
  $('#planSub').textContent = `${fmt(plan.total)} across ${plan.count} debt${plan.count === 1 ? '' : 's'}, ${duration(plan.months)}, about ${fmt(plan.interest)} in interest, ${strategy}`;
  if (plan.baseline && isFinite(plan.baseline.months)) {
    const months = plan.baseline.months - plan.months;
    const saved = plan.baseline.interest - plan.interest;
    $('#planSave').textContent = months > 0 || saved >= 1
      ? `Saves about ${fmt(saved)} in interest and ${duration(months)} compared with only the regular payments.`
      : '';
  } else {
    $('#planSave').textContent = '';
  }
  chart.hidden = false;
  planSeries = {
    mode: 'line',
    dots: plan.timeline.length <= 14,
    points: plan.timeline.map((p) => ({ ...p, label: p.start ? 'Now' : monthLabel(p.month, true) })),
    marker: null,
    color: cssVar('--gold'),
    zeroLabel: realWhole(0),
    summary: `Total debt from ${fmt(plan.total)} now to zero by ${monthLabel(plan.debtFree)}.`,
  };
  const key = `${plan.debtFree}|${state.settings.planExtra}|${strategy}`;
  renderChart(chart, planSeries, planHandlersFor(plan), { animate: key !== lastPlanKey && tab === 'insights' });
  lastPlanKey = key;
  const order = plan.order.map((o, i) => `
      <li class="${o.id === plan.target.id ? 'is-target' : ''}">
        <span class="po-name">${esc(o.name)}<span class="po-sub">${o.id === plan.target.id ? `Extra goes here first, ${strategy === 'snowball' ? 'smallest balance' : 'highest APR'}` : i === 0 ? 'Paid off first by its regular payments' : 'Regular payments, then the extra rolls over'}</span></span>
        <span class="po-when">${esc(monthLabel(o.month, true))}</span>
      </li>`);
  $('#planOrder').innerHTML = order.join('');
}

$('#planExtra').addEventListener('change', (ev) => {
  const v = parseNumber(ev.target.value);
  state.settings.planExtra = v > 0 ? v : 0;
  save();
  safely('plan', renderPlan);
});

/* ---------- net worth ---------- */

let worthSeries = null;
let lastWorthKey = '';
const MINUS = '−';
const signed = (n) => `${n < 0 ? MINUS : ''}${fmt(Math.abs(n))}`;
const arrow = (diff) => (diff > 0 ? '▲' : '▼');

function worthHead(ws) {
  const cur = ws.current;
  const prev = ws.points[ws.nowIndex - 1];
  const ahead = ws.ahead;
  $('#worthBig').textContent = signed(cur.value);
  let delta = '';
  let tone = '';
  if (prev && Math.abs(cur.value - prev.value) >= 0.01) {
    const diff = round2(cur.value - prev.value);
    delta = `${arrow(diff)} ${fmt(Math.abs(diff))} since ${monthName(prev.month)}`;
    tone = diff > 0 ? 'up' : 'down';
  } else if (ahead && Math.abs(ahead.value - cur.value) >= 0.01) {
    const diff = round2(ahead.value - cur.value);
    delta = `${arrow(diff)} ${fmt(Math.abs(diff))} by ${monthLabel(ahead.month, true)} on your plan`;
    tone = diff > 0 ? 'up' : 'down';
  }
  const d = $('#worthDelta');
  d.textContent = delta;
  d.className = `delta ${tone}`;
  let sub = `${fmt(cur.assets)} saved, ${fmt(cur.debts)} owed.`;
  if (prev && ahead) sub += ` On your plan, ${signed(ahead.value)} by ${monthLabel(ahead.month)}.`;
  $('#worthSub').textContent = sub;
}

function renderWorth() {
  const now = monthKey();
  const ws = netWorthSeries(state, now);
  const cur = ws.current;
  const chart = $('#worthChart');
  if (!cur.tracked) {
    worthSeries = null;
    $('#worthBig').textContent = 'Add your balances';
    $('#worthDelta').textContent = '';
    $('#worthSub').textContent = 'Add the balance of your savings, Roth IRA, cards and loans to see your net worth and where it is headed.';
    chart.hidden = true;
    $('#worthKey').hidden = true;
    $('#worthList').innerHTML = '';
    return;
  }
  worthHead(ws);
  const end = ws.points[ws.points.length - 1];
  worthSeries = {
    mode: 'line',
    dots: ws.points.length <= 14,
    points: ws.points.map((p) => ({ ...p, label: p.kind === 'now' ? 'Now' : monthLabel(p.month, true) })),
    marker: ws.nowIndex,
    splitAt: ws.nowIndex,
    color: end.value < cur.value ? cssVar('--red') : cssVar('--gold'),
    zeroLabel: realWhole(0),
    summary: `Net worth ${signed(cur.value)} now${ws.since ? `, from ${signed(ws.since.value)} in ${monthLabel(ws.since.month)}` : ''}${ws.ahead ? `, and ${signed(ws.ahead.value)} by ${monthLabel(ws.ahead.month)} on your plan` : ''}.`,
  };
  chart.hidden = false;
  $('#worthKey').hidden = false;
  const key = `${ws.points.length}|${cur.value}|${end.value}`;
  renderChart(chart, worthSeries, holdStill($('#worthBig').parentElement, {
    onScrub: (i) => {
      const p = worthSeries.points[i];
      $('#worthBig').textContent = signed(p.value);
      const d = $('#worthDelta');
      d.textContent = p.kind === 'now' ? 'Now' : p.kind === 'past' ? monthLabel(p.month) : `${monthLabel(p.month)}, if you stay on plan`;
      d.className = 'delta';
      $('#worthSub').textContent = `${fmt(p.assets)} saved, ${fmt(p.debts)} owed.`;
      $('#worthReadout').textContent = `${d.textContent}: ${signed(p.value)}`;
    },
    onEnd: () => worthHead(ws),
  }), { animate: key !== lastWorthKey && tab === 'insights' });
  lastWorthKey = key;
  const rows = [
    ['Savings', cur.parts.savings, 1],
    ['Roth IRA', cur.parts.roth, 1],
    ['Credit cards', cur.parts.cards, -1],
    ['Loans', cur.parts.loans, -1],
    ['Pay later', cur.parts.bnpl, -1],
  ].filter(([, v]) => v > 0);
  $('#worthList').innerHTML = rows.map(([name, v, sign]) => `
    <li><span class="row-text"><span class="row-title">${esc(name)}</span></span><span class="row-value">${esc(sign < 0 ? `${MINUS}${fmt(v)}` : fmt(v))}</span></li>`).join('');
}

/* ---------- spending by category ---------- */

const shareText = (p) => (p < 0.01 ? '<1%' : p > 0.99 && p < 1 ? '>99%' : `${Math.round(p * 100)}%`);

// What the ridges and the pie show, and the category picked on them. With none picked, the words
// are about the largest.
let pie = { rows: [], total: 0, when: '' };
let pieCat = null;
// 'days' draws a ridge for each category, with a peak on every day it was spent on. 'pie' is a pie.
const SPEND_AS_KEY = 'funds:spendAs';
let spendAs = 'days';
try { if (localStorage.getItem(SPEND_AS_KEY) === 'pie') spendAs = 'pie'; } catch { /* private mode */ }

function drawRidges() {
  if (!pie.rows.length) return;
  const { range, last } = pie;
  renderRidges($('#ridgeLand'), pie.rows, last);
  $('#ridgePicks').innerHTML = pie.rows.map((r, i) => `
    <li style="--i:${i}"><button class="ridge-pick" type="button" data-slice="${esc(r.id)}"><b>${esc(r.name)}</b><span class="ridge-share">${esc(shareText(r.share))}</span><span class="row-value">${esc(fmt(r.spent))}</span></button></li>`).join('');
  const end = addDays(range.start, last);
  const mid = last >= 6 ? shortDate(addDays(range.start, Math.round(last / 2))) : '';
  $('#ridgeAxis').innerHTML = `<span>${last ? esc(shortDate(range.start)) : ''}</span><span>${esc(mid)}</span><span>${end === todayISO() ? 'today' : esc(shortDate(end))}</span>`;
}

$('#spendAs').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-as]');
  if (!btn) return;
  spendAs = btn.dataset.as;
  try { localStorage.setItem(SPEND_AS_KEY, spendAs); } catch { /* private mode */ }
  keepInPlace(btn, () => showSlice(pieCat));
  placeSky();
});

function renderPieChart() {
  const now = nowMonth();
  // A month that has not started yet has no spending, so the pie shows this month, like the trends.
  const m = monthDiff(view, now) < 0 ? now : view;
  const range = periodRange(state, m);
  pie = { ...spendingShares(state, m), range, when: `in ${monthName(m)}${m === now ? ' so far' : ''}` };
  $('#pieSection').hidden = !pie.rows.length;
  if (!pie.rows.length) return;
  // Up to today, or a later day that already has a purchase.
  const days = pie.rows.flatMap((r) => r.days.map(([d]) => d));
  pie.last = m === now ? Math.max(daysBetween(range.start, todayISO()), ...days) : range.days - 1;
  drawRidges();
  const colorOf = (r) => `var(--cat-${r.color})`;
  renderPie($('#pie'), pie.rows.map((r) => ({ id: r.id, share: r.share, color: colorOf(r), label: shareText(r.share) })),
    `Spending ${pie.when}: ${pie.rows.map((r) => `${r.name} ${shareText(r.share)}`).join(', ')}`);
  $('#pieList').innerHTML = pie.rows.map((r) => `
    <li>
      <button class="pie-row" type="button" data-slice="${esc(r.id)}">
        <span class="pie-dot" style="background:${colorOf(r)}"></span>
        <span class="row-text"><span class="row-title">${esc(r.name)}</span><span class="row-sub">${esc(fmt(r.spent))}</span></span>
        <span class="row-value">${esc(shareText(r.share))}</span>
      </button>
    </li>`).join('');
  if (!pie.rows.some((r) => r.id === pieCat)) pieCat = null;
  showSlice(pieCat);
}

// Bring one category forward, or none.
function showSlice(id) {
  const r = pie.rows.find((x) => x.id === id);
  const said = r || pie.rows[0];
  const byDay = spendAs === 'days';
  $('#pieBig').textContent = `${said.share === 1 ? 'All of it' : shareText(said.share)} went to ${said.name}`;
  const top = said.days.reduce((a, b) => (b[1] > a[1] ? b : a));
  const peak = byDay ? `, ${said.days.length === 1 ? 'all' : 'most'} on ${shortDate(addDays(pie.range.start, top[0])).replace(' ', '\u00a0')}` : '';
  $('#pieSub').textContent = `${fmt(said.spent)}${said.share === 1 ? '' : ` of ${fmt(pie.total)}`} spent ${pie.when}${peak}`;
  $('#ridges').hidden = !byDay;
  $('#pieBody').hidden = byDay;
  document.querySelectorAll('#spendAs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.as === spendAs)));
  placeLens($('#spendAs'));
  for (const box of [$('#ridges'), $('#pieBody')]) {
    box.classList.toggle('has-pick', !!r);
    for (const el of box.querySelectorAll('[data-slice]')) {
      el.classList.toggle('is-on', !!r && el.dataset.slice === r.id);
      if (el.matches('button')) el.setAttribute('aria-pressed', String(el.dataset.slice === pieCat));
    }
  }
}

for (const box of [$('#ridges'), $('#pieBody')]) {
  const sliceAt = (ev) => ev.target.closest('[data-slice]')?.dataset.slice ?? null;
  // Tap a ridge, a slice or a row to pick it, and again to let go. A mouse shows each one it passes.
  box.addEventListener('click', (ev) => {
    const id = sliceAt(ev);
    pieCat = id === pieCat ? null : id;
    showSlice(pieCat);
  });
  box.addEventListener('pointerover', (ev) => { if (ev.pointerType === 'mouse') showSlice(sliceAt(ev) ?? pieCat); });
  box.addEventListener('pointerleave', () => showSlice(pieCat));
}

/* ---------- spending trends ---------- */

const shortMonth = (m) => { const [y, mo] = m.split('-').map(Number); return dateText(y, mo, 1, { month: 'short' }); };

function trendChange(r) {
  if (!r.before) return { cls: '', text: 'New' };
  if (!r.now) return { cls: 'down', text: '▼ 100%' };
  const pct = Math.round(Math.abs(r.pct) * 100);
  if (pct < 3) return { cls: '', text: 'Same' };
  return r.diff > 0 ? { cls: 'up', text: `▲ ${pct}%` } : { cls: 'down', text: `▼ ${pct}%` };
}

function renderTrends() {
  const now = nowMonth();
  // A month that has not started yet has nothing to compare, so trends show this month.
  const m = monthDiff(view, now) < 0 ? now : view;
  const tr = spendingTrend(state, m);
  const T = tr.total;
  const big = $('#trendBig');
  let sub;
  if (!T.now && !T.before) {
    big.textContent = `No spending logged in ${tr.monthName}`;
    sub = 'Log purchases with the Log button to see how your spending changes from month to month.';
  } else if (!T.before) {
    big.textContent = `${fmt(T.now)} spent in ${tr.monthName}${tr.partial ? ' so far' : ''}`;
    sub = `Nothing logged ${tr.partial ? 'by this point ' : ''}in ${tr.prevName} to compare with.`;
  } else {
    const pct = Math.round(Math.abs(T.pct) * 100);
    if (pct < 3) {
      big.textContent = `Spending about the same as ${tr.prevName}`;
    } else {
      const up = T.diff > 0;
      big.innerHTML = `<span class="trend-arrow ${up ? 'up' : 'down'}" aria-hidden="true">${arrow(T.diff)}</span>Spending ${up ? 'up' : 'down'} ${pct}% from ${esc(tr.prevName)}`;
    }
    sub = tr.partial
      ? `${fmt(T.now)} so far, against ${fmt(T.before)} by this point in ${tr.prevName}.`
      : `${fmt(T.now)} in ${tr.monthName}, against ${fmt(T.before)} in ${tr.prevName}.`;
  }
  $('#trendSub').textContent = sub;

  const hist = spendingHistory(state, m, 6);
  const max = Math.max(0, ...hist.map((h) => h.total));
  const box = $('#trendChart');
  box.hidden = hist.length < 2 || !(max > 0);
  const bars = $('#trendBars');
  bars.innerHTML = hist.map((h) => {
    const label = `${monthLabel(h.month)}${h.partial ? ' so far' : ''}: ${fmt(h.total)}`;
    const height = max > 0 ? Math.round((h.total / max) * 100) : 0;
    return `
      <button class="trend-bar${h.month === m ? ' is-current' : ''}${h.partial ? ' is-partial' : ''}" type="button" data-month="${esc(h.month)}" aria-label="${esc(label)}" aria-pressed="${h.month === m}">
        <span class="fill-box"><span class="fill" style="height:${height}%"></span></span>
        <span>${esc(shortMonth(h.month))}</span>
      </button>`;
  }).join('');
  const mine = hist.find((h) => h.month === m);
  bars.dataset.readout = mine ? `${monthLabel(m)}${mine.partial ? ' so far' : ''}: ${fmt(mine.total)}` : '';
  $('#trendReadout').textContent = bars.dataset.readout;

  $('#trendList').innerHTML = tr.rows.map((r) => {
    const c = trendChange(r);
    const was = r.before
      ? `${fmt(r.before)} ${tr.partial ? 'by this point in' : 'in'} ${tr.prevName}`
      : `Nothing ${tr.partial ? 'by this point ' : ''}in ${tr.prevName}`;
    return `
      <li>
        <span class="row-text"><span class="row-title">${esc(r.name)}</span><span class="row-sub">${esc(was)}</span></span>
        <span class="trend-val"><span class="row-value">${esc(fmt(r.now))}</span><span class="trend-chg ${c.cls}">${esc(c.text)}</span></span>
      </li>`;
  }).join('');
}

{
  const bars = $('#trendBars');
  const show = (ev) => {
    const b = ev.target.closest('[data-month]');
    if (b) $('#trendReadout').textContent = b.getAttribute('aria-label');
  };
  const reset = () => { $('#trendReadout').textContent = bars.dataset.readout || ''; };
  bars.addEventListener('pointerover', show);
  bars.addEventListener('focusin', show);
  bars.addEventListener('pointerleave', reset);
  bars.addEventListener('focusout', reset);
  // Tap a month to look at it.
  bars.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-month]');
    if (b && b.dataset.month !== view) keepInPlace(bars, () => changeMonth(monthDiff(view, b.dataset.month)));
  });
}

/* ---------- paychecks ---------- */

const payDialog = $('#payDialog');
const payForm = $('#payForm');

function describeSchedule(s) {
  if (!s) return 'Not set';
  const money = s.ask ? ', asks each payday' : s.amount > 0 ? `, ${fmt(s.amount)} each` : '';
  const start = budgetStartDay(state) > 1 ? ', budget starts on payday' : '';
  if (s.kind === 'semimonthly') return `Twice a month on the ${s.days.map((d) => ordinal(d)).join(' and ')}${start}${money}`;
  if (s.kind === 'monthly') return `Monthly on the ${ordinal(s.days[0])}${start}${money}`;
  const from = s.anchor ? shortDate(s.anchor) : '';
  return `${s.kind === 'weekly' ? 'Weekly' : 'Every 2 weeks'}, from ${from}${money}`;
}

function renderPaychecks() {
  const sch = state.paySchedule;
  if (!sch) {
    $('#payBody').innerHTML = `
      <div class="pay-empty">
        <p>Set your pay schedule to see which bills each paycheck covers and what is left from each one.</p>
        <button class="btn small" type="button" data-open-pay>Set pay schedule</button>
      </div>`;
    return;
  }
  const plan = paycheckPlan(state, view, sch);
  if (!plan) {
    $('#payBody').innerHTML = '<div class="pay-empty"><p>No paydays fall in this month with your schedule.</p></div>';
    return;
  }
  const crosses = budgetStartDay(state) > 1;
  const when = (b) => (crosses ? shortDate(b.date) : ordinal(b.due));
  const howMuch = (g) => {
    if (plan.fromBudget) return ' (your budget split evenly)';
    if (plan.fromPay) return g.entered ? '' : g.fromHours ? ' (estimate from your hours)' : ' (estimate)';
    return '';
  };
  $('#payBody').innerHTML = plan.groups.map((g, i) => `
    <div class="pay-group">
      <div class="pay-head">
        <span class="pay-title">Paycheck ${i + 1}, ${esc(shortDate(g.date))}</span>
        <span class="pay-left ${g.left < 0 ? 'down' : ''}">${g.left < 0 ? 'Short ' : ''}${esc(fmt(Math.abs(g.left)))}${g.left < 0 ? '' : ' left'}</span>
      </div>
      <p class="pay-sub">${esc(fmt(g.amount))}${howMuch(g)}, covers ${esc(fmt(g.total))} in bills</p>
      <ul class="pay-bills">${g.bills.length ? g.bills.map((b) => `
        <li><span class="${b.early ? 'early' : ''}">${esc(b.e.name)}${b.date ? `, ${b.early ? `due ${crosses ? shortDate(b.date) : `the ${ordinal(b.due)}`}, before this payday` : when(b)}` : ''}</span><span>${esc(fmt(b.e.payment))}</span></li>`).join('') : '<li><span>No bills due before the next paycheck</span><span></span></li>'}
      </ul>
    </div>`).join('');
}

function syncPayFields() {
  const f = payForm.elements;
  const kind = f.kind.value;
  payForm.querySelectorAll('[data-pay]').forEach((el) => { el.hidden = !el.dataset.pay.split(' ').includes(kind); });
  $('#payAmountLabel').textContent = f.ask.checked ? 'Usual take-home per paycheck' : 'Take-home per paycheck';
  f.amount.placeholder = f.ask.checked ? 'Optional, used until you enter one' : 'Splits your budget evenly';
  const first = kind === 'monthly' ? parseInt(f.dayM.value, 10) : Math.min(parseInt(f.day1.value, 10) || 99, parseInt(f.day2.value, 10) || 99);
  $('#payStartHint').textContent = first >= 2 && first <= 31
    ? `Each budget month runs from the ${ordinal(first)} to the day before the next payday. Bills due before the ${ordinal(first)} come out of the paycheck before.`
    : 'Bills due before payday come out of the paycheck before.';
}

function openPay() {
  const s = state.paySchedule;
  payForm.reset();
  $('#payError').textContent = '';
  const f = payForm.elements;
  f.kind.value = s ? s.kind : 'semimonthly';
  f.day1.value = s?.kind === 'semimonthly' ? s.days[0] : 1;
  f.day2.value = s?.kind === 'semimonthly' ? s.days[1] ?? '' : 15;
  f.dayM.value = s?.kind === 'monthly' ? s.days[0] : 1;
  f.anchor.value = s?.anchor || todayISO();
  f.amount.value = s?.amount ?? '';
  f.weekend.value = s ? (s.weekend || 'same') : 'before';
  f.startBudget.checked = s ? !!s.startBudget : true;
  f.ask.checked = s ? !!s.ask : true;
  $('#payClear').hidden = !s;
  syncPayFields();
  openDialog(payDialog);
}

payForm.addEventListener('change', syncPayFields);
payForm.addEventListener('input', (ev) => { if (['day1', 'day2', 'dayM'].includes(ev.target.name)) syncPayFields(); });

payForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = payForm.elements;
  const kind = f.kind.value;
  const day = (v) => { const n = parseInt(v, 10); return n >= 1 && n <= 31 ? n : null; };
  const amount = parseNumber(f.amount.value);
  if (amount != null && amount < 0) {
    $('#payError').textContent = 'The paycheck amount cannot be negative.';
    return;
  }
  let schedule;
  if (kind === 'semimonthly') {
    const a = day(f.day1.value);
    const b = day(f.day2.value);
    if (!a || !b || a === b) {
      $('#payError').textContent = 'Enter two different paydays between 1 and 31.';
      return;
    }
    schedule = { kind, days: [a, b].sort((x, y) => x - y) };
  } else if (kind === 'monthly') {
    const a = day(f.dayM.value);
    if (!a) {
      $('#payError').textContent = 'Enter a payday between 1 and 31.';
      return;
    }
    schedule = { kind, days: [a] };
  } else {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.anchor.value)) {
      $('#payError').textContent = 'Pick the date of a recent payday.';
      return;
    }
    schedule = { kind, anchor: f.anchor.value };
  }
  if (amount > 0) schedule.amount = amount;
  if (kind === 'semimonthly' || kind === 'monthly') {
    schedule.weekend = f.weekend.value === 'same' ? null : f.weekend.value;
    schedule.startBudget = f.startBudget.checked;
  }
  schedule.ask = f.ask.checked;
  const wasCurrent = view === nowMonth();
  state.paySchedule = schedule;
  state.settings.payAsked = true;
  // A new payday start can move today into another budget month.
  if (wasCurrent) view = nowMonth();
  save();
  closeDialog(payDialog);
  render();
  toast(budgetStartDay(state) > 1 ? `Pay schedule saved. ${monthName(view)} runs ${periodSpan(view)}` : 'Pay schedule saved');
});

$('#payClear').addEventListener('click', () => {
  closeDialog(payDialog);
  const wasCurrent = view === nowMonth();
  withUndo('Pay schedule removed', () => {
    state.paySchedule = null;
    if (wasCurrent) view = nowMonth();
  });
});

$('#payEdit').addEventListener('click', openPay);
$('#paySetting').addEventListener('click', openPay);
$('#payBody').addEventListener('click', (ev) => { if (ev.target.closest('[data-open-pay]')) openPay(); });

/* ---------- copy for the iPhone widget ---------- */

// What Claude needs to update the "Left Until Payday" widget: the real amount left in this
// budget month (even with amounts hidden), when it was taken, and the dates it has to last.
function widgetText() {
  const m = nowMonth();
  const s = monthSummary(state, m);
  const r = periodRange(state, m);
  const paydayLong = longDate(addDays(r.end, 1));
  const onPayday = budgetStartDay(state) > 1;
  return [
    'Funds widget update',
    `${onPayday ? 'Left until payday' : 'Left to spend'}: ${realFmt(s.remaining)}`,
    `As of: ${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}`,
    onPayday
      ? `Pay period: ${shortDate(r.start)} to ${shortDate(r.end)}, payday ${paydayLong}`
      : `Budget month: ${shortDate(r.start)} to ${shortDate(r.end)}`,
  ].join('\n');
}

$('#copyWidget').addEventListener('click', async () => {
  if (!(monthSummary(state, nowMonth()).budget.amount > 0)) {
    toast('Set a budget for this month first');
    return;
  }
  const ok = await copyToClipboard(widgetText());
  toast(ok ? 'Copied. Paste it to Claude to update your widget.' : 'Could not copy. Try again.');
});

/* ---------- hours worked ---------- */

const hoursDialog = $('#hoursDialog');
const workDialog = $('#workDialog');
const workForm = $('#workForm');
// The time card the Hours and pay screen shows: { start, end }.
let sheetCard = null;

const timeCardClose = () => Number(state.work?.close) || 15;

// One row on Home: a payday, the time card it pays, and what the hours come to.
function hoursRow({ title, payday, card, hours, gross, net, open }) {
  const span = `${shortDate(card.start)} to ${shortDate(card.end)}`;
  const sub = hours > 0 ? `${hoursText(hours)}${open ? ' so far' : ''}, ${span}` : `No hours yet, ${span}`;
  const value = net != null ? net : gross;
  const kind = net != null ? 'take-home' : 'before taxes';
  const label = `${title}${payday ? `, payday ${longDate(payday)}` : ''}. ${hours > 0 ? `${hoursText(hours)}${open ? ' so far' : ''}` : 'No hours yet'}, ${span}. ${fmt(value)} ${kind}.`;
  return `
    <li>
      <button class="next-row" type="button" data-card="${esc(card.start)}" aria-label="${esc(label)}">
        ${payday ? whenHTML(payday) : '<span class="when"></span>'}
        <span class="row-text"><span class="row-title">${esc(title)}</span><span class="row-sub">${esc(sub)}</span></span>
        <span class="row-end"><span class="row-value">${esc(fmt(value))}</span><span class="row-sub">${kind}</span></span>
      </button>
    </li>`;
}

// Home: the next paycheck from hours, and the time card being worked now when it is paid later.
function renderHoursHome() {
  const on = workOn(state) && view === nowMonth();
  $('#hoursHome').hidden = !on;
  if (!on) return;
  const today = todayISO();
  const share = takeHomeShare(state);
  const next = nextHoursPay(state, today);
  const cur = cardPay(state, today, share);
  const rows = [];
  if (next) {
    rows.push(hoursRow({
      title: next.payday === today ? 'Paycheck today' : 'Next paycheck',
      payday: next.payday,
      card: { start: next.cards[0].start, end: next.cards[next.cards.length - 1].end },
      hours: next.hours,
      gross: next.gross,
      net: next.net,
      open: next.open,
    }));
  }
  if (!next || !next.cards.some((c) => c.start === cur.card.start)) {
    rows.push(hoursRow({ title: 'This time card', payday: cur.payday, card: cur.card, hours: cur.hours, gross: cur.gross, net: cur.net, open: true }));
  }
  if (!state.paySchedule) {
    rows.push('<li class="next-empty">Set your pay schedule to see which payday pays each time card.</li>');
  } else if (!share) {
    rows.push('<li class="next-empty">Before taxes. Add the % taken out under Settings, Hours and pay rate, or enter a paycheck on payday, to see take-home pay.</li>');
  }
  $('#hoursRows').innerHTML = rows.join('');
}

function openHours(date) {
  if (!workOn(state)) {
    openWork();
    return;
  }
  sheetCard = timeCard(state.work, date || todayISO());
  renderHoursSheet();
  if (!hoursDialog.open) openDialog(hoursDialog);
}

// The Hours and pay screen: a time card's payday, what it comes to, and its calendar.
function renderHoursSheet() {
  if (!sheetCard || !workOn(state)) return;
  sheetCard = timeCard(state.work, sheetCard.end);
  const today = todayISO();
  const rate = Number(state.work.rate);
  const share = takeHomeShare(state);
  const days = hoursIn(state, sheetCard);
  const hours = round2(days.reduce((t, d) => t + d.hours, 0));
  const gross = round2(hours * rate);
  const net = share ? round2(gross * share.keep) : null;
  const open = sheetCard.end >= today;
  const payday = paydayAfter(state.paySchedule, sheetCard.end);
  const got = payday && state.paychecks[payday] != null ? Number(state.paychecks[payday]) : null;

  $('#cardRange').textContent = `${shortDate(sheetCard.start)} to ${shortDate(sheetCard.end)}`;
  $('#cardPaid').textContent = payday ? `Payday ${longDate(payday)}${open ? ', still open' : ''}` : 'Set your pay schedule to see its payday';
  $('#cardBig').textContent = fmt(net != null ? net : gross);
  $('#cardSub').textContent = `${net != null ? 'Take-home, about' : 'Before taxes'}${open ? ', so far' : ''}. ${hoursText(hours)} at ${fmt(rate)} an hour${net != null ? ` is ${fmt(gross)} before taxes` : ''}.`;
  const taxLine = !share
    ? 'Add the % taken out for taxes in the pay rate settings, or enter a paycheck on payday, to see take-home pay.'
    : share.from === 'set'
      ? `${share.pct}% taken out for taxes and deductions.`
      : `${share.pct}% taken out, learned from your ${shortDate(share.date)} paycheck.`;
  $('#cardTax').textContent = got != null ? `You got ${fmt(got)} on payday. ${taxLine}` : taxLine;
  $('#cardNext').disabled = open;

  renderHoursCal(days, rate, today);
}

// Narrow weekday letters, Sunday first (Nov 15, 2026 is a Sunday).
const WEEKDAYS = Array.from({ length: 7 }, (_, i) => new Date(2026, 10, 15 + i).toLocaleDateString(undefined, { weekday: 'narrow' }));
const weekdayOf = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const monthShort = (iso) => { const [y, m] = iso.split('-').map(Number); return dateText(y, m, 1, { month: 'short' }); };

// The calendar: whole weeks around the time card. Each day of the card shows its hours and
// opens the keypad. Days after today wait, and days outside the card are faded.
function renderHoursCal(days, rate, today) {
  const byDay = Object.fromEntries(days.map((d) => [d.date, d.hours]));
  const first = addDays(sheetCard.start, -weekdayOf(sheetCard.start));
  const last = addDays(sheetCard.end, 6 - weekdayOf(sheetCard.end));
  const cells = [];
  for (let d = first; d <= last; d = addDays(d, 1)) {
    const n = Number(d.slice(8));
    const inCard = d >= sheetCard.start && d <= sheetCard.end;
    const num = inCard && (n === 1 || d === sheetCard.start) ? `${monthShort(d)} ${n}` : String(n);
    const numHTML = `<span class="cal-num${num.length > 2 ? ' long' : ''}">${esc(num)}</span>`;
    if (!inCard) {
      cells.push(`<span class="cal-day is-out" aria-hidden="true">${numHTML}<span class="cal-h"></span></span>`);
      continue;
    }
    const h = byDay[d];
    const future = d > today;
    const cls = ['cal-day', h ? 'has-hours' : '', d === today ? 'is-today' : '', future ? 'is-future' : ''].filter(Boolean).join(' ');
    const label = `${longDate(d)}${d === today ? ', today' : ''}, ${h ? `${hoursText(h)}, ${fmt(round2(h * rate))}` : 'no hours'}`;
    cells.push(`<button class="${cls}" type="button" data-day="${d}" aria-label="${esc(label)}"${future ? ' disabled' : ''}>${numHTML}<span class="cal-h">${h ? esc(hoursText(h).replace(' ', '')) : ''}</span></button>`);
  }
  $('#calWeek').innerHTML = WEEKDAYS.map((w) => `<span>${esc(w)}</span>`).join('');
  $('#hoursCal').innerHTML = cells.join('');
  const total = round2(days.reduce((t, d) => t + d.hours, 0));
  $('#calNote').textContent = days.length
    ? `${days.length} day${days.length === 1 ? '' : 's'} worked, ${hoursText(total)}. Tap a day to change it.`
    : 'No hours logged yet. Tap a day to add its hours.';
}

// The day the Log hours button starts on: today in the card being worked, else the day after
// the last day logged in the card shown, so a past card fills in day by day.
function hoursStartDate() {
  const today = todayISO();
  if (!sheetCard || (today >= sheetCard.start && today <= sheetCard.end)) return today;
  const days = hoursIn(state, sheetCard);
  const after = days.length ? addDays(days[days.length - 1].date, 1) : sheetCard.start;
  return after <= sheetCard.end && after <= today ? after : sheetCard.start;
}

$('#hoursLog').addEventListener('click', () => openPad('hours', { date: todayISO() }));
$('#hoursOpen').addEventListener('click', () => openHours(todayISO()));
$('#hoursRows').addEventListener('click', (ev) => {
  const row = ev.target.closest('[data-card]');
  if (row) openHours(row.dataset.card);
});
$('#cardPrev').addEventListener('click', () => { sheetCard = cardBefore(state.work, sheetCard); renderHoursSheet(); });
$('#cardNext').addEventListener('click', () => { sheetCard = cardAfter(state.work, sheetCard); renderHoursSheet(); });
$('#hoursCal').addEventListener('click', (ev) => {
  const day = ev.target.closest('[data-day]');
  if (day && !day.disabled) openPad('hours', { date: day.dataset.day });
});
$('#hoursAdd').addEventListener('click', () => openPad('hours', { date: hoursStartDate() }));
$('#hoursSettings').addEventListener('click', () => {
  closeDialog(hoursDialog);
  openWork();
});

// The Hours and pay sheet: hourly rate, the day time cards close, and the % taken out.
function syncWorkHints() {
  const f = workForm.elements;
  const close = parseInt(f.close.value, 10);
  const work = { close: close >= 1 && close <= 31 ? close : 15 };
  const card = timeCard(work, todayISO());
  const payday = paydayAfter(state.paySchedule, card.end);
  $('#workCloseHint').textContent = payday
    ? `Hours from ${shortDate(card.start)} to ${shortDate(card.end)} are paid ${longDate(payday)}, the first payday after the time card closes.`
    : 'Set your pay schedule too, so Funds knows which payday pays each time card.';
  const learned = takeHomeShare({ ...state, work: { ...(state.work || {}), rate: parseNumber(f.rate.value) || state.work?.rate, tax: null } });
  $('#workTaxHint').textContent = learned
    ? `Leave blank to use ${learned.pct}%, learned from your ${shortDate(learned.date)} paycheck.`
    : 'Leave blank and Funds works it out from the first paycheck you enter for a time card with hours. Until then it shows pay before taxes.';
}

function openWork() {
  const w = state.work;
  const f = workForm.elements;
  workForm.reset();
  $('#workError').textContent = '';
  f.rate.value = w ? w.rate : '';
  f.close.value = w ? timeCardClose() : 15;
  f.tax.value = w && w.tax != null ? w.tax : '';
  $('#workOff').hidden = !w;
  syncWorkHints();
  openDialog(workDialog);
}

workForm.addEventListener('input', syncWorkHints);

workForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = workForm.elements;
  const rate = parseNumber(f.rate.value);
  const close = parseInt(f.close.value || '15', 10);
  const taxText = f.tax.value.trim();
  const tax = taxText === '' ? null : parseNumber(taxText);
  const err = $('#workError');
  if (!(rate > 0)) { err.textContent = 'Enter how much you make an hour.'; return; }
  if (!(close >= 1 && close <= 31)) { err.textContent = 'Pick the day your time card closes, from 1 to 31.'; return; }
  if (taxText !== '' && !(tax >= 0 && tax < 100)) { err.textContent = 'Enter a percent from 0 to 99, or leave it blank.'; return; }
  closeDialog(workDialog);
  const first = !state.work;
  state.work = { rate, close, tax };
  save();
  render();
  toast(first ? 'Hours are on. Log them from Home.' : 'Hours and pay saved');
});

$('#workOff').addEventListener('click', () => {
  closeDialog(workDialog);
  withUndo('Stopped tracking hours. Your logged hours are kept.', () => { state.work = null; });
});

$('#hoursSetting').addEventListener('click', openWork);

/* ---------- savings goals ---------- */

const goalDialog = $('#goalDialog');
const goalForm = $('#goalForm');
let editingGoal = null;

function renderGoals() {
  if (!state.goals.length) {
    $('#goalList').innerHTML = '<li class="goal-empty">Set a goal, like an emergency fund, and follow it here.</li>';
    return;
  }
  const now = monthKey();
  $('#goalList').innerHTML = state.goals.map((g) => {
    const p = goalProgress(g, state, now);
    let sub;
    if (p.done) sub = 'Goal reached';
    else if (p.late) sub = `Was due ${monthLabel(g.by)}. ${fmt(p.remaining)} to go.`;
    else if (p.perMonth != null) sub = `Save ${fmt(p.perMonth)} a month to reach it by ${monthLabel(g.by)}.`;
    else sub = `${fmt(p.remaining)} to go. Add a date to see how much to save each month.`;
    if (!p.done && p.eta) sub += ` At ${fmt(p.acct.payment)} a month you get there in ${monthLabel(p.eta)}.`;
    return `
      <li>
        <button class="goal-row" type="button" data-goal="${esc(g.id)}">
          <span class="goal-top"><span class="goal-name">${esc(g.name)}</span><span class="goal-amt">${esc(fmt(p.current))} of ${esc(fmt(p.target))}</span></span>
          <span class="goal-bar"><span style="width:${Math.round(p.pct * 100)}%"></span></span>
          <span class="goal-sub ${p.late ? 'late' : ''}">${esc(sub)}${p.acct ? ` Following ${esc(p.acct.name)}.` : ''}</span>
        </button>
      </li>`;
  }).join('');
}

function syncGoalFields() {
  $('#goalSavedField').hidden = !!goalForm.elements.savingsId.value;
}

function openGoal(id = null) {
  editingGoal = id;
  const g = id ? state.goals.find((x) => x.id === id) : null;
  goalForm.reset();
  $('#goalError').textContent = '';
  const accounts = state.expenses.filter((e) => e.type === 'savings' && !isGone(state, e));
  $('#goalAccount').innerHTML = `<option value="">None, I'll enter the amount</option>${accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}`;
  const f = goalForm.elements;
  $('#goalDialogTitle').textContent = g ? 'Edit goal' : 'New goal';
  f.name.value = g ? g.name : '';
  f.target.value = g ? g.target : '';
  f.by.value = g?.by || '';
  f.savingsId.value = g?.savingsId && accounts.some((a) => a.id === g.savingsId) ? g.savingsId : (g ? '' : accounts[0]?.id || '');
  f.saved.value = g?.saved ?? '';
  $('#goalDelete').hidden = !g;
  syncGoalFields();
  openDialog(goalDialog);
}

goalForm.addEventListener('change', (ev) => { if (ev.target.name === 'savingsId') syncGoalFields(); });

goalForm.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = goalForm.elements;
  const name = f.name.value.trim().slice(0, 30);
  const target = parseNumber(f.target.value);
  const saved = parseNumber(f.saved.value);
  const by = f.by.value;
  if (!name) { $('#goalError').textContent = 'Give the goal a name.'; return; }
  if (!(target > 0)) { $('#goalError').textContent = 'Enter a target greater than zero.'; return; }
  if (by && !/^\d{4}-\d{2}$/.test(by)) { $('#goalError').textContent = 'Pick the month you want to reach it.'; return; }
  const goal = { id: editingGoal || uid(), name, target, by: by || null, savingsId: f.savingsId.value || null, saved: f.savingsId.value ? null : saved || 0 };
  if (editingGoal) state.goals = state.goals.map((g) => (g.id === editingGoal ? goal : g));
  else state.goals.push(goal);
  save();
  closeDialog(goalDialog);
  render();
  toast(editingGoal ? 'Goal saved' : `Added ${name}`);
});

// A goal started from the leftover sheet goes back to it, saved or not.
goalDialog.addEventListener('close', () => {
  if (!leftoverReturn) return;
  const m = leftoverReturn;
  leftoverReturn = null;
  openLeftover(m);
});

$('#goalDelete').addEventListener('click', () => {
  const g = state.goals.find((x) => x.id === editingGoal);
  if (!g) return;
  closeDialog(goalDialog);
  withUndo(`Removed ${g.name}`, () => { state.goals = state.goals.filter((x) => x.id !== g.id); });
});

$('#goalAdd').addEventListener('click', () => openGoal());
$('#goalList').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-goal]');
  if (btn) openGoal(btn.dataset.goal);
});

/* ---------- settings ---------- */

// The nights left until the next payday, or the next month without a pay schedule. The moon
// wanes with them.
function renderNights() {
  const today = todayISO();
  const r = periodRange(state, nowMonth());
  const pay = state.paySchedule ? paydayAfter(state.paySchedule, today) : null;
  const next = pay || addDays(r.end, 1);
  const n = daysBetween(today, next);
  const [y, mo, d] = next.split('-').map(Number);
  $('#nights').innerHTML = `${pay ? 'Next payday is' : 'A new month begins'} <b>${esc(dateText(y, mo, d, { weekday: 'long', month: 'short', day: 'numeric' }))}</b>, ${n === 1 ? 'in one night' : `in ${n} nights`}`;
  $('#moon').innerHTML = moonSVG(n / r.days);
}

// Words that change with a choice keep the room of the longer version, so nothing below them moves.
function setHelp(el, on, whenOn, whenOff) {
  el.innerHTML = `<span>${esc(on ? whenOn : whenOff)}</span>`;
  el.dataset.other = on ? whenOff : whenOn;
}

function renderSettings() {
  renderNights();
  const { strategy, currency, lastExport } = state.settings;
  document.querySelectorAll('input[name="strategy"]').forEach((r) => { r.checked = r.value === strategy; });
  setHelp($('#strategyHelp'), strategy === 'snowball',
    'Snowball: pay off the smallest balance first for quick wins.',
    'Avalanche: pay off the highest APR first to pay the least interest.');
  $('#currency').value = currency;
  $('#hideSwitch').checked = hidden;
  const carrying = state.settings.rollover === 'carry';
  $('#rolloverSwitch').checked = carrying;
  const from = state.settings.rolloverFrom;
  setHelp($('#rolloverHelp'), carrying && !!from,
    `From ${monthLabel(from || nowMonth())} on, what is left, or overspent, moves into the next month when a month ends.`,
    'When a month ends, what is left, or overspent, moves into the next month. When off, Home asks you each month.');
  $('#paySettingSub').textContent = describeSchedule(state.paySchedule);
  $('#hoursSettingSub').textContent = workOn(state)
    ? `${fmt(state.work.rate)} an hour, time card closes on the ${ordinal(timeCardClose())}`
    : 'Log the hours you work and see your next paycheck';
  const limitInput = $('#rothLimit');
  const year = Number(view.slice(0, 4));
  limitInput.placeholder = `IRS limit for ${year}: ${realFmt(rothLimit(year))}`;
  if (document.activeElement !== limitInput) limitInput.value = state.settings.rothLimit ?? '';
  $('#lastBackup').textContent = lastExport
    ? `Last backup ${new Date(lastExport).toLocaleDateString()}.`
    : 'No backup yet.';
}

document.querySelectorAll('input[name="strategy"]').forEach((r) => r.addEventListener('change', () => {
  state.settings.strategy = r.value;
  save();
  render();
}));

$('#currency').addEventListener('change', (ev) => {
  state.settings.currency = ev.target.value;
  save();
  heroShown = null;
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

/* ---------- calendar ---------- */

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
  const [y, mo] = plan.months[0].split('-').map(Number);
  return `One time, ${dateText(y, mo, Math.min(e.dueDay, daysInMonth(plan.months[0])), { month: 'short', day: 'numeric', year: 'numeric' })}`;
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
    : '<li class="empty-row muted small">No upcoming payments yet. Add bills with a due day first.</li>';

  $('#calShare').hidden = !canShareFile(new File([''], 'test.ics', { type: 'text/calendar' }));
  openDialog(calendarDialog);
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
  // The calendar file always gets real amounts, even with amounts hidden on screen.
  const { ics, count } = buildICS(chosen, { from: calendarFrom(), reminder, fmt: realFmt });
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

/* ---------- backup file and erase ---------- */

const importDialog = $('#importDialog');
let pendingImport = null;

function openImportConfirm(data, source) {
  const next = normalize(data);
  pendingImport = next;
  const budget = Object.keys(next.budgets).sort().map((k) => next.budgets[k]).pop();
  const bits = [
    `${next.expenses.length} bill${next.expenses.length === 1 ? '' : 's'}`,
    `${next.purchases.length} purchase${next.purchases.length === 1 ? '' : 's'}`,
    `${next.goals.length} goal${next.goals.length === 1 ? '' : 's'}`,
  ];
  // Nothing may lie under this sheet, or it would still cover the tabs afterwards.
  document.querySelectorAll('dialog[open]').forEach(closeDialog);
  $('#importSummary').textContent = `${source} ${bits.join(', ')}${budget ? `, and a ${hidden ? '••••' : moneyFormatter(next.settings.currency)(budget)} monthly budget` : ''}. Bringing it in replaces what is on this device. You can undo right after.`;
  openDialog(importDialog);
}

$('#importConfirm').addEventListener('click', () => {
  if (!pendingImport) return;
  const next = pendingImport;
  pendingImport = null;
  closeDialog(importDialog);
  withUndo('Data brought in', () => {
    state = next;
    view = nowMonth();
  });
  settleBars();
});

async function exportBackup() {
  const name = `funds-backup-${todayISO()}.json`;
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
}
$('#exportBtn').addEventListener('click', exportBackup);

$('#importBtn').addEventListener('click', () => $('#importFile').click());

$('#importFile').addEventListener('change', async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!isObj(data) || !Array.isArray(data.expenses) || !isObj(data.budgets)) throw new Error('bad file');
    openImportConfirm(data, 'This backup has');
  } catch {
    toast('That file is not a Funds backup');
  }
});

$('#eraseBtn').addEventListener('click', () => {
  withUndo('All data erased', () => {
    state = blank();
    view = nowMonth();
  });
});

/* ---------- send and receive by QR code ---------- */

const sendDialog = $('#sendDialog');
const receiveDialog = $('#receiveDialog');
let sendParts = [];
let sendIndex = 0;
let copyText = '';

function drawQR(text) {
  const q = encodeQR(text, { level: 'L' });
  const quiet = 4;
  const cells = q.size + quiet * 2;
  const scale = Math.max(2, Math.floor(640 / cells));
  const canvas = $('#qrCanvas');
  canvas.width = cells * scale;
  canvas.height = cells * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let y = 0; y < q.size; y += 1) {
    for (let x = 0; x < q.size; x += 1) {
      if (q.modules[y][x]) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    }
  }
}

function showSendPart() {
  drawQR(sendParts[sendIndex]);
  const many = sendParts.length > 1;
  $('#qrStep').hidden = !many;
  $('#qrCount').textContent = `Code ${sendIndex + 1} of ${sendParts.length}`;
  $('#qrPrev').disabled = sendIndex === 0;
  $('#qrNext').disabled = sendIndex === sendParts.length - 1;
}

async function openSend() {
  const payload = await encodeData(state);
  const base = location.origin + location.pathname;
  const [single] = makeLinks(payload, base, Infinity);
  copyText = single;
  // One code when it stays small enough to scan easily from a screen (QR version 30 or smaller); otherwise several.
  sendParts = new TextEncoder().encode(single).length <= byteCapacity(30, 'L') ? [single] : makeLinks(payload, base, 560);
  sendIndex = 0;
  showSendPart();
  const steps = sendParts.length > 1
    ? [
      `Your data needs ${sendParts.length} codes. On the other device, open its camera and scan code 1, then tap the link.`,
      'Tap the arrow here for the next code and scan it the same way. Funds keeps the codes until it has them all, then asks before bringing the data in.',
      'Using Funds installed on an iPhone home screen? Camera links open in Safari, so copy the text code instead and paste it in the installed app under Settings, Receive.',
    ]
    : [
      'On the other device, open the camera and point it at this code.',
      'Tap the link that appears. Funds opens and asks before bringing the data in.',
      'Using Funds installed on an iPhone home screen? Camera links open in Safari, so copy the text code instead and paste it in the installed app under Settings, Receive.',
    ];
  $('#qrHelp').innerHTML = steps.map((s) => `<li>${esc(s)}</li>`).join('');
  openDialog(sendDialog);
}

$('#qrPrev').addEventListener('click', () => { if (sendIndex > 0) { sendIndex -= 1; showSendPart(); } });
$('#qrNext').addEventListener('click', () => { if (sendIndex < sendParts.length - 1) { sendIndex += 1; showSendPart(); } });

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    // A textarea inside a closed dialog cannot be selected, so use the page then.
    (sendDialog.open ? sendDialog : document.body).appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    area.remove();
    return ok;
  }
}

$('#copyCode').addEventListener('click', async () => {
  const ok = await copyToClipboard(copyText);
  toast(ok ? 'Code copied. Paste it on the other device under Settings, Receive.' : 'Could not copy. Use the QR code instead.');
});

$('#sendBtn').addEventListener('click', () => { openSend().catch(() => toast('Could not make the QR code')); });

// Parts collected so far, kept between page loads so codes scanned with the camera add up.
function loadIncoming() {
  try {
    const raw = JSON.parse(localStorage.getItem(INCOMING_KEY) || 'null');
    return raw && Date.now() - raw.at < 30 * 60 * 1000 ? raw : null;
  } catch {
    return null;
  }
}

function saveIncoming(v) {
  try {
    if (v) localStorage.setItem(INCOMING_KEY, JSON.stringify({ ...v, at: Date.now() }));
    else localStorage.removeItem(INCOMING_KEY);
  } catch { /* private mode */ }
}

let scanStream = null;
let scanTimer = 0;

function stopScanner() {
  clearTimeout(scanTimer);
  if (scanStream) scanStream.getTracks().forEach((t) => t.stop());
  scanStream = null;
  $('#scanBox').hidden = true;
}

async function startScanner() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    // Receive was closed while the camera permission was being asked for.
    if (!receiveDialog.open) {
      stopScanner();
      return false;
    }
    const video = $('#scanVideo');
    video.srcObject = scanStream;
    await video.play();
    $('#scanBox').hidden = false;
    const tick = async () => {
      if (!scanStream) return;
      try {
        const codes = await detector.detect(video);
        for (const c of codes) await handleIncoming(c.rawValue, { fromScanner: true });
      } catch { /* keep trying */ }
      if (scanStream) scanTimer = setTimeout(tick, 250);
    };
    tick();
    return true;
  } catch {
    stopScanner();
    return false;
  }
}

async function handleIncoming(text, { fromScanner = false } = {}) {
  const part = parsePart(text);
  if (!part) {
    if (!fromScanner) $('#receiveError').textContent = 'That is not a Funds code. Copy it again on the other device.';
    return;
  }
  $('#receiveError').textContent = '';
  const collected = addPart(loadIncoming(), part);
  if (!collected.payload) {
    saveIncoming(collected);
    $('#receiveStatus').textContent = `Got ${collected.have} of ${collected.count} codes. Scan the next one.`;
    if (!receiveDialog.open) openDialog(receiveDialog);
    return;
  }
  saveIncoming(null);
  try {
    const data = await decodeData(collected.payload);
    if (!isObj(data) || !Array.isArray(data.expenses)) throw new Error('bad data');
    stopScanner();
    closeDialog(receiveDialog);
    openImportConfirm(data, 'Your other device sent');
  } catch {
    $('#receiveError').textContent = 'That code could not be read. Make a new one on the other device and try again.';
    if (!receiveDialog.open) openDialog(receiveDialog);
  }
}

async function openReceive() {
  $('#pasteCode').value = '';
  $('#receiveError').textContent = '';
  const partial = loadIncoming();
  openDialog(receiveDialog);
  const scanning = await startScanner();
  $('#receiveStatus').textContent = partial
    ? `Got ${partial.have} of ${partial.count} codes. Scan the next one.`
    : scanning
      ? 'Point this camera at the QR code on your other device.'
      : 'Point this phone’s camera app at the QR code on your other device and tap the link, or paste the text code below.';
}

$('#receiveBtn').addEventListener('click', () => { openReceive(); });
$('#useCode').addEventListener('click', () => handleIncoming($('#pasteCode').value.trim()));
receiveDialog.addEventListener('close', stopScanner);

/* ---------- month navigation and swipes ---------- */

function changeMonth(delta) {
  view = addMonths(view, delta);
  render();
  if (tab === 'home' && !reducedMotion()) {
    const head = $('#heroHead');
    head.classList.remove('slide-from-right', 'slide-from-left');
    void head.offsetWidth;
    head.classList.add(delta > 0 ? 'slide-from-right' : 'slide-from-left');
    // Left on, it would play again each time Home comes back.
    head.onanimationend = head.onanimationcancel = () => head.classList.remove('slide-from-right', 'slide-from-left');
  }
}

/* Walking: on 1M, the number, the lines under it and the top bar pull the land along, month after
   month. Between two months stands payday, so the sun comes up on the way. The graph itself is for
   reading, and the outer 20 px belong to the phone's own swipe back. */

const WALK_SIDE = 2; // months ready on each side
const WALK_EDGE = 20;
let walk = null; // { months, land, at, speed, to, lag, sizes, said, frame }: `at` is in months from the middle one
let ready = null; // the same months, laid out under a finger that has not moved yet
let swipedMonth = false;

const within = (v, most) => Math.min(most, Math.max(-most, v));
const canWalk = () => tab === 'home' && !reducedMotion() && series?.mode === 'step' && $('#chart').clientWidth > 0;
// Everything above the land that a walk moves.
const walkWords = () => [$('.hero-label-row'), $('.hero-notes'), $('#monthLabel')];

// The months around m, and their land.
function monthsAround(m) {
  const months = Array.from({ length: WALK_SIDE * 2 + 1 }, (_, k) => heroOf(addMonths(m, k - WALK_SIDE)));
  // A longer amount is set smaller. On the way from one to the other, the size changes bit by bit.
  const big = $('#remaining');
  const long = (x) => bigSize(fmt(Math.abs(x.value)).length);
  let sizes = null;
  if (new Set(months.map(long)).size > 1) {
    const was = big.dataset.size;
    sizes = Object.fromEntries(['xl', 'l', 'm', 's'].map((s) => { big.dataset.size = s; return [s, parseFloat(getComputedStyle(big).fontSize)]; }));
    big.dataset.size = was;
    for (const x of months) x.size = sizes[long(x)];
  }
  return { months, sizes, land: walkRidge($('#chart'), months.map((x) => buildSeries(x.m))) };
}

// Sets off with month m in the middle, standing `at` months from it. On the way already, it goes on from there.
function setOff(m, at, set = null) {
  const around = set || (walk?.land.end(), monthsAround(m));
  if (walk) {
    Object.assign(walk, around, { at, said: null, lag: lagNow(), from: at, still: false });
    return;
  }
  cancelAnimationFrame(heroTween);
  // The sky may still be on its way to this hour.
  const lit = Number(getComputedStyle($('#sky')).getPropertyValue('--p')) || 0;
  walk = { ...around, at, speed: 0, to: 0, said: null, frame: 0, from: at };
  walk.lag = lit - hourAt(at).hour;
  document.documentElement.classList.add('is-walking');
}

const lagNow = () => walk.lag * Math.max(0, 1 - Math.abs(walk.at - walk.from) * 6);

// The two months on either side of a place, how far it is from one to the other, and the hour there:
// night, payday morning halfway, and night again.
function hourAt(at) {
  const k = Math.min(WALK_SIDE * 2 - 1, Math.max(0, Math.floor(at) + WALK_SIDE));
  const t = Math.min(1, Math.max(0, at + WALK_SIDE - k));
  const [a, b] = [walk.months[k], walk.months[k + 1]];
  return { a, b, t, hour: t < 0.5 ? between(a.hour, 1, smooth(t * 2)) : between(1, b.hour, smooth(t * 2 - 1)) };
}

function showWalk() {
  const { at, land, sizes } = walk;
  const { a, b, t, hour } = hourAt(at);
  land.to(at);
  setHour(hour + lagNow());
  if (!walk.still) {
    const value = round2(between(a.value, b.value, smooth(t)));
    const text = fmt(Math.abs(value));
    const big = $('#remaining');
    setBig(big, text);
    big.style.fontSize = sizes ? `${Math.min(between(a.size, b.size, smooth(t)), sizes[bigSize(text.length)])}px` : '';
    big.classList.toggle('is-negative', value < 0);
  }
  sayMonth(t < 0.5 ? a : b);
  // The words make way for the next ones.
  const near = Math.abs(1 - 2 * t);
  const aside = `translateX(${((t < 0.5 ? -1 : 1) * (1 - near) * 26).toFixed(1)}px)`;
  const [label, notes, month] = walkWords();
  for (const el of [label, notes]) {
    el.style.opacity = (near ** 0.8).toFixed(3);
    el.style.transform = aside;
  }
  month.style.opacity = (0.15 + near * 0.85).toFixed(3);
}

function sayMonth(x) {
  if (walk.said === x) return;
  walk.said = x;
  $('#remainingLabel').textContent = x.label;
  setDayLines(x.days);
  setDelta(...x.delta);
  setMonthLabel(x.m);
}

// Solid ground again: the month it was heading for is the one being viewed.
function endWalk(draw = true) {
  if (!walk) return;
  cancelAnimationFrame(walk.frame);
  const here = walk.months[walk.to + WALK_SIDE];
  walk.land.end();
  walk = null;
  for (const el of walkWords()) { el.style.opacity = ''; el.style.transform = ''; }
  $('#remaining').style.fontSize = '';
  heroShown = here.value; // it stands there already, so it does not roll
  if (view !== here.m) {
    view = here.m;
    if (draw) render();
  } else {
    setMonthLabel(view);
    heroDefault();
  }
  document.documentElement.classList.remove('is-walking');
  if (early) {
    const ev = early;
    early = null;
    $('#chart').onpointerdown?.(ev);
  }
}

// On to the month `to`, with the speed the finger left it, like something heavy on a spring.
function glideTo(to) {
  walk.to = to;
  cancelAnimationFrame(walk.frame);
  let last = performance.now();
  const go = (now) => {
    if (!walk) return;
    for (let left = Math.min(0.05, Math.max(0, now - last) / 1000); left > 0; left -= 0.004) {
      const dt = Math.min(left, 0.004);
      walk.speed += (-95 * (walk.at - to) - 18.5 * walk.speed) * dt;
      walk.at += walk.speed * dt;
    }
    last = now;
    if (Math.abs(walk.at - to) * walk.land.step < 0.5 && Math.abs(walk.speed) * walk.land.step < 12) {
      endWalk();
      return;
    }
    showWalk();
    walk.frame = requestAnimationFrame(go);
  };
  walk.frame = requestAnimationFrame(go);
}

// The arrows and the name of the month walk there too, when it is near.
function goMonths(delta) {
  if (!canWalk() || Math.abs(delta) > WALK_SIDE) {
    endWalk();
    changeMonth(delta);
    return;
  }
  const heading = walk ? walk.months[walk.to + WALK_SIDE].m : view;
  const middle = walk ? walk.months[WALK_SIDE].m : view;
  const m = addMonths(heading, delta);
  setOff(m, within((walk?.at || 0) - monthDiff(middle, m), WALK_SIDE));
  showWalk();
  glideTo(0);
}

// The top of Home. On the longer ranges, on the other tabs and with Reduce Motion, a swipe changes
// the month once it is over.
function enableMonthPull(el) {
  let pull = null;
  const settle = () => {
    ready?.land.end();
    ready = null;
  };
  el.addEventListener('pointerdown', (ev) => {
    if (!ev.isPrimary || ev.button) return;
    const edge = ev.pointerType === 'touch' && (ev.clientX < WALK_EDGE || ev.clientX > innerWidth - WALK_EDGE);
    pull = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: performance.now(), walks: canWalk(), on: false, trail: [] };
    if (!pull.walks) return;
    if (edge) { pull = null; return; }
    if (ev.target.closest('.month')) return;
    // Land on the move is caught where it is, and the nearest month becomes the middle.
    if (walk) catchWalk();
    // Laid out before the finger moves, since that takes longer than a frame on an older phone.
    else if (!document.body.matches('.enter')) ready = monthsAround(view);
  });
  const catchWalk = () => {
    cancelAnimationFrame(walk.frame);
    const near = Math.round(walk.at);
    if (near) setOff(walk.months[near + WALK_SIDE].m, walk.at - near);
    Object.assign(walk, { speed: 0, to: 0, still: false });
    Object.assign(pull, { on: true, from: walk.at, trail: [[performance.now(), pull.x]] });
    showWalk();
  };
  el.addEventListener('pointermove', (ev) => {
    if (!pull?.walks || ev.pointerId !== pull.id) return;
    if (!pull.on) {
      const [dx, dy] = [ev.clientX - pull.x, ev.clientY - pull.y];
      if (Math.hypot(dx, dy) < 7) return;
      if (Math.abs(dx) <= Math.abs(dy)) {
        settle();
        pull = null;
        return;
      }
      if (walk) {
        catchWalk();
      } else {
        setOff(view, 0, ready || monthsAround(view));
        ready = null;
        Object.assign(pull, { on: true, from: 0 });
      }
      pull.x0 = ev.clientX; // the first few pixels only told where it goes
      learned('walk');
      try { el.setPointerCapture(ev.pointerId); } catch { /* not supported */ }
    }
    if (!walk) return; // something else has drawn the page
    pull.trail = [...pull.trail.slice(-4), [performance.now(), ev.clientX]];
    walk.at = within(pull.from - (ev.clientX - (pull.x0 ?? pull.x)) / walk.land.step, WALK_SIDE);
    cancelAnimationFrame(walk.frame);
    walk.frame = requestAnimationFrame(showWalk);
  });
  const letGo = (ev) => {
    if (!pull || ev.pointerId !== pull.id) return;
    const { x, y, t, on, walks, from, trail } = pull;
    pull = null;
    settle();
    const gone = ev.type === 'pointercancel';
    const dx = ev.clientX - x;
    const swiped = !gone && performance.now() - t < 800 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(ev.clientY - y) * 1.5;
    if (!walks) {
      if (!swiped) return;
      muteClicks();
      changeMonth(dx < 0 ? 1 : -1);
      return;
    }
    if (!on) return;
    muteClicks();
    if (!walk) return;
    if (gone) {
      glideTo(0);
      return;
    }
    const [[t0, x0], [t1, x1]] = [trail[0], trail.at(-1)];
    walk.speed = performance.now() - t1 < 70 && t1 > t0 ? -((x1 - x0) / (t1 - t0)) * 1000 / walk.land.step : 0;
    // Where it would come to rest, or a month on after a short swipe, as long as it has not turned back.
    const way = Math.round((walk.at + walk.speed * 0.22) * 1.25);
    const flick = swiped && !from && walk.speed * dx <= 0 ? -Math.sign(dx) : 0;
    glideTo(within(way || flick, 1));
  };
  el.addEventListener('pointerup', letGo);
  el.addEventListener('pointercancel', letGo);
  el.addEventListener('click', (ev) => {
    if (swipedMonth) {
      ev.stopPropagation();
      ev.preventDefault();
    }
  }, true);
}
const muteClicks = () => {
  swipedMonth = true;
  setTimeout(() => { swipedMonth = false; }, 350);
};
enableMonthPull($('#heroHead'));
enableMonthPull($('#top'));

// A finger on the graph while its land is still moving reads once it has come to rest, so that
// nothing slides away under it.
let early = null;
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerleave']) {
  $('.hero').addEventListener(type, (ev) => {
    if (!walk || !ev.target.closest('#chart')) return;
    ev.stopPropagation();
    if (type === 'pointerdown' || (type === 'pointermove' && (early || ev.pointerType === 'mouse'))) early = ev;
    else if (type !== 'pointermove') early = null;
  }, true);
}
// Whatever else is pressed, by finger or key, finds the month it was heading for.
document.addEventListener('click', (ev) => {
  if (!ev.target.closest(swipedMonth ? '#top, #heroHead' : '#top .month')) endWalk();
}, true);
document.addEventListener('keydown', () => endWalk(), true);
window.addEventListener('resize', () => {
  endWalk();
  ready?.land.end();
  ready = null;
});

// The land leans toward the next month and back. The number stays: no money has moved.
function nudgeWalk() {
  setOff(view, 0);
  walk.still = true;
  const t0 = performance.now();
  const go = (now) => {
    if (!walk) return;
    const t = Math.min(1, Math.max(0, now - t0) / 1600);
    if (t === 1) {
      endWalk();
      return;
    }
    walk.at = 0.11 * Math.sin(Math.PI * t) ** 2;
    showWalk();
    walk.frame = requestAnimationFrame(go);
  };
  walk.frame = requestAnimationFrame(go);
}

/* ---------- what a finger can do shows itself once ---------- */

// Each of these has no button, so the first time it could be used, it moves a little by itself,
// with one line of words. It waits until nothing has happened for a moment, and whoever has found
// it already never sees it. With Reduce Motion, only the words come.
const HINTS = {
  walk: {
    words: 'Pull the number sideways to walk to the next month',
    fits: () => tab === 'home' && series?.mode === 'step' && $('#setup').hidden && scrollY < 40,
    move: nudgeWalk,
  },
  run: {
    words: 'Hold a light, then run down the path to pay several bills',
    fits: () => tab === 'expenses' && expView === 'bills' && $('#list').matches('.is-path') && lightRun.inSight().length > 1,
    move: lightRun.nudge,
  },
};
const QUIET = 2500;
let quiet = 0;
let hinting = null;
let pressed = false; // a finger on the screen, even one that rests, is someone doing something
const known = () => { try { return JSON.parse(localStorage.getItem('funds:known')) || []; } catch { return null; } };

function learned(name) {
  if (hinting === name) $('#toast').classList.remove('show');
  hinting = null;
  const all = known();
  if (!all || all.includes(name)) return;
  try { localStorage.setItem('funds:known', JSON.stringify([...all, name])); } catch { /* private mode */ }
}

function offerHint() {
  const all = known();
  // Without a memory, it would come again at every start.
  if (!all || pressed || document.hidden || walk || leaving.size || document.querySelector('dialog[open], #toast.show, #heroHead.is-reading, input:focus, select:focus')) return;
  const name = Object.keys(HINTS).find((k) => !all.includes(k) && HINTS[k].fits());
  if (!name) return;
  learned(name);
  if (!known()?.includes(name)) return;
  if (!reducedMotion()) HINTS[name].move();
  toast(HINTS[name].words, null, 5500);
  hinting = name;
}
const waitForQuiet = () => {
  clearTimeout(quiet);
  quiet = setTimeout(offerHint, QUIET);
};
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'keydown', 'scroll']) {
  window.addEventListener(type, () => {
    if (type === 'pointerdown') pressed = true;
    if (type === 'pointerup' || type === 'pointercancel') pressed = false;
    waitForQuiet();
  }, { capture: true, passive: true });
}
waitForQuiet();

$('#remaining').addEventListener('click', () => setHidden(!hidden));
$('#prevMonth').addEventListener('click', () => goMonths(-1));
$('#nextMonth').addEventListener('click', () => goMonths(1));
$('#monthLabel').addEventListener('click', () => {
  const now = nowMonth();
  const heading = walk ? walk.months[walk.to + WALK_SIDE].m : view;
  if (now !== heading) goMonths(monthDiff(heading, now));
});

$('#addFab').addEventListener('click', () => {
  if (tab === 'expenses' && expView === 'bills') openExpense();
  else openPad('buy');
});
$('#addInline').addEventListener('click', () => openExpense());

/* ---------- chart controls ---------- */

$('#ranges').addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-range]');
  if (!btn) return;
  state.settings.chartRange = btn.dataset.range;
  save();
  safely('chart', renderChartArea);
});

// Redraw a chart when its width changes (rotation, resizing, or its tab becoming visible).
// A chart on a hidden tab measures 0 wide, and anything drawn then (say, after adding an
// expense on another tab) comes out at the smallest size. So while it is hidden, forget the
// width, and it is drawn again at its real size when its tab shows. `tall` is for a chart whose
// height follows the screen's.
function watchWidth(el, redraw, tall = false) {
  let size = '';
  new ResizeObserver(() => {
    const w = el.clientWidth;
    if (!w) {
      size = '';
      return;
    }
    const now = `${w} ${tall ? el.clientHeight : ''}`;
    if (now !== size) {
      size = now;
      safely('chart', redraw);
    }
  }).observe(el);
}
watchWidth($('#chart'), () => { if (series) renderRidge($('#chart'), series, chartHandlers); }, true);
watchWidth($('#ridgeLand'), () => { drawRidges(); if (pie.rows.length) showSlice(pieCat); });
watchWidth($('#pace'), () => { if (paceShown) renderForecastPlot(paceShown); });
new ResizeObserver(skySoon).observe($('main'));
watchWidth($('#planChart'), () => { if (planSeries) renderPlan(); });
watchWidth($('#worthChart'), () => { if (worthSeries) renderWorth(); });

/* ---------- dialogs close on backdrop tap and close buttons ---------- */

for (const d of [expenseDialog, budgetDialog, leftoverDialog, padDialog, catDialog, calendarDialog, typeDialog, goalDialog, payDialog, workDialog, hoursDialog, sendDialog, receiveDialog, importDialog]) {
  d.addEventListener('click', (ev) => {
    if (ev.target === d || ev.target.closest('[data-close]')) closeDialog(d);
  });
  enablePull(d);
  // Escape puts it away like the close button does.
  d.addEventListener('cancel', (ev) => {
    if (ev.target !== d) return;
    ev.preventDefault();
    closeDialog(d);
  });
  // A toast showing in a sheet that closes moves back out, so its Undo stays in reach.
  d.addEventListener('close', () => {
    if (d.contains($('#toast'))) placeToast();
    if (nowMonth() !== seenNow) render();
  });
}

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

// Note this month's net worth on open, so the chart has a point for every month Funds is used.
if (recordWorth()) save();
render();
tabFromHash();
window.fundsReady = true;
document.documentElement.classList.add('is-ready');

// Data arriving from another device by a scanned link. A link that only changes the # part
// does not reload the page, so the same check runs whenever the # part changes.
function checkImportLink() {
  if (!location.hash.startsWith('#import=')) return;
  const text = location.hash;
  history.replaceState(null, '', location.pathname + location.search);
  showTab('settings', { push: false });
  handleIncoming(text);
}
window.addEventListener('hashchange', checkImportLink);
checkImportLink();

// Ask the browser not to evict our storage, and enable offline use.
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
