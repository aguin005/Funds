// Payday countdown for Funds. Pay comes on the 9th of each month, or on the Friday before when the 9th is a weekend.
const PAY_DAY = 9;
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
const S = system({ ground: P("#99EBAA", "#042F12"), well: P("#7CDD93", "#0D401E"), ink: P("#04270F", "#E7F7E9"), gray: P("#04270FBF", "#E7F7E9B8"), accent: P("#005725", "#86DF9A"), muted: P("#04270FB8", "#E7F7E99E") });
const { t, second, hero, pair, box } = S;
const quietText = (s, font = 13, o = {}) => t(s, font, "regular", { color: S.muted, ...o });

// The payday of a month: the 9th, or the Friday before it when the 9th is a Saturday or Sunday.
const nineOf = (y, m) => dayAt(y, m, PAY_DAY);
const payday = (y, m) => { const d = nineOf(y, m), w = partsOf(d).weekday; return w === 6 ? d - 1 : w === 0 ? d - 2 : d; };
const monthAfter = (y, m, k) => { const i = y * 12 + (m - 1) + k; return [Math.floor(i / 12), (i % 12) + 1]; };
function period(ctx) {
  const today = dayOf(ctx.now, ctx.timeZone), p = partsOf(today), k = payday(p.year, p.month) <= today ? 0 : -1;
  const [y0, m0] = monthAfter(p.year, p.month, k), [y1, m1] = monthAfter(p.year, p.month, k + 1);
  const start = payday(y0, m0), next = payday(y1, m1);
  return { today, start, next, n: next - today, len: next - start, i: today - start, isPayday: today === start, y: y1, m: m1 };
}
// The paydays after the next one, each marked when it comes early.
const later = (per, howMany) => Array.from({ length: howMany }, (_, k) => {
  const [y, m] = monthAfter(per.y, per.m, k + 1), day = payday(y, m), nine = nineOf(y, m);
  return { day, early: day !== nine };
});
const short = (day, locale) => sayDay(day, locale, { month: "short", day: "numeric" });
const heroOf = (per, font = 34) => per.isPayday ? hero("Payday is", "Today", font) : hero("Payday in", count(per.n, "day"), font, font < 34 ? { minScale: 0.8 } : {});
// The pay period as a strip of days: filled for each day so far, today ringed. Its height follows from its width.
const GAP = 0.3, dotsH = (w, len, columns) => { const r = Math.ceil(len / columns), d = w / (columns + (columns - 1) * GAP); return (r + (r - 1) * GAP) * d; };
const strip = (per, columns, w) => Dots({ data: Array.from({ length: per.len }, (_, k) => (k <= per.i ? 1 : 0)), columns, gap: GAP, color: S.accent, today: per.i, maxWidth: "infinity", height: dotsH(w, per.len, columns), label: "Day " + (per.i + 1) + " of " + per.len + " of this pay period" });
const ends = (per, locale) => HStack({ spacing: 8, ...LEFT }, quietText(short(per.start, locale)), Spacer({ minLength: 8 }), quietText(sayDay(per.next, locale)));
const dayOfPeriod = per => "Day " + (per.i + 1) + " of " + per.len;

