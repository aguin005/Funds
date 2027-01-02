// Logging a purchase with a tap on its category.
import { context, seed } from './helper-hands.mjs';

export { context };

export default {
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
