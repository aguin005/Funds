// Charts drawn as inline SVG: the money ridge on Home, a minimal line chart (both with a line you
// can drag, or move with arrow keys, to read any point), the category ridges, the payday forecast
// and a pie.
import { W, curve, ground, farHills, between, smooth } from './sky.js?v=28';

const NS = 'http://www.w3.org/2000/svg';
const PAD_TOP = 30;
const PAD_BOTTOM = 10;
const PAD_X = 6;

function el(name, attrs = {}) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/**
 * container: element that holds the chart (its CSS sets the height)
 * series: {
 *   mode: 'step' | 'line',
 *   start: number            (step mode: value before the first point)
 *   points: [{ value, label }],
 *   marker: index | null     (a dot, for example today)
 *   splitAt: index | null    (points after it are still to come, drawn dashed)
 *   color: CSS color,
 *   summary: string          (accessible description)
 * }
 * handlers: { onScrub(index), onEnd() }
 * opts: { animate } draws the line in from left to right
 */
export function renderChart(container, series, handlers, opts = {}) {
  container.textContent = '';
  const w = Math.max(200, container.clientWidth);
  const h = Math.max(120, container.clientHeight);
  const n = series.points.length;
  if (!n) return;

  const values = series.points.map((p) => p.value);
  if (series.mode === 'step') values.push(series.start);
  let min = Math.min(0, ...values);
  let max = Math.max(0, ...values);
  if (max - min < 1) max = min + 1;
  const y = (v) => PAD_TOP + ((max - v) / (max - min)) * (h - PAD_TOP - PAD_BOTTOM);
  const span = w - PAD_X * 2;

  // x position of point i: step mode uses the middle of each day, line mode spreads points edge to edge.
  const xAt = series.mode === 'step'
    ? (i) => PAD_X + ((i + 0.5) / n) * span
    : (i) => (n === 1 ? w / 2 : PAD_X + (i / (n - 1)) * span);

  const svg = el('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': series.summary });
  svg.style.width = '100%';
  svg.style.height = '100%';

  // Zero line, a solid hairline.
  const zy = y(0);
  svg.append(el('line', { x1: 0, x2: w, y1: zy, y2: zy, class: 'chart-zero' }));
  // The label starts where the page's text does: a chart that bleeds past the gutter moves it back in.
  const bleed = Math.max(0, -parseFloat(getComputedStyle(container).marginLeft) || 0);
  const zeroLabel = el('text', { x: bleed, y: zy - 6, class: 'chart-axis' });
  zeroLabel.textContent = series.zeroLabel || '0';
  svg.append(zeroLabel);

  // The line.
  let d;
  if (series.mode === 'step') {
    // With splitAt, the days after it (still to come) are drawn dashed.
    const split = series.splitAt;
    const cut = split != null && split >= 0 && split < n - 1 ? split : null;
    let prev = series.start;
    let ahead = null;
    d = `M${PAD_X},${y(prev)}`;
    series.points.forEach((p, i) => {
      const x = PAD_X + (i / n) * span;
      const seg = p.value !== prev ? ` L${x},${y(prev)} L${x},${y(p.value)}` : '';
      if (ahead != null) ahead += seg;
      else d += seg;
      prev = p.value;
      if (i === cut) {
        d += ` L${xAt(i)},${y(prev)}`;
        ahead = `M${xAt(i)},${y(prev)}`;
      }
    });
    const tail = ` L${w - PAD_X},${y(prev)}`;
    if (ahead != null) svg.append(el('path', { d: ahead + tail, class: 'chart-line chart-ahead', stroke: series.color }));
    else d += tail;
  } else {
    const path = (from, to) => series.points.slice(from, to + 1)
      .map((p, j) => `${j ? 'L' : 'M'}${xAt(from + j)},${y(p.value)}`).join(' ');
    const split = series.splitAt;
    if (split != null && split >= 0 && split < n - 1) {
      d = path(0, split);
      svg.append(el('path', { d: path(split, n - 1), class: 'chart-line chart-ahead', stroke: series.color }));
    } else {
      d = path(0, n - 1);
    }
  }
  const line = el('path', { d, class: 'chart-line', stroke: series.color });
  svg.append(line);

  // Dots for the line mode, so single months read as points (skipped for long timelines).
  if (series.mode === 'line' && series.dots !== false) {
    series.points.forEach((p, i) => {
      svg.append(el('circle', { cx: xAt(i), cy: y(p.value), r: 3, fill: series.color, class: 'chart-pt' }));
    });
  }

  if (series.marker != null && series.points[series.marker]) {
    const i = series.marker;
    svg.append(el('circle', { cx: xAt(i), cy: y(series.points[i].value), r: 5, fill: series.color, class: 'chart-dot' }));
  }

  // Crosshair, hidden until the reader scrubs.
  const cross = el('g', { class: 'chart-cross', visibility: 'hidden' });
  const vline = el('line', { y1: PAD_TOP - 8, y2: h, class: 'chart-vline' });
  const dot = el('circle', { r: 5, fill: series.color, class: 'chart-dot' });
  const tag = el('text', { y: 14, class: 'chart-tag', 'text-anchor': 'middle' });
  cross.append(vline, dot, tag);
  svg.append(cross);
  container.append(svg);

  // Draw the line in from left to right when the range or month changes.
  if (opts.animate && typeof line.getTotalLength === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const len = line.getTotalLength();
    line.style.strokeDasharray = `${len}`;
    line.style.strokeDashoffset = `${len}`;
    container.classList.remove('fade-in');
    void container.offsetWidth;
    container.classList.add('fade-in');
    requestAnimationFrame(() => {
      line.classList.add('draw-in');
      line.style.strokeDashoffset = '0';
    });
    line.addEventListener('transitionend', () => {
      line.style.strokeDasharray = '';
      line.style.strokeDashoffset = '';
      line.classList.remove('draw-in');
    }, { once: true });
  }

  const show = (i) => {
    const p = series.points[i];
    const x = xAt(i);
    vline.setAttribute('x1', x);
    vline.setAttribute('x2', x);
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y(p.value));
    tag.textContent = p.label;
    // Keep the date label inside the chart.
    const half = tag.getComputedTextLength() / 2 + 8;
    tag.setAttribute('x', Math.min(w - half, Math.max(half, x)));
    cross.setAttribute('visibility', 'visible');
    handlers.onScrub(i);
  };
  const hide = () => {
    cross.setAttribute('visibility', 'hidden');
    handlers.onEnd();
  };
  const indexAt = (px) => {
    const frac = Math.min(1, Math.max(0, (px - PAD_X) / span));
    if (series.mode === 'step') return Math.min(n - 1, Math.floor(frac * n));
    return Math.round(frac * (n - 1));
  };
  scrub(container, { n, marker: series.marker, indexAt, show, hide });
}

