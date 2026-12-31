// Budget left until payday, from Funds. Claude publishes the number to data.json when the person sends it.
// The pay period runs from payday to the day before the next one. A payday on a weekend moves to the Friday before.
// PAY_DAY is an example. Set it to the day of the month you get paid before you publish the widget.
const PAY_DAY = 5, CURRENCY = "USD", WEEK_START = 0; // Sunday starts the week, as on a US calendar
const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o }), pill = (label, color, { icon, font = 15, ...o }) => HStack({ spacing: 6, clip: "capsule", ...o }, icon ? Icon(icon, { font: 17, weight: "semibold", color }) : null, t(label, font, "semibold", { color, padding: { trailing: icon ? 4 : 0 } }));
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    main: (label, action, args, o = {}) => Button({ action, args }, pill(label, ground, { height: 40, padding: { horizontal: 16 }, background: ink, ...o })),
    quiet: (label, action, args, o = {}) => Button({ action, args }, pill(label, ink, { height: 32, padding: { horizontal: 12 }, border: { color: { color: ink, opacity: 0.2 }, width: 1 }, ...o })),
    round: (icon, label, action, args, o = {}) => Button({ action, args }, Icon(icon, { label, font: 17, color: gray, width: 32, height: 32, ...o })),
    tile: (name, o = {}) => Icon(name, { font: 20, color: accent, width: 36, height: 36, background: well, cornerRadius: 12, ...o }),
    hero: (label, value, font = 34, o = {}) => VStack({ align: "leading", spacing: 2 }, t(label, 15, "regular", { color: gray }), t(value, font, "bold", { contentTransition: "numericText", accentable: true, ...o })),
    pair: (title, line, font = 15, o = {}) => VStack({ align: "leading", spacing: font > 13 ? 6 : 4, maxWidth: "infinity", frameAlign: "leading" }, t(title, font, "semibold", o), line ? t(line, font, "regular", { color: gray, ...o }) : null),
    chip: (value, font = 15, o = {}) => t(value, font, "bold", { color: ground, background: accent, cornerRadius: 10, height: 36, padding: { horizontal: 8 }, ...o }),
    box: (o, ...kids) => VStack({ align: "leading", spacing: 6, padding: 12, background: well, cornerRadius: 16, ...o }, kids),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };
const DAY = 86400000;
const dayAt = (year, month, day) => Date.UTC(year, month - 1, day) / DAY;
const FORMATS = new Map(), formatOf = (locale, options) => { const key = locale + JSON.stringify(options); if (!FORMATS.has(key)) FORMATS.set(key, new Intl.DateTimeFormat(locale, options)); return FORMATS.get(key); };
const dayOf = (when, zone) => {
  if (typeof when === "string" && /^\d{4}-\d{2}-\d{2}([T ][\d:.]+)?$/.test(when)) return dayAt(+when.slice(0, 4), +when.slice(5, 7), +when.slice(8, 10));
  if (typeof when === "number" && Math.abs(when) < 1e7) return when;
  const date = new Date(typeof when === "number" && when >= 1e9 && when < 4e9 ? when * 1000 : when ?? NaN), p = {};
  if (isNaN(date)) return NaN;
  for (const { type, value } of formatOf("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date)) p[type] = +value;
  return dayAt(p.year, p.month, p.day);
};
const partsOf = day => { const d = new Date(day * DAY); return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, n: d.getUTCDate(), weekday: d.getUTCDay() }; };
const sayDay = (day, locale, options = { weekday: "short", month: "short", day: "numeric" }) => formatOf(locale, { ...options, timeZone: "UTC" }).format(new Date(day * DAY));
const count = (n, one, many = one + "s") => n + " " + (+n === 1 ? one : many);
const midnights = (now, n = 3) => Array.from({ length: n }, (_, i) => { const d = new Date(now); return { at: new Date(d.getFullYear(), d.getMonth(), d.getDate() + i + 1).getTime() + 1000, state: {} }; });

const P = (light, dark) => ({ light, dark }), LEFT = { maxWidth: "infinity", frameAlign: "leading" };
// The colors of Funds, which is dark only: the pay period is one night, and the sun comes up on payday. Light ink, gold for what moves, red when over budget.
const FUNDS = { top: "#06131D", mid: "#0F4056", low: "#2C6072", land: "#050D13", text: "#F3F6F7", soft: "#C6D3D9", gold: "#FFCF9B", sun: "#FFF3DC", red: "#FF8A7A" };
const S = system({ ground: P(FUNDS.land, FUNDS.land), ink: P(FUNDS.text, FUNDS.text), gray: P(FUNDS.soft, FUNDS.soft), accent: P(FUNDS.gold, FUNDS.gold), muted: P(FUNDS.soft, FUNDS.soft) });
const { t, second } = S;
const quietText = (s, font = 13, o = {}) => t(s, font, "regular", { color: S.muted, ...o });

// The payday of a month, and the pay period that holds today.
const payDate = (y, m) => dayAt(y, m, PAY_DAY);
const payday = (y, m) => { const d = payDate(y, m), w = partsOf(d).weekday; return w === 6 ? d - 1 : w === 0 ? d - 2 : d; };
const monthAfter = (y, m, k) => { const i = y * 12 + (m - 1) + k; return [Math.floor(i / 12), (i % 12) + 1]; };
function period(ctx) {
  const today = dayOf(ctx.now, ctx.timeZone), p = partsOf(today), k = payday(p.year, p.month) <= today ? 0 : -1;
  const [y0, m0] = monthAfter(p.year, p.month, k), [y1, m1] = monthAfter(p.year, p.month, k + 1);
  const start = payday(y0, m0), next = payday(y1, m1);
  return { today, start, next, n: next - today, len: next - start, i: today - start };
}

// Money as Funds shows it. The big number has whole dollars: rounded down when there is money left, so it never says more than there is.
const NUMBERS = new Map(), numberOf = (locale, o) => { const key = locale + JSON.stringify(o); if (!NUMBERS.has(key)) NUMBERS.set(key, new Intl.NumberFormat(locale, { style: "currency", currency: CURRENCY, ...o })); return NUMBERS.get(key); };
const money = (n, locale) => numberOf(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
const bigMoney = (n, locale) => { const a = Math.abs(n); return a >= 10000 ? numberOf(locale, { notation: "compact", maximumFractionDigits: 1 }).format(a) : numberOf(locale, { maximumFractionDigits: 0 }).format(n >= 0 ? Math.floor(a) : Math.ceil(a)); };

// What the widget knows: the number from Funds, if it is from this pay period. Per day and per week work as in Funds: what is left over the days until payday, today included.
function budget(ctx, per) {
  const left = ctx.state.left, at = ctx.state.at ? dayOf(ctx.state.at, ctx.timeZone) : NaN;
  const ok = typeof left === "number" && isFinite(left) && at >= per.start && at <= per.today;
  const perDay = ok && left > 0 ? Math.floor((left / per.n) * 100) / 100 : 0;
  let weekends = 0;
  for (let d = per.today; d < per.next; d++) { const w = partsOf(d).weekday; if (w === 6 || (w === 0 && d === per.today)) weekends++; }
  return { ok, left, over: ok && left < 0, fresh: ok && at === per.today, at, perDay, weekends };
}
const labelOf = (b, ctx, long) => !b.ok ? (long ? "Left until payday" : "Left to spend") : b.over ? "Over budget" : b.fresh ? (long ? "Left until payday" : "Left to spend") : "Left on " + sayDay(b.at, ctx.locale, { month: "short", day: "numeric" });
const heroOf = (b, ctx, font, long) => VStack({ align: "leading", spacing: 2, ...LEFT },
  t(labelOf(b, ctx, long), 15, "regular", { color: S.gray, minScale: 0.8 }),
  t(b.ok ? bigMoney(b.left, ctx.locale) : "–", font, font > 34 ? "light" : "regular", { contentTransition: "numericText", accentable: true, privacy: true, minScale: font < 34 ? 0.8 : 1, color: b.over ? FUNDS.red : S.ink }));
// "$17.92 a day" and "for 23 days", as Funds words it; on the last day, all of it is for today.
const dayLines = (b, per, ctx) => !b.ok ? ["Not sent yet", "from Funds"] : b.over ? ["Payday in", count(per.n, "day")] : per.n === 1 ? [money(b.left, ctx.locale), "for today"] : [money(b.perDay, ctx.locale) + " a day", "for " + count(per.n, "day")];
const dayColumn = (b, per, ctx) => { const [a, c] = dayLines(b, per, ctx); return VStack({ align: "trailing", spacing: 6 }, t(a, 15, "semibold", { privacy: b.ok && !b.over, fixedSize: true }), second(c, 15, { fixedSize: true })); };

// The pay period as a strip of days: filled for each day so far, today ringed. Its height follows from its width.
const GAP = 0.3, dotsH = (w, len, columns) => { const r = Math.ceil(len / columns), d = w / (columns + (columns - 1) * GAP); return (r + (r - 1) * GAP) * d; };
const strip = (per, columns, w) => Dots({ data: Array.from({ length: per.len }, (_, k) => (k <= per.i ? 1 : 0)), columns, gap: GAP, color: S.accent, empty: { color: FUNDS.text, opacity: 0.2 }, today: per.i, maxWidth: "infinity", height: dotsH(w, per.len, columns), label: "Days of this pay period" });
const ends = (per, locale) => HStack({ spacing: 8, ...LEFT }, quietText(sayDay(per.start, locale, { month: "short", day: "numeric" })), Spacer({ minLength: 8 }), quietText("Payday " + sayDay(per.next, locale)));

// The scene. The ground is sky down to the horizon and land under it: iOS takes it away on a tinted Home Screen, and the words stay readable.
const channels = c => [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16));
const mix = (a, b, k) => { const y = channels(b); return "#" + channels(a).map((v, i) => Math.round(v + (y[i] - v) * k).toString(16).padStart(2, "0")).join(""); };
const STEP = 4, skyAt = k => k < 0.6 ? mix(FUNDS.top, FUNDS.mid, k / 0.6) : mix(FUNDS.mid, FUNDS.low, (k - 0.6) / 0.4);
const groundOf = (height, horizon) => { const n = Math.round(height / STEP); return { linear: Array.from({ length: n + 1 }, (_, k) => { const y = (k / n) * height; return y < horizon ? skyAt(y / horizon) : FUNDS.land; }) }; };
const pin = (x, y, node) => ZStack({ align: "topLeading", offset: { x, y } }, node);
// The sun stands on the horizon where payday is. It shows as much as the share of the pay period that is over: only a glow on the first day, half the sun on the last.
function scene(per, width, horizon, x, r) {
  const rise = per.len > 1 ? per.i / (per.len - 1) : 0, edge = (Math.asin(1 - rise) * 180) / Math.PI, R = Math.round(r * 1.9);
  return ZStack({ align: "topLeading", maxWidth: "infinity", maxHeight: "infinity", frameAlign: "topLeading" },
    pin(x - R, horizon - R, Path({ d: [["A", 0.5, 0.5, 0.5, 180, 360], ["Z"]], width: 2 * R, height: 2 * R, opacity: 0.35 + 0.65 * rise, fill: { radial: ["#FFC078CC", "#FFAB6699", "#E98A5C4D", "#E98A5C1A", "#E98A5C00"], radius: R } })),
    rise ? pin(x - r, horizon - r, Path({ d: [["A", 0.5, 2 - rise, 1, 180 + edge, 360 - edge], ["Z"]], width: 2 * r, height: r, fill: FUNDS.sun, label: "The sun rises as payday gets closer" })) : null,
    pin(0, horizon - 1, Rectangle({ width, height: 2, fill: { linear: ["#FFCF9B66", FUNDS.gold], from: "leading", to: "trailing" } })));
}

// The pay period as a calendar: days gone on a pale circle, today ringed, payday in gold.
function calendar(ctx, per, cell, gap) {
  const lead = (partsOf(per.start).weekday - WEEK_START + 7) % 7, days = [...Array(lead).fill(null)];
  for (let d = per.start; d <= per.next; d++) days.push(d);
  while (days.length % 7) days.push(null);
  const size = { width: cell, height: cell }, letters = Array.from({ length: 7 }, (_, k) => "SMTWTFS"[(k + WEEK_START) % 7]);
  const one = d => {
    if (d === null) return Rectangle({ fill: "clear", ...size });
    const n = String(partsOf(d).n);
    if (d === per.next) return t(n, 15, "bold", { ...size, textAlign: "center", color: S.accent, background: { color: FUNDS.gold, opacity: 0.2 }, cornerRadius: cell / 3 });
    if (d === per.today) return ZStack(size, Circle({ stroke: S.accent, lineWidth: 2 }), t(n, 15, "bold", { color: S.accent }));
    if (d < per.today) return t(n, 15, "regular", { ...size, textAlign: "center", background: { color: FUNDS.text, opacity: 0.12 }, clip: "circle" });
    return t(n, 15, "regular", { ...size, textAlign: "center" });
  };
  const rows = [];
  for (let k = 0; k < days.length; k += 7) rows.push(HStack({ spacing: gap }, days.slice(k, k + 7).map(one)));
  return VStack({ align: "leading", spacing: 8, label: "Calendar of this pay period" },
    HStack({ spacing: gap }, letters.map(l => t(l, 13, "semibold", { color: S.gray, width: cell, textAlign: "center" }))), rows);
}

// Four numbers in a grid: a day, a week, days to payday, and weekends left (or, beside the calendar, which shows weekends, the payday date for its tile).
function facts(ctx, per, b, withCalendar) {
  const cell = (label, value, isMoney) => VStack({ align: "leading", spacing: 2, ...LEFT }, second(label, 15), t(value, 28, "regular", { minScale: 0.8, privacy: isMoney && b.ok }));
  const week = b.ok && !b.over ? money(Math.floor(b.perDay * Math.min(7, per.n) * 100) / 100, ctx.locale) : b.ok ? money(0, ctx.locale) : "–";
  return Grid({ hSpacing: 16, vSpacing: 16, ...LEFT },
    GridRow(cell("A day", b.ok ? money(b.perDay, ctx.locale) : "–", true), cell(per.n < 7 ? "Until payday" : "A week", week, true)),
    GridRow(cell("Days to payday", String(per.n)), withCalendar ? cell("Payday", sayDay(per.next, ctx.locale)) : cell("Weekends left", String(b.weekends))));
}

// The hero, and beside it the amount a day where no grid shows it.
function top(ctx, per, b, font, withDay) {
  return HStack({ align: "top", spacing: 12, ...LEFT }, heroOf(b, ctx, font, true), withDay ? dayColumn(b, per, ctx) : null);
}

widget = {
  layout: 2,
  initialState: { left: null, at: null },
  refreshMinutes: 720,
  async load(ctx) {
    const d = storage.get("data", null);
    if (!d || typeof d !== "object") return;
    ctx.state.left = typeof d.left === "number" && isFinite(d.left) ? d.left : null;
    ctx.state.at = typeof d.at === "string" ? d.at : null;
  },
  timeline(ctx) { return midnights(ctx.now); },
  relevantNow(ctx) { const per = period(ctx); return per.i === 0 || !budget(ctx, per).ok; },
  render(ctx) {
    const f = ctx.family, W = ctx.width, H = ctx.height, per = period(ctx), b = budget(ctx, per), w = W - 40, wide = f === "extraWide";
    // The horizon in each size, and the sun on it: its place and its radius. In the wide size the horizon runs between 2 rows of the calendar.
    const [horizon, r] = { small: [97, 20], medium: [104, 34], large: [160, 54], extraLarge: [108, 42], extraWide: [184, 54] }[f];
    const column = wide ? (w - 32) / 2 : w, x = 20 + column - r - (wide ? 16 : 0);
    const page = words => ZStack({ ...S.root, padding: 0, fullBleed: true, align: "topLeading", containerBackground: groundOf(H, horizon) }, scene(per, W, horizon, x, r), words);
    const sky = node => VStack({ align: "leading", spacing: 0, height: horizon - 20, ...LEFT, frameAlign: "topLeading" }, node);
    const rows = (...kids) => page(VStack({ align: "leading", spacing: 0, padding: 20, ...FULL }, kids));
    const under = [Spacer({ minLength: 8, maxHeight: 8 }), strip(per, per.len, column), Spacer({ minLength: 6, maxHeight: 6 }), ends(per, ctx.locale)];
    if (f === "small") { const [a, c] = dayLines(b, per, ctx); return rows(sky(heroOf(b, ctx, 28, false)), Spacer({ minLength: 4 }), VStack({ align: "leading", spacing: 6, ...LEFT }, t(a, 13, "semibold", { privacy: b.ok && !b.over, minScale: 0.7 }), second(c, 13))); }
    if (f === "medium") return rows(sky(top(ctx, per, b, 34, true)), under);
    if (f === "large") return rows(sky(top(ctx, per, b, 48, false)), under, Spacer({ minLength: 8 }), facts(ctx, per, b, false));
    if (wide) {
      const cell = Math.min(40, Math.floor((column - 6 * 8) / 7), Math.floor((H - 40 - 16 - 6 * 8) / 6));
      return page(HStack({ align: "top", spacing: 32, padding: 20, ...FULL },
        VStack({ align: "leading", spacing: 0, ...FULL }, sky(top(ctx, per, b, 48, false)), Spacer({ minLength: 8 }), facts(ctx, per, b, true)),
        VStack({ align: "leading", spacing: 0, ...FULL }, calendar(ctx, per, cell, 8), Spacer({ minLength: 0 }))));
    }
    const cell = Math.min(34, Math.floor((w - 6 * 10) / 7));
    return rows(sky(top(ctx, per, b, 48, false)), Spacer({ minLength: 10, maxHeight: 10 }), calendar(ctx, per, cell, 10), Spacer({ minLength: 12 }), facts(ctx, per, b, true));
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    circular: ctx => { const per = period(ctx), b = budget(ctx, per); return Gauge({ value: per.i + 1, min: 0, max: per.len, valueLabel: b.ok ? bigMoney(b.left, ctx.locale) : "–", label: "Left", style: "circularCapacity", privacy: b.ok }); },
    rectangular: ctx => { const per = period(ctx), b = budget(ctx, per), [a, c] = dayLines(b, per, ctx); return VStack({ align: "leading", spacing: 0, maxWidth: "infinity", frameAlign: "leading" },
      Text(b.ok ? (b.over ? "Over budget" : "Left until payday") : "Left until payday", { font: 15, weight: "semibold", lineLimit: 1 }),
      Text(b.ok ? money(Math.abs(b.left), ctx.locale) : a + " " + c, { font: 15, lineLimit: 1, minScale: 0.6, privacy: b.ok }),
      Text(b.ok && !b.over ? a + " " + c : "Payday in " + count(per.n, "day"), { font: 15, lineLimit: 1, minScale: 0.6, privacy: b.ok && !b.over })); },
    inline: ctx => { const per = period(ctx), b = budget(ctx, per); return Text(!b.ok ? "Payday in " + count(per.n, "day") : b.over ? bigMoney(b.left, ctx.locale) + " over budget" : bigMoney(b.left, ctx.locale) + " left, " + money(b.perDay, ctx.locale) + " a day", { lineLimit: 1, minScale: 0.6, privacy: b.ok }); },
  },
};
