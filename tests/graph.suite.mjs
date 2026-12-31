// The graph on Home stays still while a finger reads it, and nothing shows at its lower edge.
export const context = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

const bill = (id, name, payment, dueDay) => ({ id, name, type: 'bill', payment, dueDay, start: '2031-01', recurring: true });
const seed = () => ({
  budgets: { '2031-01': 2400 },
  paySchedule: { kind: 'monthly', days: [5], weekend: 'before', startBudget: true, ask: true },
  paychecks: { '2031-03-05': 2400 },
  rollovers: { '2031-02': { to: 'keep' } },
  settings: { payAsked: true },
  // Four things on March 9, with names too long for one line.
  expenses: [bill('a', 'Power, water, sewer and garbage pickup', 118, 9), bill('b', 'Phone plan for the whole family and the tablet', 45, 9), bill('c', 'Storage unit', 60, 9), bill('d', 'Rent', 820, 1)],
  paid: {},
  purchases: [{ id: 'p', cat: 'dining', amount: 23.4, note: 'Noodle bar', date: '2031-03-09', at: 1 }],
});
// Where things stand, from the top of the page.
const places = (t) => t.page.evaluate(() => JSON.stringify(['#remaining', '#chart', '#ranges', '#budgetValue'].map((s) => Math.round((document.querySelector(s).getBoundingClientRect().top + scrollY) * 10) / 10)));
const scrolled = (t) => t.page.evaluate(() => scrollY);
// A real finger, so the browser decides what scrolls.
async function finger(t) {
  const cdp = await t.page.context().newCDPSession(t.page);
  const send = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const box = await t.page.locator('#chart').boundingBox();
  const spot = (day, y = 150) => ({ x: box.x + 14 + (day / 29) * (box.width - 28), y: box.y + y });
  return { spot, down: (p) => send('touchStart', p), move: (p) => send('touchMove', p), up: () => send('touchEnd') };
}

export default {
  async 'nothing moves while a day with long names is read'(t) {
    for (const width of [320, 390, 1280]) {
      await t.page.setViewportSize({ width, height: 844 });
      await t.open(seed());
      const f = await finger(t);
      const [rest, hour] = [await places(t), await t.page.$eval('#sky', (e) => e.style.getPropertyValue('--p'))];
      await f.down(f.spot(4));
      await t.see('#remainingLabel', 'Left on Mar 9');
      await t.see('#heroDay', 'Power, water, sewer and garbage pickup −$118.00Phone plan for the whole family and the tablet −$45.00 and 2 more');
      const lines = await t.page.$$eval('#heroDay p', (els) => els.map((e) => [e.scrollWidth <= e.clientWidth, e.getBoundingClientRect().bottom <= document.querySelector('.hero-notes').getBoundingClientRect().bottom + 0.5]).flat());
      t.ok(lines.length === 4 && lines.every(Boolean), `both lines should fit at ${width}, got ${lines}`);
      for (let day = 4; day <= 29; day += 1) {
        await f.move(f.spot(day));
        const now = await places(t);
        t.ok(now === rest, `day ${day} at ${width} moved the page from ${rest} to ${now}`);
      }
      t.ok(await t.page.$eval('#sky', (e) => e.style.getPropertyValue('--p')) === hour, 'the sky should stay as it is');
      await f.up();
      await t.see('#remainingLabel', 'Left until payday, Apr 4');
      t.ok(await places(t) === rest, 'letting go should move nothing');
    }
  },

  async 'the graph stays in place from month to month'(t) {
    await t.open(seed());
    const top = () => t.page.$eval('#chart', (e) => Math.round(e.getBoundingClientRect().top));
    const now = await top();
    for (const way of ['#nextMonth', '#prevMonth', '#prevMonth', '#prevMonth']) {
      await t.click(way);
      await t.page.waitForTimeout(50);
      t.ok(Math.abs(await top() - now) <= 1, `the graph went from ${now} to ${await top()} after ${way}`);
    }
  },

  async 'a finger scrolls the page or reads the graph, never both'(t) {
    await t.open(seed());
    const f = await finger(t);
    // A finger that rests first reads, and then going up moves nothing.
    await f.down(f.spot(20, 200));
    await t.see('#remainingLabel', 'Left on Mar 25');
    for (let y = 185; y > 50; y -= 15) await f.move(f.spot(20, y));
    t.ok(await scrolled(t) === 0, 'the page should stay still while the graph is read');
    await t.see('#remainingLabel', 'Left on Mar 25');
    await f.up();
    await t.see('#remainingLabel', 'Left until payday, Apr 4');
    // Straight up, as when scrolling.
    await t.page.evaluate(() => { window.labels = []; new MutationObserver(() => labels.push(document.querySelector('#remainingLabel').textContent)).observe(document.querySelector('#remainingLabel'), { childList: true, characterData: true, subtree: true }); });
    await f.down(f.spot(20, 200));
    for (let y = 185; y > 50; y -= 15) await f.move(f.spot(20, y));
    await f.up();
    await t.page.waitForFunction(() => scrollY > 40);
    t.ok(!(await t.page.evaluate(() => labels.length)), 'scrolling should not change the number');
  },

  async 'the sky and the hills end behind the land'(t) {
    // Level with the land's edge, either one shows as a thin bright line under the ranges.
    for (const [width, height] of [[375, 667], [390, 844], [393, 852], [430, 932], [820, 1180]]) {
      await t.page.setViewportSize({ width, height });
      await t.open(seed());
      const under = (land) => t.page.waitForFunction((s) => document.querySelector(s).getBoundingClientRect().bottom - document.querySelector('#sky').getBoundingClientRect().bottom >= 1, land).catch(() => { throw new Error(`the sky should end behind ${land} at ${width}`); });
      await under('#chart');
      const deep = (sel) => t.page.$$eval(sel, (els) => els.map((e) => { const b = e.getBBox(); return b.y + b.height; }));
      const [hills, [land]] = [await deep('#chart .far'), await deep('#chart .ridge-land')];
      t.ok(hills.length === 3 && Math.max(...hills) < land - 10, `the hills should end behind the land, got ${hills} and ${land}`);
      await t.click('[data-tab="expenses"]');
      await under('.horizon-hills');
      const [a, b, front] = await deep('.horizon-hills path');
      t.ok(Math.max(a, b) < front - 10, `the hills at the horizon should end behind the land, got ${a}, ${b} and ${front}`);
    }
  },
};