const REST = 140; // ms a finger rests before it reads the chart

// Reads a chart by finger, mouse or arrow keys. `indexAt` turns a place in the chart into a point.
// A finger that goes up or down at once is scrolling the page, and the chart stays as it is. One
// that rests or goes sideways reads, and the page stays still until it lifts.
function scrub(container, { n, marker, indexAt, show, hide }) {
  let current = null;
  const pick = (i) => { current = i; show(i); };
  const end = () => { if (current != null) { current = null; hide(); } };
  const at = (ev) => pick(indexAt(ev.clientX - container.getBoundingClientRect().left));
  let finger = null;
  const read = (ev) => { clearTimeout(finger.rest); finger.reads = true; at(ev); };
  const lift = () => { clearTimeout(finger?.rest); finger = null; end(); };
  container.onpointerdown = (ev) => {
    if (ev.pointerType === 'mouse') { at(ev); return; }
    if (!ev.isPrimary) return;
    finger = { x: ev.clientX, y: ev.clientY, reads: false, rest: setTimeout(() => read(ev), REST) };
  };
  container.onpointermove = (ev) => {
    if (ev.pointerType === 'mouse') { at(ev); return; }
    if (!finger || !ev.isPrimary) return;
    const across = Math.abs(ev.clientX - finger.x);
    const along = Math.abs(ev.clientY - finger.y);
    if (finger.reads || (across > 6 && across > along)) read(ev);
    // On its way up or down it no longer rests, even if the browser is slow to start scrolling.
    else if (along > 6) clearTimeout(finger.rest);
  };
  container.ontouchmove = (ev) => { if (finger?.reads && ev.cancelable) ev.preventDefault(); };
  container.onpointerleave = lift;
  container.onpointercancel = lift;
  container.onpointerup = (ev) => { if (ev.pointerType !== 'mouse') lift(); };
  container.onkeydown = (ev) => {
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      const start = current ?? (marker ?? (ev.key === 'ArrowLeft' ? n : -1));
      pick(Math.min(n - 1, Math.max(0, start + (ev.key === 'ArrowRight' ? 1 : -1))));
    } else if (ev.key === 'Escape') {
      end();
    }
  };
  container.onblur = end;
}

