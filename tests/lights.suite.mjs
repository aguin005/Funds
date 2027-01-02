// Running down the lights to pay several bills.
import { bill, context, finger, seed, stored } from './helper-hands.mjs';

export { context };

// A card with a statement, a plan, a loan, savings and plain bills.
const lit = (more) => seed({
  expenses: [
    bill('w', 'Water', 'bill', 40, 19), bill('p', 'Desk plan', 'bnpl', 40, 20, { paymentsLeft: 5 }),
    bill('c', 'Blue card', 'credit', 90, 22, { balance: 1850, apr: 22, statements: { '2031-03': { balance: 600, paying: 150 } } }),
    bill('l', 'Student loan', 'loan', 180, 24, { balance: 6200, apr: 5 }), bill('s', 'Rainy day', 'savings', 200, 26, { balance: 3400, apy: 4 }),
    bill('r', 'Rent', 'housing', 420, 28), bill('n', 'Garden share', 'bill', 18, null),
  ],
  ...more,
});
// Where the unpaid lights are, top to bottom.
const lights = async (t) => {
  await t.page.waitForFunction(() => !document.querySelector('#list').getAnimations({ subtree: true }).some((x) => x.playState === 'running'));
  return t.page.$$eval('#list .item[data-swipe="bill"] .check[aria-pressed="false"]', (els) => els.map((e) => {
    const [b, li] = [e.getBoundingClientRect(), e.closest('.item')];
    return { id: li.dataset.id, month: li.dataset.month, amount: Number(li.querySelector('.amt-pill').textContent.replace(/[$,]/g, '')), x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }));
};
const clean = (t) => t.page.waitForFunction(() => !document.querySelector('.run, .is-out, .is-running'));
const same = (a, b) => { const sorted = (x) => JSON.stringify(x, (_, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v)); return sorted(JSON.parse(a)) === sorted(JSON.parse(b)); };

export default {
  async 'running down the lights pays every bill it passes'(t) {
    await t.open(lit(), { hash: '#expenses' });
    const [f, was] = [await finger(t), await stored(t)];
    await t.see('#owedBig', '$1,048.00');
    const [a, , c, d] = await lights(t);
    await f.down(a.x, a.y); await f.rest(220);
    await f.move(a.x, c.y);
    await t.see('#toastText', '3 bills, $230.00');
    await t.see('#owedBig', '$818.00');
    await t.see('#owedSub', 'still due, 4 bills this month');
    // Running back gives one back, and until the finger lifts nothing is saved.
    await f.move(a.x, c.y - 30);
    await t.see('#toastText', '2 bills, $80.00');
    await t.see('#owedBig', '$968.00');
    await f.move(a.x, d.y);
    await t.see('#toastText', '4 bills, $410.00');
    t.ok(await stored(t) === was, 'nothing should be saved yet');
    await f.up();
    await t.see('#toastText', '4 bills marked paid');
    await t.see('#owedBig', '$638.00');
    await clean(t);
    const run = await stored(t);
    await t.click('#toastAction');
    await t.see('#owedBig', '$1,048.00');
    t.ok(same(await stored(t), was), 'Undo should bring everything back');
    // The card follows its statement, the plan and the savings their own rules: as with a tap on each.
    await t.open(lit(), { hash: '#expenses' });
    for (const id of ['w', 'p', 'c', 'l']) { await t.click(`#list [data-id="${id}"] .check`); await t.page.waitForTimeout(400); }
    const [one, all] = [await stored(t), run].map((x) => { const { paid, expenses } = JSON.parse(x); return JSON.stringify({ paid: Object.entries(paid['2031-03']).sort(), expenses }); });
    t.ok(one === all, `both ways should save the same, got ${all} and ${one}`);
  },

  async 'the lights run upward too, and leave paid bills alone'(t) {
    await t.open(lit({ paid: { '2031-03': { p: true } }, settings: { payAsked: true, paidLast: false } }), { hash: '#expenses' });
    const f = await finger(t);
    const all = await lights(t);
    t.ok(all.map((l) => l.id).join() === 'w,c,l,s,r,n', `a paid bill has no light, got ${all.map((l) => l.id)}`);
    const [w, , l] = all;
    await f.down(l.x, l.y); await f.rest(220);
    await f.move(l.x, w.y - 40);
    await t.see('#toastText', '3 bills, $370.00');
    await f.up();
    await t.see('#toastText', '3 bills marked paid');
    await t.saved((d) => d.paid['2031-03'].p, true);
    await t.saved((d) => Object.keys(d.paid['2031-03']).sort(), ['c', 'l', 'p', 'w']);
    await clean(t);
    // Sorted another way, the lights are still in a row.
    await t.page.selectOption('#sortSelect', 'name');
    const [x, y] = await lights(t);
    await f.down(x.x, x.y); await f.rest(220); await f.move(x.x, y.y); await f.up();
    await t.see('#toastText', '2 bills marked paid');
  },

  async 'a run that goes back, or is broken off, pays nothing'(t) {
    await t.open(lit(), { hash: '#expenses' });
    const [f, was] = [await finger(t), await stored(t)];
    const [a, b, c] = await lights(t);
    const begin = async () => { await f.down(b.x, b.y); await f.rest(220); await f.move(b.x, c.y); await t.see('#toastText', /^2 bills/); };
    const nothing = async (what) => {
      await clean(t);
      await t.see('#owedBig', '$1,048.00');
      await t.see('#owedSub', 'still due, 7 bills this month');
      await t.page.waitForTimeout(450);
      t.ok(await stored(t) === was, `${what} should pay nothing`);
    };
    await begin(); await f.move(b.x, b.y); await t.see('#toastText', 'Let go to keep them'); await f.up();
    await nothing('going back');
    await begin(); await f.cancel();
    await nothing('a call');
    await begin(); await f.second(200, 700); await f.up();
    await nothing('a second finger');
    await begin(); await t.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await f.up();
    await nothing('the page drawn anew');
    await begin(); await t.page.setViewportSize({ width: 844, height: 390 }); await f.up();
    await nothing('a turned phone');
    await t.page.setViewportSize({ width: 390, height: 844 });
    // The top light has none above it.
    await f.down(a.x, a.y); await f.rest(220); await f.move(a.x, a.y - 60); await t.see('#toastText', 'Let go to keep them'); await f.up();
    await nothing('going up from the first one');
  },

  async 'before the rest, the page scrolls and the row swipes, and a tap is a tap'(t) {
    await t.open(lit(), { hash: '#expenses' });
    const f = await finger(t);
    const y = () => t.page.evaluate(() => Math.round(scrollY));
    await t.page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
    let [, , c] = await lights(t);
    await f.down(c.x, c.y); await f.move(c.x, c.y - 160); await f.up();
    await t.page.waitForTimeout(500);
    t.ok(await y() > 60, `the page should scroll, got ${await y()}`);
    await t.saved((d) => d.paid['2031-03'] || null, null);
    [, , c] = await lights(t);
    await f.down(c.x, c.y); await f.move(c.x + 190, c.y); await f.up();
    await t.see('#toastText', /^Blue card marked paid/);
    await t.saved((d) => Object.keys(d.paid['2031-03']), ['c']);
    await clean(t);
    // Held for a moment and let go in place.
    const [a] = await lights(t);
    await f.down(a.x, a.y); await f.rest(300); await f.up();
    await t.see('#toastText', 'Water marked paid');
    await t.saved((d) => Object.keys(d.paid['2031-03']).sort(), ['c', 'w']);
    await clean(t);
  },

  async 'at the edge of the screen the list scrolls along'(t) {
    const many = Array.from({ length: 30 }, (_, i) => bill(`b${i}`, `Bill ${i}`, 'bill', 10, 19 + (i % 9)));
    await t.page.setViewportSize({ width: 320, height: 568 });
    await t.open(seed({ expenses: many }), { hash: '#expenses' });
    const f = await finger(t);
    await t.page.evaluate(() => document.querySelector('#list .check').scrollIntoView({ block: 'center', behavior: 'instant' }));
    const [a] = await lights(t);
    await f.down(a.x, a.y); await f.rest(220);
    await f.move(a.x, 530);
    await t.page.waitForFunction(() => document.querySelectorAll('.is-out').length === 30, null, { timeout: 12000 });
    await t.see('#toastText', '30 bills, $300.00');
    // And back up at the top edge.
    await f.move(a.x, 20);
    await t.see('#toastText', 'Let go to keep them');
    await f.move(a.x, 400);
    await f.up();
    await t.see('#toastText', /^\d+ bills marked paid$/);
    await clean(t);
  },

  async 'a mouse runs down the lights too, and bills of another budget are paid in theirs'(t) {
    // Paid on Friday the 14th instead of Sunday the 16th, so a bill due on the 15th is still February's.
    const data = seed({
      paySchedule: { kind: 'monthly', days: [16], weekend: 'before', startBudget: true, ask: true },
      paychecks: { '2031-03-14': 2000 },
      expenses: [bill('a', 'Water', 'bill', 30, 20), bill('b', 'Power', 'bill', 50, 15), bill('c', 'Phone', 'bill', 20, 18)],
    });
    const at = { hash: '#expenses', now: '2031-03-14T10:00:00' };
    await t.open(data, at);
    const all = await lights(t);
    const mine = all.filter((l) => !l.month);
    const last = all.at(-1);
    const { mouse } = t.page;
    await mouse.move(all[0].x, all[0].y);
    await mouse.down();
    await mouse.move(all[0].x, all[0].y + 8);
    await mouse.move(last.x, last.y, { steps: 12 });
    await t.see('#toastText', `${all.length} bills, $${all.reduce((s, l) => s + l.amount, 0)}.00`);
    await t.see('#owedBig', '$0.00');
    t.ok(mine.length < all.length, `a bill of another budget should be here too, got ${JSON.stringify(all)}`);
    await mouse.up();
    await t.see('#toastText', `${all.length} bills marked paid`);
    await clean(t);
    const run = JSON.parse(await stored(t)).paid;
    await t.open(data, at);
    for (const { id, month } of all) { await t.click(`#list [data-id="${id}"]${month ? `[data-month="${month}"]` : ':not([data-month])'} .check`); await t.page.waitForTimeout(400); }
    const one = JSON.parse(await stored(t)).paid;
    const list = (paid) => Object.entries(paid).flatMap(([m, map]) => Object.keys(map).map((id) => `${m} ${id}`)).sort().join();
    t.ok(list(run) === list(one) && list(run).split(',').length === all.length, `both ways should pay the same, got ${list(run)} and ${list(one)}`);
  },

  async 'the run shows itself once, and pays nothing'(t) {
    await t.open(lit(), { hash: '#expenses', hints: true });
    const was = await stored(t);
    await t.page.waitForFunction(() => document.querySelector('#toast').matches('.show'), null, { timeout: 6000 });
    await t.see('#toastText', 'Hold a light, then run down the path to pay several bills');
    const at = () => t.page.$eval('.run b', (b) => { const r = b.getBoundingClientRect(); return r.y + r.height / 2; });
    const [first, second] = await t.page.$$eval('#list .check[aria-pressed="false"]', (els) => els.slice(0, 2).map((e) => { const r = e.getBoundingClientRect(); return r.y + r.height / 2; }));
    await t.page.waitForFunction((y) => { const r = document.querySelector('.run b')?.getBoundingClientRect(); return r && r.y + r.height / 2 > y; }, (first + second) / 2, { polling: 'raf' });
    t.ok(await at() <= second + 1, 'a light should run to the next one and no further');
    // A finger takes over right away.
    const f = await finger(t);
    const [a, b] = await t.page.$$eval('#list .check[aria-pressed="false"]', (els) => els.slice(0, 2).map((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
    await f.down(a.x, a.y);
    await f.rest(220);
    t.ok(await t.page.$$eval('.run', (els) => els.length) === 1, 'there should be one light, under the finger');
    await f.move(b.x, b.y);
    await t.see('#toastText', '2 bills, $80.00');
    await f.cancel();
    await clean(t);
    t.ok(await stored(t) === was, 'nothing should be paid');
    await t.page.reload();
    await t.page.waitForTimeout(3600);
    t.ok(!await t.page.evaluate(() => document.querySelector('#toast').matches('.show')), 'it should come only once');
  },
};
