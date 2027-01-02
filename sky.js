// The scenery. The pay month is one night, and the sun comes up on payday: smooth ridge lines,
// far hills, stars and the moon, all drawn as inline SVG.

export const W = 390; // the hills are drawn for a phone this wide, then stretched

/** `t` of the way from a to b, and a pace that starts and ends gently, for t from 0 to 1. */
export const between = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => t * t * (3 - 2 * t);

/** A smooth path through [[x, y], ...] that never swings past a point, so a ridge never lies. */
export function curve(p) {
  const n = p.length;
  const slope = [];
  for (let i = 0; i < n - 1; i += 1) slope.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
  const m = [slope[0]];
  for (let i = 1; i < n - 1; i += 1) {
    const [a, b] = [slope[i - 1], slope[i]];
    m.push(a * b <= 0 ? 0 : (2 * a * b) / (a + b));
  }
  m.push(slope[n - 2]);
  const f = (v) => v.toFixed(1);
  let d = `M${f(p[0][0])} ${f(p[0][1])}`;
  for (let i = 0; i < n - 1; i += 1) {
    const h = (p[i + 1][0] - p[i][0]) / 3;
    d += `C${f(p[i][0] + h)} ${f(p[i][1] + m[i] * h)} ${f(p[i + 1][0] - h)} ${f(p[i + 1][1] - m[i + 1] * h)} ${f(p[i + 1][0])} ${f(p[i + 1][1])}`;
  }
  return d;
}

/**
 * The ground under a ridge line that runs from `left` to `right`, down to `bottom`. Only the
 * nearest land may reach the edge of a drawing: anything behind it that ends there too shows as a
 * thin bright line on some screens.
 */
export const ground = (line, right, bottom, left = -20) => `${line}L${right} ${bottom}L${left} ${bottom}Z`;

// Hills behind the money ridge, farthest first. They are only there for depth.
const FAR = [
  [[-10, 62], [70, 70], [128, 74], [168, 58], [196, 74], [226, 52], [258, 82], [288, 74], [322, 104], [356, 96], [400, 122]],
  [[-10, 92], [120, 96], [190, 106], [232, 90], [262, 112], [296, 104], [330, 134], [362, 126], [400, 150]],
  [[-10, 130], [200, 150], [270, 146], [318, 158], [352, 172], [400, 164]],
];
/** Paths for those hills, `w` wide and `tall` high, starting at `top`. */
export const farHills = (w, top, tall, bottom) => FAR.map((hill) => ground(
  curve(hill.map(([x, y]) => [(x / W) * w, top + ((y - 40) / 206) * tall])), w * 1.05, bottom));

const NEAR = [
  [[-10, 70], [40, 62], [92, 84], [140, 66], [190, 88], [236, 72], [286, 98], [330, 88], [400, 108]],
  [[-10, 96], [60, 104], [120, 92], [180, 116], [240, 106], [300, 128], [350, 118], [400, 130]],
  [[-10, 142], [70, 128], [150, 140], [230, 130], [310, 150], [400, 146]],
].map((hill, i) => ground(curve(hill), 420, i < 2 ? 160 : 172));

/** The horizon at the end of the bills, where the sun comes up. */
export const horizonSVG = () => `
  <svg class="horizon-hills" viewBox="0 0 ${W} 170" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="hz0"><stop offset=".1" stop-color="#d59a70"/><stop offset=".6" stop-color="#5c7076"/><stop offset="1" stop-color="#2a4c5b"/></linearGradient>
      <linearGradient id="hz1"><stop stop-color="#9a6858"/><stop offset=".6" stop-color="#35505a"/><stop offset="1" stop-color="#17333f"/></linearGradient>
    </defs>
    <path d="${NEAR[0]}" fill="url(#hz0)"/><path d="${NEAR[1]}" fill="url(#hz1)"/><path d="${NEAR[2]}" class="horizon-land"/>
  </svg>`;

/** The moon with `share` (1 to 0) of its light left: full on the first night, gone by payday. */
export function moonSVG(share) {
  const r = 27;
  const k = Math.cos(Math.min(1, Math.max(0, share)) * Math.PI) * r;
  return `<svg viewBox="-30 -30 60 60" aria-hidden="true"><circle r="${r}" class="moon-dark"/><path d="M0 ${-r}A${r} ${r} 0 0 0 0 ${r}A${Math.abs(k).toFixed(1)} ${r} 0 0 ${k > 0 ? 1 : 0} 0 ${-r}Z" class="moon-lit"/></svg>`;
}

// The same stars every time: a number from 0 to 1 for each k.
const fixed = (k) => { const v = Math.sin(k * 127.1) * 43758.5453; return v - Math.floor(v); };

/** Stars over `w` by `h`, thinner toward the ground. None sits on a box in `words`. */
export function drawStars(svg, w, h, words) {
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  const count = Math.min(420, Math.round((w * h) / 1100));
  let stars = '';
  for (let i = 1; i <= count; i += 1) {
    const x = fixed(i) * w;
    const y = fixed(i + 971) ** 1.3 * h;
    if (words.some((b) => x > b.left - 7 && x < b.right + 7 && y > b.top - 5 && y < b.bottom + 5)) continue;
    stars += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(0.35 + fixed(i + 141) ** 4 * 0.95).toFixed(2)}" opacity="${(0.25 + fixed(i + 211) * 0.6).toFixed(2)}"/>`;
  }
  svg.innerHTML = stars;
}