/* ---------- the money ridge ---------- */

const RIDGE_TOP = 40;
const RIDGE_FOOT = 54;
const WORDS = 34; // the words above reach this far down into the drawing
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const drawn = new WeakMap(); // the values each ridge shows now, so a change can move from them
const ridgeSize = (container) => [Math.max(200, container.clientWidth), Math.max(180, container.clientHeight)];

// Where things stand on the ridge of `series`, in a drawing `w` wide and `h` high.
function ridgePlan(series, w, h) {
  const n = series.points.length;
  const low = h - RIDGE_FOOT;
  const edge = series.mode === 'step' ? 14 : 28;
  const goal = series.points.map((p) => p.value);
  const lead = series.mode === 'step' ? series.start : goal[0];
  const min = Math.min(0, lead, ...goal);
  const max = Math.max(min + 1, lead, ...goal);
  const y = (v) => low - ((v - min) / (max - min)) * (low - RIDGE_TOP);
  const x = (i) => (n === 1 ? w / 2 : edge + (i / (n - 1)) * (w - edge * 2));
  // The horizon the sun climbs over: the farthest hill or the ridge itself, whichever is higher.
  const sunX = w * (340 / W);
  const horizon = Math.min(RIDGE_TOP + (60 / 206) * (low - RIDGE_TOP), y(goal[Math.round(((sunX - edge) / (w - edge * 2)) * (n - 1))]));
  return {
    low, edge, goal, x, y, sunX, sunY: horizon + 28, short: goal[n - 1] < 0,
    line: (shown, dx = 0) => curve([[dx - 20, y(series.mode === 'step' ? series.start : shown[0])], ...shown.map((v, i) => [dx + x(i), y(v)]), [dx + w + 20, y(shown[n - 1])]]),
    zero: min < 0 ? `<line class="chart-zero" x1="0" x2="${w}" y1="${y(0)}" y2="${y(0)}"/><text class="chart-axis" x="24" y="${y(0) < WORDS + 6 ? y(0) + 17 : y(0) - 6}">${series.zeroLabel}</text>` : '',
  };
}
const ridgeLight = (p, i, at = '') => `<g class="ridge-light ${p.mark || ''}" data-i="${i}"${at}><circle r="2.6"/></g>`;
const RIDGE_DOT = '<circle class="ridge-halo" r="11"/><circle class="ridge-dot" r="4"/>';

/**
 * The money left, as the nearest ridge of a landscape: `series` is the same as for renderChart,
 * and a point may have `mark`, 'due' or 'paid', for a light on the ridge. The sun stands behind
 * it, as high as the CSS variable --p says (0 is the first night, 1 is payday).
 */
