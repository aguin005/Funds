// What a finger can do: walk from month to month, log with a tap, run down the lights.
export const context = { viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'no-preference' };

const bill = (id, name, type, payment, dueDay, more = {}) => ({ id, name, type, payment, dueDay, start: '2031-01', recurring: true, ...more });
const buy = (cat, amount, date) => ({ id: `${cat}${date}`, cat, amount, note: '', date, at: 1 });
const seed = (more) => ({
  budgets: { '2031-01': 2400 },
  expenses: [
    bill('c', 'Blue card', 'credit', 150, 24, { balance: 1850, apr: 22 }), bill('l', 'Student loan', 'loan', 180, 28, { balance: 6200, apr: 5 }),
    bill('s', 'Rainy day', 'savings', 200, 6, { balance: 3400, apy: 4 }), bill('r', 'Rent', 'housing', 820, 1),
  ],
  purchases: [buy('groceries', 120, '2031-03-04'), buy('gas', 90, '2031-03-15'), buy('groceries', 200, '2031-02-10')],
  paid: {},
  settings: { payAsked: true },
  ...more,
});

// One finger, in real touch events.
async function finger(t) {
  const cdp = await t.page.context().newCDPSession(t.page);
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  let at;
  const f = {
    down: (x, y) => { at = [x, y]; return send('touchStart', [at]); },
    async move(x, y, { steps = 10, wait = 12 } = {}) {
      const [x0, y0] = at;
      for (let i = 1; i <= steps; i += 1) {
        await send('touchMove', [[x0 + ((x - x0) * i) / steps, y0 + ((y - y0) * i) / steps]]);
        await t.page.waitForTimeout(wait);
      }
      at = [x, y];
    },
    rest: (ms) => t.page.waitForTimeout(ms),
    up: () => send('touchEnd', []),
    cancel: () => send('touchCancel', []),
    second: (x, y) => send('touchStart', [at, [x, y]]),
  };
  return f;
}
const month = '#monthLabel .m-short';
const walking = (t) => t.page.evaluate(() => document.documentElement.matches('.is-walking'));
const still = (t) => t.page.waitForFunction(() => !document.documentElement.matches('.is-walking') && !document.querySelector('.ridge-walk, .is-walked'));
const hour = (t) => t.page.$eval('#sky', (e) => Number(getComputedStyle(e).getPropertyValue('--p')));
const stored = (t) => t.page.evaluate(() => localStorage.getItem('funds:v1'));
const numberY = async (t) => { const b = await t.page.locator('#remaining').boundingBox(); return b.y + b.height / 2; };

