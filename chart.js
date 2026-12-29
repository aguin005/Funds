// Charts drawn as inline SVG: a minimal line chart, with a crosshair you can drag (or move
// with arrow keys) to read the value at any point, and a pie.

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

  let current = null;
  const show = (i) => {
    current = i;
    const p = series.points[i];
    const x = xAt(i);
    vline.setAttribute('x1', x);
    vline.setAttribute('x2', x);
    dot.setAttribute('cx', x);
    dot.setAttribute('cy', y(p.value));
    tag.textContent = p.label;
    // Keep the date label inside the chart.
    const half = Math.min(60, p.label.length * 3.6);
    tag.setAttribute('x', Math.min(w - half, Math.max(half, x)));
    cross.setAttribute('visibility', 'visible');
    handlers.onScrub(i);
  };
  const hide = () => {
    current = null;
    cross.setAttribute('visibility', 'hidden');
    handlers.onEnd();
  };
  const indexAt = (clientX) => {
    const rect = container.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left - PAD_X) / span));
    if (series.mode === 'step') return Math.min(n - 1, Math.floor(frac * n));
    return Math.round(frac * (n - 1));
  };

  container.onpointerdown = (ev) => show(indexAt(ev.clientX));
  container.onpointermove = (ev) => {
    if (ev.pointerType === 'mouse' || ev.buttons || ev.pressure > 0) show(indexAt(ev.clientX));
  };
  container.onpointerleave = () => current != null && hide();
  container.onpointercancel = () => current != null && hide();
  container.onpointerup = (ev) => { if (ev.pointerType !== 'mouse') hide(); };
  container.onkeydown = (ev) => {
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      ev.preventDefault();
      const start = current ?? (series.marker ?? (ev.key === 'ArrowLeft' ? n : -1));
      show(Math.min(n - 1, Math.max(0, start + (ev.key === 'ArrowRight' ? 1 : -1))));
    } else if (ev.key === 'Escape' && current != null) {
      hide();
    }
  };
  container.onblur = () => current != null && hide();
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