export function renderRidge(container, series, handlers) {
  const n = series.points.length;
  container.textContent = '';
  if (!n) return;
  const [w, h] = ridgeSize(container);
  const plan = ridgePlan(series, w, h);
  const { low, edge, goal, x, y } = plan;
  const hills = farHills(w, RIDGE_TOP, low - RIDGE_TOP, low + 20);
  const lights = series.points.map((p, i) => (p.mark || series.mode === 'line' ? ridgeLight(p, i) : '')).join('');
  container.innerHTML = `
    <svg class="ridge-svg${plan.short ? ' is-short' : ''}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">
      <defs>
        <linearGradient id="rf0"><stop offset=".25" stop-color="#1c3f52"/><stop offset=".62" stop-color="#4f6a72"/><stop offset="1" stop-color="#d59a70"/></linearGradient>
        <linearGradient id="rf1"><stop offset=".3" stop-color="#15303f"/><stop offset=".65" stop-color="#35505a"/><stop offset="1" stop-color="#a8705a"/></linearGradient>
        <linearGradient id="rf2"><stop offset=".4" stop-color="#0f2430"/><stop offset="1" stop-color="#6a4540"/></linearGradient>
        <radialGradient id="rsun"><stop offset=".2" stop-color="#fff8e6"/><stop offset=".34" stop-color="#ffe3ad" stop-opacity=".9"/><stop offset=".6" stop-color="#ffc27e" stop-opacity=".35"/><stop offset="1" stop-color="#ffb26b" stop-opacity="0"/></radialGradient>
        <linearGradient id="rnear" x1="0" y1="${RIDGE_TOP}" x2="0" y2="${low + 14}" gradientUnits="userSpaceOnUse"><stop stop-color="#0b1a23"/><stop offset="1" class="ridge-ground"/></linearGradient>
        <linearGradient id="rrim" x1="0" x2="${w}" gradientUnits="userSpaceOnUse"><stop stop-color="#8fb4c4" stop-opacity=".35"/><stop offset=".5" class="rim-mid"/><stop offset="1" class="rim-end"/></linearGradient>
        <filter id="rsoft" x="-10%" y="-20%" width="120%" height="140%"><feGaussianBlur stdDeviation="4"/></filter>
      </defs>
      <circle class="ridge-sun" cx="${plan.sunX}" cy="${plan.sunY}" r="64" fill="url(#rsun)"/>
      <path class="far f0" d="${hills[0]}" fill="url(#rf0)"/><path class="far f1" d="${hills[1]}" fill="url(#rf1)"/><path class="far f2" d="${hills[2]}" fill="url(#rf2)"/>
      <path class="far-dark" d="${hills[0]}"/>
      <g class="ridge-front">
        <path class="rim-glow" filter="url(#rsoft)"/><path class="ridge-land" fill="url(#rnear)"/>${plan.zero}<path class="rim"/>${lights}
        <g class="ridge-here" visibility="hidden"><path class="ridge-beam"/>${RIDGE_DOT}</g>
      </g>
    </svg>`;
  const svg = container.firstElementChild;
  svg.setAttribute('aria-label', series.summary);
  const $ = (sel) => svg.querySelector(sel);
  const here = $('.ridge-here');
  let shown = goal;
  let picked = null;
  const paint = () => {
    const line = plan.line(shown);
    $('.ridge-land').setAttribute('d', ground(line, w + 20, h + 2));
    $('.rim').setAttribute('d', line);
    $('.rim-glow').setAttribute('d', line);
    for (const g of svg.querySelectorAll('.ridge-light')) g.setAttribute('transform', `translate(${x(+g.dataset.i)} ${y(shown[+g.dataset.i])})`);
    const i = picked ?? series.marker;
    here.setAttribute('visibility', i == null ? 'hidden' : 'visible');
    if (i != null) {
      here.setAttribute('transform', `translate(${x(i)} ${y(shown[i])})`);
      $('.ridge-beam').setAttribute('d', `M0 -6V${-Math.max(6, Math.min(46, y(shown[i]) - WORDS))}`);
    }
  };

  // A purchase or a changed bill moves the land from where it was.
  const key = `${series.mode}|${n}|${series.points[0].label}`;
  const was = drawn.get(container);
  drawn.set(container, { key, values: goal });
  if (was && was.key === key && !calm() && was.values.some((v, i) => v !== goal[i])) {
    const t0 = performance.now();
    const step = (now) => {
      if (!svg.isConnected) return;
      const k = 1 - (1 - Math.min(1, Math.max(0, (now - t0) / 800))) ** 3;
      shown = k < 1 ? goal.map((v, i) => was.values[i] + (v - was.values[i]) * k) : goal;
      paint();
      if (k < 1) requestAnimationFrame(step);
    };
    shown = was.values;
    requestAnimationFrame(step);
  }
  paint();

  scrub(container, {
    n,
    marker: series.marker,
    indexAt: (px) => Math.round(Math.min(1, Math.max(0, (px - edge) / (w - edge * 2))) * (n - 1)),
    show: (i) => { picked = i; here.classList.add('is-moved'); paint(); handlers.onScrub(i); },
    hide: () => { picked = null; here.classList.remove('is-moved'); paint(); handlers.onEnd(); },
  });
}