// The hero, the strip, and under it the first and the last day of the period (left out where the List names the next payday).
function top(ctx, per, w, grow, withEnds = true) {
  return VStack({ align: "leading", spacing: 0, ...LEFT, maxHeight: grow ? "infinity" : undefined },
    HStack({ align: "top", spacing: 8, ...LEFT }, VStack({ align: "leading", spacing: 0, ...LEFT }, heroOf(per)), second(dayOfPeriod(per), 15, { fixedSize: true })),
    Spacer({ minLength: 12, maxHeight: grow ? "infinity" : 12 }), strip(per, per.len, w),
    withEnds ? Spacer({ minLength: 6, maxHeight: 6 }) : null, withEnds ? ends(per, ctx.locale) : null);
}
const topH = (w, per) => 74 + dotsH(w, per.len, per.len);
// The next payday first, then the 11 after it. "Early" marks a payday moved to the Friday before a weekend 9th.
const twelve = per => [{ day: per.next, early: per.next !== nineOf(per.y, per.m), next: true }, ...later(per, 11)];
function rows(ctx, per, room) {
  const n = Math.max(1, Math.floor(room / 46)), h = room / n - 0.5, all = twelve(per);
  const row = p => HStack({ spacing: 12, height: h, maxWidth: "infinity" },
    t(sayDay(p.day, ctx.locale), 15, "semibold", LEFT),
    second("Early", 15, { hidden: !p.early, fixedSize: true }),
    p.next ? t("Next", 15, "semibold", { color: S.accent, width: 76, frameAlign: "trailing" }) : second(count(p.day - per.today, "day"), 15, { monospacedDigit: true, width: 76, frameAlign: "trailing" }));
  return List({ id: "paydays", spacing: 0 }, Header({ height: 32 }, t("Paydays", 17, "semibold", { minScale: 0.8, ...LEFT })), all.map(row));
}
// Weekends left before payday (today counts when it is a Saturday or Sunday), and how many of the next 12 paydays come early.
function facts(ctx, per, edge) {
  let weekends = 0;
  for (let d = per.today; d < per.next; d++) { const w = partsOf(d).weekday; if (w === 6 || (w === 0 && d === per.today)) weekends++; }
  const early = twelve(per).filter(p => p.early).length;
  const line = (a, b) => HStack({ spacing: 8, ...LEFT }, second(a, 15), Spacer({ minLength: 8 }), t(b, 15, "semibold", { monospacedDigit: true }));
  return box({ spacing: 12, padding: { horizontal: 16, vertical: 12 }, ...(edge ? { cornerRadius: "concentric" } : { margin: { horizontal: -4 } }), ...LEFT },
    line("Weekends before payday", String(weekends)), line("Early, next 12 paydays", String(early)));
}
const FACTS_H = 72;

widget = {
  layout: 2,
  initialState: {},
  refreshMinutes: 720,
  timeline(ctx) { return midnights(ctx.now); },
  relevantNow(ctx) { return period(ctx).isPayday; },
  render(ctx) {
    const f = ctx.family, per = period(ctx), root = { ...S.root, design: "rounded", align: "leading", spacing: 0 }, w = ctx.width - 40, inner = ctx.height - 40;
    if (f === "small") return VStack(root, heroOf(per, 28), Spacer({ minLength: 8 }), strip(per, 11, w), Spacer({ minLength: 6, maxHeight: 6 }), second(per.isPayday ? "Next " + short(per.next, ctx.locale) : sayDay(per.next, ctx.locale), 13, LEFT));
    if (f === "medium") return VStack(root, top(ctx, per, w, true));
    if (f === "extraWide") {
      const cw = (w - 32) / 2;
      return HStack({ ...root, align: "top", spacing: 32 },
        VStack({ align: "leading", spacing: 0, ...FULL }, top(ctx, per, cw, false), Spacer({ minLength: 16 }), facts(ctx, per, true)),
        VStack({ align: "leading", spacing: 0, ...FULL }, rows(ctx, per, inner - 32)));
    }
    if (f === "large") return VStack({ ...root, spacing: 16 }, top(ctx, per, w, false, false), rows(ctx, per, inner - topH(w, per) - 16 - 32));
    return VStack({ ...root, spacing: 16 }, top(ctx, per, w, false, false), facts(ctx, per), rows(ctx, per, inner - topH(w, per) - 16 - FACTS_H - 16 - 32));
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    circular: ctx => { const per = period(ctx); return Gauge({ value: per.i + 1, min: 0, max: per.len, valueLabel: per.isPayday ? "Pay" : String(per.n), label: "Payday", style: "circularCapacity" }); },
    rectangular: ctx => { const per = period(ctx); return VStack({ align: "leading", spacing: 0, maxWidth: "infinity", frameAlign: "leading" },
      Text("Payday", { font: 15, weight: "semibold", lineLimit: 1 }),
      Text(per.isPayday ? "Today" : sayDay(per.next, ctx.locale) + ", " + count(per.n, "day"), { font: 15, lineLimit: 1, minScale: 0.6 }),
      Progress({ value: per.i + 1, total: per.len })); },
    inline: ctx => { const per = period(ctx); return Text(per.isPayday ? "Payday today" : "Payday in " + count(per.n, "day"), { lineLimit: 1, minScale: 0.6 }); },
  },
};