export default {
  async 'pulling the number walks to the next month and back'(t) {
    await t.open(seed());
    const [f, y, was] = [await finger(t), await numberY(t), await stored(t)];
    await t.see('#remaining', '$840.00');
    await t.page.waitForTimeout(900); // the sky has reached its hour
    const dark = await hour(t);
    await f.down(340, y);
    await f.move(165, y);
    // Halfway stands payday, and the sun with it.
    t.ok(await hour(t) > dark + 0.1, `the sky should get brighter on the way, got ${await hour(t)} after ${dark}`);
    const seen = Number((await t.page.textContent('#remaining')).replace(/[$,]/g, ''));
    t.ok(seen > 840 && seen < 1050, `the number should be between both months, got ${seen}`);
    await f.move(90, y);
    await f.up();
    await t.see(month, 'Apr 2031');
    await still(t);
    await t.see('#remaining', '$1,050.00');
    await t.see('#delta', '$1,350.00 committed, 56% of budget');
    await t.page.waitForTimeout(800);
    t.ok(await hour(t) < 0.01, `a month to come should wait in the dark, got ${await hour(t)}`);
    await f.down(60, y);
    await f.move(300, y);
    await f.up();
    await t.see(month, 'Mar 2031');
    await still(t);
    await t.see('#remaining', '$840.00');
    t.ok(await stored(t) === was, 'walking should save nothing');
  },

  async 'a short pull, a turn around and a call coming in all stay in the month'(t) {
    await t.open(seed());
    const [f, y] = [await finger(t), await numberY(t)];
    const stays = async (what) => {
      await still(t);
      await t.see(month, 'Mar 2031');
      await t.see('#remaining', '$840.00');
      t.ok(await t.page.$eval('.hero-label-row', (e) => !e.style.opacity && !e.style.transform), `the words should be back after ${what}`);
    };
    await f.down(300, y); await f.move(255, y); await f.rest(120); await f.up();
    await stays('a short pull');
    await f.down(340, y); await f.move(90, y); await f.move(320, y); await f.rest(120); await f.up();
    await stays('a turn around');
    await f.down(340, y); await f.move(60, y); await f.cancel();
    await stays('a call');
    // The phone's own swipe back starts at the edge, and a second finger pulls nothing.
    await f.down(8, y); await f.move(260, y); await f.up();
    await stays('a swipe from the edge');
    await f.down(200, y); await f.second(300, y); await f.up();
    await stays('two fingers');
    // A finger that goes down the page scrolls it.
    await f.down(200, y); await f.move(190, y - 60); await f.move(120, y - 120);
    t.ok(!await walking(t), 'a scroll should not walk');
    await f.up();
    await stays('a scroll');
  },

  async 'the graph is still for reading'(t) {
    await t.open(seed());
    const f = await finger(t);
    const box = await t.page.locator('#chart').boundingBox();
    await f.down(60, box.y + 150);
    await f.move(330, box.y + 150, { steps: 24 });
    await t.see('#remainingLabel', /^Left on Mar 2\d/);
    t.ok(!await walking(t), 'reading should not walk');
    await f.up();
    await t.see(month, 'Mar 2031');
    await t.see('#remaining', '$840.00');
    // A finger that lands on moving land reads the month it comes to rest in.
    await t.page.tap('#nextMonth');
    await f.down(200, box.y + 150);
    await f.move(215, box.y + 150, { steps: 4 });
    t.ok(await t.page.evaluate(() => !document.querySelector('#heroHead').matches('.is-reading')), 'moving land should not be read');
    await still(t);
    await f.move(290, box.y + 150, { steps: 8 });
    await t.see('#remainingLabel', /^Left on Apr \d+/);
    await f.up();
    await t.see('#remaining', '$1,050.00');
  },

  async 'the arrows walk too, as fast as they are tapped'(t) {
    await t.open(seed());
    for (let i = 0; i < 5; i += 1) await t.click('#nextMonth');
    await t.see(month, 'Aug 2031');
    await still(t);
    await t.click('#prevMonth');
    await t.page.waitForTimeout(80);
    t.ok(await walking(t), 'an arrow should walk');
    // Whatever else is tapped finds the month it was heading for.
    await t.click('[data-tab="expenses"]');
    await t.see(month, 'Jul 2031');
    await still(t);
    await t.click('[data-tab="home"]');
    await t.click('#monthLabel');
    await t.see(month, 'Mar 2031');
    // Keys work as before.
    await t.page.focus('#nextMonth');
    await t.page.keyboard.press('Enter');
    await t.see(month, 'Apr 2031');
    await still(t);
  },

  async 'the longer ranges, the other tabs and Reduce Motion keep the plain swipe'(t) {
    await t.open(seed({ settings: { payAsked: true, chartRange: '3M' } }));
    const [f, y] = [await finger(t), await numberY(t)];
    const swipe = async (at, want) => {
      await f.down(330, at); await f.move(200, at);
      t.ok(!await walking(t), 'this swipe should not walk');
      await f.up();
      await t.see(month, want);
    };
    await swipe(y, 'Apr 2031');
    await t.click('[data-tab="expenses"]');
    await swipe(40, 'May 2031');
    await t.click('[data-tab="home"]');
    await t.click('#ranges [data-range="1M"]');
    await t.page.emulateMedia({ reducedMotion: 'reduce' });
    await swipe(y, 'Jun 2031');
  },

  async 'every pay schedule walks over its own payday'(t) {
    const pay = (schedule) => seed({ paySchedule: { startBudget: true, ask: true, ...schedule } });
    const cases = [
      [pay({ kind: 'monthly', days: [12], weekend: 'before' }), /^Left until payday, Apr 11$/, /^Left until payday, May 12$/],
      [pay({ kind: 'monthly', days: [12], weekend: 'after' }), /^Left until payday, Apr 14$/, /^Left until payday, May 12$/],
      [pay({ kind: 'monthly', days: [31], weekend: null }), /^Left until payday, Mar 31$/, /^Left until payday, Apr 30$/],
      [pay({ kind: 'semimonthly', days: [3, 18], weekend: 'before' }), /^Left /, /^Left /],
      [pay({ kind: 'biweekly', anchor: '2031-03-07' }), /^Left /, /^Left /],
      [pay({ kind: 'weekly', anchor: '2031-03-07' }), /^Left /, /^Left /],
    ];
    for (const [data, here, next] of cases) {
      await t.open(data);
      const [f, y] = [await finger(t), await numberY(t)];
      await t.see('#remainingLabel', here);
      await f.down(340, y); await f.move(90, y); await f.up();
      await still(t);
      await t.see('#remainingLabel', next);
      const walked = await t.page.$eval('#chart', (e) => e.innerHTML);
      const number = await t.page.textContent('#remaining');
      await t.page.emulateMedia({ reducedMotion: 'reduce' });
      await t.click('#prevMonth');
      await t.click('#nextMonth');
      t.ok(await t.page.$eval('#chart', (e) => e.innerHTML) === walked && await t.page.textContent('#remaining') === number, 'a walked month should look like one opened with a tap');
      await t.page.emulateMedia({ reducedMotion: 'no-preference' });
    }
  },

  async 'hidden amounts, a month over budget and a month without one'(t) {
    await t.open(seed({ budgets: { '2031-01': 2400, '2031-04': 900 } }));
    const [f, y] = [await finger(t), await numberY(t)];
    await t.click('#hideBtn');
    const rest = await t.page.textContent('#remaining');
    await f.down(340, y); await f.move(160, y);
    t.ok(await t.page.textContent('#remaining') === rest && !/\d/.test(rest), 'a hidden number should stay hidden on the way');
    await f.move(90, y); await f.up();
    await still(t);
    await t.see('#remainingLabel', 'Over budget by');
    await t.click('#hideBtn');
    await t.see('#remaining', '$450.00');
    t.ok(await t.page.$eval('#remaining', (e) => e.matches('.is-negative')), 'a month over budget should be marked');
    await f.down(60, y); await f.move(300, y); await f.up();
    await still(t);
    await t.see('#remaining', '$840.00');
    t.ok(!await t.page.$eval('#remaining', (e) => e.matches('.is-negative')), 'the mark should go');
    // Nothing is known about these months, and years away there is still a next one.
    await t.open(null);
    const lower = await numberY(t); // the first questions stand above it
    await f.down(340, lower); await f.move(90, lower); await f.up();
    await t.see(month, 'Apr 2031');
    await still(t);
    await t.see('#remaining', '$0.00');
  },

  async 'the phone is turned in the middle of a walk'(t) {
    await t.open(seed());
    const [f, y] = [await finger(t), await numberY(t)];
    await f.down(340, y); await f.move(200, y);
    t.ok(await walking(t), 'it should be on its way');
    await t.page.setViewportSize({ width: 844, height: 390 });
    await still(t);
    await f.up();
    await t.see(month, 'Mar 2031');
    await t.see('#remaining', '$840.00');
    const [w, drawn] = await t.page.$eval('#chart svg', (s) => [s.getBoundingClientRect().width, s.viewBox.baseVal.width]);
    t.ok(Math.abs(w - drawn) < 1, `the land should fit the new screen, got ${drawn} for ${w}`);
  },

  async 'a tap on a category logs the amount, and the sheet waits for the next one'(t) {
    const categories = [{ id: 'groceries', name: 'Groceries', limit: 250 }, { id: 'dining', name: 'Dining', limit: 20 }, { id: 'gas', name: 'Gas', limit: null }];
    await t.open(seed({ categories }));
    const label = (cat) => t.page.getAttribute(`#padTiles [data-cat="${cat}"]`, 'aria-label');
    const was = await t.page.evaluate(() => JSON.parse(localStorage.getItem('funds:v1')).purchases);
    await t.page.tap('#addFab');
    // 120 of 250 is spent on groceries, and the amount being typed counts at once.
    t.ok(await label('groceries') === 'Log for Groceries, $130 left', `got ${await label('groceries')}`);
    await t.keys('2 5 5 0');
    t.ok(await label('groceries') === 'Log for Groceries, $104 left' && await label('dining') === 'Log for Dining, $5.50 over', `got ${await label('groceries')} and ${await label('dining')}`);
    await t.page.fill('#padNote', 'Noodle cart');
    await t.page.tap('#padTiles [data-cat="dining"]');
    await t.see('#padLogged span', 'Logged $25.50 for Dining');
    await t.see('#padAmount', '$0.00');
    // Saved already, in case the phone is put away now.
    await t.saved((d) => { const p = d.purchases.at(-1); return [d.purchases.length, p.amount, p.cat, p.note, p.date]; }, [4, 25.5, 'dining', 'Noodle cart', '2031-03-18']);
    t.ok(await t.page.inputValue('#padNote') === '', 'the note belongs to the first purchase');
    // The next digit keeps the sheet open.
    await t.keys('3 1 00');
    await t.page.waitForTimeout(2000);
    await t.shown('#padDialog');
    await t.page.tap('#padTiles [data-cat="groceries"]');
    await t.see('#padLogged span', 'Logged $31.00 for Groceries');
    await t.shown('#padDialog', false);
    await t.see('#toastText', 'Logged 2 purchases, $56.50');
    await t.see('#spentValue', '$266.50');
    await t.page.click('#toastAction');
    await t.see('#spentValue', '$210.00');
    await t.saved((d) => d.purchases, was);
  },

  async 'Undo in the sheet takes back the last one and gives its amount back'(t) {
    await t.open(seed());
    await t.page.tap('#addFab');
    await t.page.fill('#padDate', '2031-03-09');
    await t.keys('1 2 5 0');
    await t.page.tap('#padTiles [data-cat="gas"]');
    await t.keys('8 00');
    await t.page.fill('#padNote', 'Socks');
    await t.page.tap('#padTiles [data-cat="fun"]');
    await t.see('#padLogged span', 'Logged $8.00 for Fun on Mar 9');
    await t.page.tap('#padUndo');
    await t.saved((d) => d.purchases.map((p) => p.amount), [120, 90, 200, 12.5]);
    await t.see('#padAmount', '$8.00');
    t.ok(await t.page.inputValue('#padNote') === 'Socks' && await t.page.inputValue('#padDate') === '2031-03-09', 'the note and the date should be back');
    await t.shown('#padLogged', false);
    // Given back, it waits for the right category, or for nothing at all.
    await t.page.waitForTimeout(2000);
    await t.shown('#padDialog');
    await t.click('#padDialog [data-close]');
    await t.see('#toastText', 'Logged $12.50 for Gas on Mar 9');
    await t.click('#toastAction');
    await t.saved((d) => d.purchases.length, 3);
  },

  async 'a double tap logs once, and nothing is logged for zero'(t) {
    await t.open(seed());
    await t.page.tap('#addFab');
    await t.page.tap('#padTiles [data-cat="gas"]');
    await t.see('#padError', 'Type the amount first.');
    await t.keys('00 0');
    await t.page.tap('#padTiles [data-cat="gas"]');
    await t.see('#padError', 'Type the amount first.');
    await t.keys('5 00');
    await t.page.tap('#padTiles [data-cat="gas"]');
    await t.page.tap('#padTiles [data-cat="gas"]');
    t.ok(await t.page.textContent('#padError') === '', 'the second tap should say nothing');
    await t.shown('#padDialog', false);
    await t.saved((d) => d.purchases.length, 4);
    await t.see('#toastText', 'Logged $5.00 for Gas');
    // A sheet closed without a tap logs nothing.
    await t.page.tap('#addFab');
    await t.keys('7 00');
    await t.click('#padDialog [data-close]');
    await t.shown('#padDialog', false);
    await t.saved((d) => d.purchases.length, 4);
  },

  async 'fourteen categories and long names fit the smallest phone'(t) {
    await t.page.setViewportSize({ width: 320, height: 568 });
    const names = ['Groceries', 'Dining', 'Gas', 'Shopping', 'Fun', 'Presents for everybody', 'Pharmacy', 'Kids', 'Pets', 'Books', 'Coffee', 'Garden', 'Travel', 'Other'];
    for (const n of [7, 14]) {
      const categories = names.slice(-n).map((name, i) => ({ id: name === 'Other' ? 'other' : `c${i}`, name, limit: i % 2 ? 40 : null }));
      await t.open(seed({ categories, purchases: [], settings: { payAsked: true, lastCat: 'other' } }));
      await t.page.tap('#addFab');
      await t.page.waitForFunction(() => !document.querySelector('#padDialog').getAnimations().length);
      const fit = await t.page.evaluate(() => {
        const box = (e) => e.getBoundingClientRect();
        const [sheet, keys, last] = [document.querySelector('#padDialog'), box(document.querySelector('#keypad')), box(document.querySelector('#padTiles [data-cat="other"]'))];
        return { scroll: sheet.scrollHeight - sheet.clientHeight, wide: sheet.scrollWidth - sheet.clientWidth, keys: keys.top >= 0 && keys.bottom <= innerHeight, last: last.left >= 0 && last.right <= innerWidth && last.bottom <= innerHeight, high: last.height };
      });
      t.ok(fit.scroll <= 0 && fit.wide <= 0 && fit.keys && fit.last && fit.high >= 44, `${n} categories should fit, got ${JSON.stringify(fit)}`);
      await t.keys('4 00');
      await t.page.tap('#padTiles [data-cat="other"]');
      await t.saved((d) => d.purchases.map((p) => p.cat), ['other']);
    }
  },

  async 'hidden amounts and a currency without cents on the tiles'(t) {
    await t.open(seed({ settings: { payAsked: true, currency: 'JPY' }, categories: [{ id: 'gas', name: 'Gas', limit: 200 }, { id: 'other', name: 'Other', limit: null }] }));
    await t.page.tap('#addFab');
    await t.keys('5 0');
    await t.see('#padAmount', '¥50');
    await t.see('#padTiles [data-cat="gas"] small', '¥60 left');
    await t.click('#padDialog [data-close]');
    await t.click('#hideBtn');
    await t.page.tap('#addFab');
    await t.keys('5 0');
    t.ok(!/\d/.test(await t.page.textContent('#padTiles')), `tiles should tell nothing, got ${await t.page.textContent('#padTiles')}`);
    await t.page.tap('#padTiles [data-cat="gas"]');
    await t.shown('#padLogged');
    t.ok(!/\d/.test(await t.page.textContent('#padLogged span')), 'neither should the line');
  },

  async 'a purchase keeps its form for editing'(t) {
    await t.open(seed(), { hash: '#spending' });
    await t.click('#buyList [data-id="gas2031-03-15"] [data-action="edit"]');
    await t.shown('#padTiles', false);
    await t.click('#padCats [data-cat="fun"]');
    await t.see('#padSave', 'Save');
    await t.keys('7 00');
    await t.click('#padSave');
    await t.see('#toastText', 'Purchase saved');
    await t.saved((d) => d.purchases.find((p) => p.date === '2031-03-15'), { id: 'gas2031-03-15', cat: 'fun', amount: 7, note: '', date: '2031-03-15', at: 1 });
  },
};