const CLIMB = 130; // from the last day of a month up to the first of the next

/**
 * The ridges of several months in a row, laid over the one that `container` shows. `list` holds
 * their series, each in 'step' mode, and the month that shows now stands in the middle. Walking
 * along it only moves the picture, so it keeps up with a finger.
 *
 * Returns { step, to, end }: `step` is how many pixels one month takes, `to(at)` goes `at` months
 * on from the middle one, and `end()` brings the ridge below back.
 */
export function walkRidge(container, list) {
  const svg = container.querySelector('.ridge-svg');
  const [w, h] = ridgeSize(container);
  const plans = list.map((s) => ridgePlan(s, w, h));
  const side = (list.length - 1) / 2;
  const step = w + CLIMB;
  const over = Math.round(w / 4); // past the first and the last month it stays level
  const [from, to] = [-side * step - over, side * step + w + over];
  const long = to - from;
  let line = '';
  let stops = '';
  let things = '';
  // The glow reaches as far up and down as it does on the ridge of a single month, whose filter is
  // sized by its height.
  const [above, below] = [[], []];
  plans.forEach((p, k) => {
    const dx = (k - side) * step;
    const first = p.y(list[k].start);
    const own = p.line(p.goal, dx);
    if (!k) {
      line = `M${from} ${first.toFixed(1)}L${own.slice(1)}`;
    } else {
      // Up from the month before, and on at the slope this one begins with.
      const [a, b] = [dx - step + w + 20, dx - 20];
      const third = (b - a) / 3;
      const slope = (p.y(p.goal[0]) - first) / (p.x(0) + 20);
      line += `C${a + third} ${plans[k - 1].y(plans[k - 1].goal.at(-1)).toFixed(1)} ${b - third} ${(first - slope * third).toFixed(1)} ${b} ${first.toFixed(1)}${own.slice(own.indexOf('C'))}`;
    }
    const ys = [first, ...p.goal.map(p.y)];
    const [high, deep] = [Math.min(...ys), Math.max(...ys)];
    const room = (deep - high) * 0.2;
    for (const x of [k ? dx - 20 : from, k < side * 2 ? dx + w + 20 : to]) { above.push(`${x},${high - room}`); below.unshift(`${x},${deep + room}`); }
    const at = (x) => ((dx + x - from) / long).toFixed(5);
    stops += `<stop offset="${at(0)}" stop-color="#8fb4c4" stop-opacity=".35"/><stop offset="${at(w / 2)}" class="rim-mid"/><stop offset="${at(w)}" class="rim-end${p.short ? ' is-short' : ''}"/>`;
    const spot = (i) => ` transform="translate(${p.x(i)} ${p.y(p.goal[i])})"`;
    things += `<g transform="translate(${dx})">${list[k].points.map((q, i) => (q.mark ? ridgeLight(q, i, spot(i)) : '')).join('')}${list[k].marker == null ? '' : `<g${spot(list[k].marker)}>${RIDGE_DOT}</g>`}</g>`;
  });
  line += `L${to} ${plans.at(-1).y(plans.at(-1).goal.at(-1)).toFixed(1)}`;
  const zeros = plans.map((p, k) => (p.zero ? `<g transform="translate(${(k - side) * step})">${p.zero}</g>` : '')).join('');
  const box = document.createElement('div');
  box.className = 'ridge-walk';
  box.setAttribute('aria-hidden', 'true');
  const open = `style="left:${from}px;width:${long}px;height:${h}px" viewBox="${from} 0 ${long} ${h}"`;
  const rim = (id) => `<linearGradient id="${id}" x1="${from}" x2="${to}" gradientUnits="userSpaceOnUse">${stops}</linearGradient>`;
  box.innerHTML = `
    <svg class="walk-glow" ${open}>
      <defs>${rim('wglow')}<filter id="wsoft" filterUnits="userSpaceOnUse" x="${from}" y="0" width="${long}" height="${h}"><feGaussianBlur stdDeviation="4"/></filter><clipPath id="wreach"><path d="M${[...above, ...below].join('L')}Z"/></clipPath></defs>
      <path class="rim-glow" filter="url(#wsoft)" clip-path="url(#wreach)" d="${line}"/>
    </svg>
    <svg class="walk-land" ${open}>
      <defs>${rim('wrim')}</defs>
      <path fill="url(#rnear)" d="${ground(line, to, h + 2, from)}"/>${zeros}<path class="rim" d="${line}"/>${things}
    </svg>`;
  const parts = [...box.children];
  const sun = svg.querySelector('.ridge-sun');
  container.append(box);
  svg.classList.add('is-walked');
  return {
    step,
    to(at) {
      for (const part of parts) part.style.transform = `translate3d(${-at * step}px, 0, 0)`;
      const k = Math.min(list.length - 2, Math.max(0, Math.floor(at) + side));
      sun.setAttribute('cy', between(plans[k].sunY, plans[k + 1].sunY, smooth(Math.min(1, Math.max(0, at + side - k)))));
    },
    end() {
      box.remove();
      svg.classList.remove('is-walked');
      sun.setAttribute('cy', plans[side].sunY);
    },
  };
}

