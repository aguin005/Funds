const seed = { budgets: { '2031-03': 900 }, settings: { payAsked: true } };
const buy = { id: 'b', amount: 18.4, cat: 'gas', note: 'Harbor pump', date: '2031-03-11', at: 1 };

export default {
  async 'logs a purchase on the keypad with cents filling in'(t) {
    await t.open(seed);
    await t.click('#addFab');
    await t.click('#padTiles [data-cat="dining"]');
    await t.see('#padError', 'Type the amount first.');
    await t.saved((d) => d.purchases?.length || 0, 0);
    await t.keys('2 3 4 5');
    await t.see('#padError', '');
    await t.see('#padAmount', '$23.45');
    await t.page.fill('#padNote', 'Noodle cart');
    await t.click('#padTiles [data-cat="dining"]');
    await t.see('#toastText', 'Logged $23.45 for Dining');
    await t.see('#spentValue', '$23.45');
    await t.see('#remaining', '$876.55');
    await t.click('#spentRow');
    await t.see('#buyList', /Mar 18 Noodle cart.*Dining/);
  },

  async 'on a computer, Enter goes to the categories and logs there'(t) {
    await t.open({ ...seed, settings: { payAsked: true, lastCat: 'gas' } });
    await t.click('#addFab');
    await t.page.keyboard.press('Enter');
    await t.see('#padError', 'Type the amount first.');
    await t.page.keyboard.type('12');
    await t.page.keyboard.press('Enter');
    // On the one used last, and typing goes on from there.
    t.ok(await t.page.evaluate(() => document.activeElement.dataset.cat) === 'gas', 'Enter should go to Gas');
    await t.page.keyboard.type('50');
    await t.see('#padAmount', '$12.50');
    await t.saved((d) => d.purchases?.length || 0, 0);
    await t.page.keyboard.press('Enter');
    await t.see('#padLogged span', 'Logged $12.50 for Gas');
    await t.see('#toastText', 'Logged $12.50 for Gas');
    await t.shown('#padDialog', false);
    // Enter on a link at the bottom presses that link.
    await t.click('#addFab');
    await t.page.keyboard.type('700');
    await t.page.focus('#padToBill');
    await t.page.keyboard.press('Enter');
    await t.shown('#expenseDialog');
    await t.saved((d) => d.purchases.length, 1);
  },

  async 'keeps the picked date for the next purchase, with a way back to today'(t) {
    await t.open(seed);
    await t.click('#addFab');
    await t.page.fill('#padDate', '2031-03-09');
    await t.keys('6 00');
    await t.click('#padTiles [data-cat="groceries"]');
    await t.see('#toastText', 'Logged $6.00 for Groceries on Mar 9');
    await t.shown('#padDialog', false);
    await t.click('#addFab');
    t.ok(await t.page.inputValue('#padDate') === '2031-03-09', 'the date should be kept');
    await t.click('#padToday');
    t.ok(await t.page.inputValue('#padDate') === '2031-03-18', 'Use today should go back to today');
    await t.shown('#padToday', false);
  },

  async 'edits and removes a purchase'(t) {
    await t.open({ ...seed, purchases: [buy] }, { hash: '#spending' });
    await t.click('#buyList [data-action="edit"]');
    await t.see('#padAmount', '$18.40');
    await t.keys('7 2 5');
    await t.click('#padSave');
    await t.see('#buyList .amt-pill', '$7.25');
    await t.click('#buyList [data-action="edit"]');
    await t.click('#padDelete');
    await t.see('#toastText', 'Removed $7.25 for Harbor pump');
    await t.shown('#buyEmpty');
    await t.click('#toastAction');
    await t.saved((d) => d.purchases.map((p) => [p.amount, p.note]), [[7.25, 'Harbor pump']]);
  },

  async 'warns when a category passes its limit, and moves purchases when it goes'(t) {
    await t.open({ ...seed, purchases: [buy] }, { hash: '#spending' });
    await t.click('#addCat');
    await t.page.fill('#catForm [name="name"]', 'gas');
    await t.click('#catForm [type="submit"]');
    await t.see('#catError', 'There is already a category with that name.');
    await t.page.fill('#catForm [name="name"]', 'Plants');
    await t.click('#catForm [type="submit"]');
    await t.see('#catList', /Plants/);
    await t.click('[data-cat="gas"]');
    await t.page.fill('#catForm [name="limit"]', '15');
    await t.click('#catForm [type="submit"]');
    await t.see('[data-cat="gas"] .cat-amt', '$3.40 over');
    await t.click('[data-cat="gas"]');
    await t.click('#catDelete');
    await t.saved((d) => d.purchases[0].cat, 'other');
    await t.see('[data-cat="other"] .cat-amt', '$18.40');
    // Without Other, the first category takes the purchases, and the message names it.
    await t.click('[data-cat="other"]');
    await t.click('#catDelete');
    await t.see('#toastText', 'Removed Other. Its purchases moved to Groceries');
    await t.click('#catList li:last-child .cat-row');
    await t.click('#catDelete');
    await t.see('#toastText', 'Removed Plants. Its purchases moved to Groceries');
    await t.see('[data-cat="groceries"] .cat-amt', '$18.40');
  },
};