/* ---------- category ridges ---------- */

export const RIDGE_ROW = 58;
const RIDGE_UP = 62;
const RIDGE_PEAK = 54;
const mix = (a, b, t) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(' ')})`;

/**
 * One ridge per category, one behind the other. `rows` are [{ id, days: [[day number, amount]] }],
 * and `last` is the last day number. A peak is a day with purchases, taller for more money.
 */
export function renderRidges(container, rows, last) {
  const w = Math.max(200, container.clientWidth);
  const h = RIDGE_UP + rows.length * RIDGE_ROW;
  const most = Math.max(...rows.flatMap((r) => r.days.map(([, amount]) => amount)));
  const steps = 90;
  const bumps = rows.map((r) => Array.from({ length: steps + 1 }, (_, k) => {
    const day = -0.8 + (k / steps) * (last + 1.6);
    return r.days.reduce((t, [d, amount]) => t + amount * Math.exp(-(((day - d) / 0.62) ** 2) / 2), 0) / most;
  }));
  const tallest = Math.max(1, ...bumps.flat());
  container.innerHTML = `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${rows.map((r, i) => {
    const base = RIDGE_UP + i * RIDGE_ROW;
    const line = curve(bumps[i].map((v, k) => [(k / steps) * w, base - (v / tallest) * RIDGE_PEAK - 1]));
    const fill = mix([69, 105, 117], [15, 33, 43], rows.length === 1 ? 1 : i / (rows.length - 1));
    return `<g class="spend-ridge" data-slice="" style="--i:${i}"><path d="${line}L${w} ${h}L0 ${h}Z" fill="${fill}"/><path class="spend-edge" d="${line}"/></g>`;
  }).join('')}</svg>`;
  container.querySelectorAll('.spend-ridge').forEach((g, i) => { g.dataset.slice = rows[i].id; });
}

/* ---------- the payday forecast ---------- */

/**
 * What is left to spend, day by day. `past` are [day number, amount] up to now, `to` is where the
 * usual pace leads, and `days` is the whole budget month. The dashed line spends it all, evenly.
 */
export function renderPace(container, { past, to, days, summary }) {
  const w = Math.max(200, container.clientWidth);
  const h = 132;
  const top = Math.max(1, ...past.map(([, v]) => v));
  const x = (d) => 2 + (d / days) * (w - 10);
  const y = (v) => 10 + (1 - Math.max(0, v) / top) * (h - 20);
  const [nowX, nowY] = [x(past.at(-1)[0]), y(past.at(-1)[1])];
  const [toX, toY] = [x(to[0]), y(to[1])];
  container.innerHTML = `
    <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img">
      <path class="pace-floor" d="M0 ${y(0)}H${w}"/><path class="pace-most" d="M${nowX} ${nowY}L${x(days)} ${y(0)}"/>
      <path class="pace-ahead" d="M${nowX} ${nowY}L${toX} ${toY}"/>${past.length > 1 ? `<path class="pace-past" d="${curve(past.map(([d, v]) => [x(d), y(v)]))}"/>` : ''}
      <g class="pace-end${to[2] ? ' is-out' : ''}"><circle class="pace-glow" cx="${toX}" cy="${toY}" r="15"/><circle cx="${toX}" cy="${toY}" r="4.5"/></g>
      <circle class="pace-now" cx="${nowX}" cy="${nowY}" r="4"/>
    </svg>`;
  container.firstElementChild.setAttribute('aria-label', summary);
  return { now: nowX, end: toX, width: w };
}

const PIE = 168;

/**
 * A pie of `slices`: [{ id, share, color, label }], clockwise from the top. `share` is from
 * 0 to 1 and `color` a CSS color. The label is written on slices with room for it.
 */
export function renderPie(container, slices, summary) {
  const c = PIE / 2;
  const at = (turn, r) => {
    const a = (turn - 0.25) * 2 * Math.PI;
    return `${(c + r * Math.cos(a)).toFixed(2)} ${(c + r * Math.sin(a)).toFixed(2)}`;
  };
  const svg = el('svg', { viewBox: `0 0 ${PIE} ${PIE}`, role: 'img', 'aria-label': summary });
  let from = 0;
  for (const s of slices) {
    const to = from + s.share;
    const g = el('g', { class: 'pie-slice', 'data-slice': s.id });
    const shape = slices.length === 1
      ? el('circle', { cx: c, cy: c, r: c })
      : el('path', { d: `M${c} ${c}L${at(from, c)}A${c} ${c} 0 ${s.share > 0.5 ? 1 : 0} 1 ${at(to, c)}Z` });
    shape.style.fill = s.color;
    g.append(shape);
    if (s.share >= 0.08) {
      const [x, y] = (slices.length === 1 ? `${c} ${c}` : at((from + to) / 2, c * 0.66)).split(' ');
      const text = el('text', { x, y, class: 'pie-label' });
      text.textContent = s.label;
      g.append(text);
    }
    svg.append(g);
    from = to;
  }
  container.replaceChildren(svg);
}
