let n = 0;
const buy = (cat, amount, date = '2031-03-11') => ({ id: `p${(n += 1)}`, cat, amount, note: '', date, at: n });
const seed = (purchases, more) => ({ budgets: { '2031-02': 900 }, purchases, rollovers: { '2031-02': { to: 'keep' } }, settings: { payAsked: true }, ...more });
const insights = { hash: '#insights' };
const asPie = '#spendAs [data-as="pie"]';
const cat = (id, name) => ({ id, name, limit: null });
const fills = (t) => t.page.$$eval('.pie-slice', (els) => Object.fromEntries(els.map((e) => [e.dataset.slice, getComputedStyle(e.firstChild).fill])));

export default {
  async 'the pie shows each category\'s share, largest first'(t) {
    await t.open(seed([buy('gas', 20), buy('dining', 50), buy('dining', 10), buy('gas', 19.5), buy('fun', 0.5), buy('gas', 70, '2031-02-09')]), insights);
    await t.click(asPie);
    await t.see('#pieBig', '60% went to Dining');
    await t.see('#pieSub', '$60.00 of $100.00 spent in March so far');
    await t.see('#pieList', 'Dining$60.00 60% Gas$39.50 40% Fun$0.50 <1%');
    t.ok(await t.page.getAttribute('#pie svg', 'aria-label') === 'Spending in March so far: Dining 60%, Gas 40%, Fun <1%', 'the pie should describe itself');
    // Each slice covers its own share of the circle.
    const areas = await t.page.$$eval('.pie-slice path', (els) => els.map((e) => {
      const [, x0, y0, x1, y1, big] = e.getAttribute('d').match(/L([\d.]+) ([\d.]+)A[\d.]+ [\d.]+ 0 (?=[01])(?:[01]) 1 ([\d.]+) ([\d.]+)Z/) || [];
      const turn = (x, y) => (Math.atan2(y - 84, x - 84) / (2 * Math.PI) + 1.25) % 1;
      return Math.round((((turn(x1, y1) - turn(x0, y0)) % 1) + 1) % 1 * 1000) / 10;
    }));
    t.ok(JSON.stringify(areas) === '[60,39.5,0.5]', `slices should be 60, 39.5 and 0.5 percent, got ${areas}`);
    // The month before has its own pie, and a month ahead shows this one.
    await t.click('#prevMonth');
    await t.see('#pieBig', 'All of it went to Gas');
    await t.see('#pieSub', '$70.00 spent in February');
    await t.click('#nextMonth');
    await t.click('#nextMonth');
    await t.see('#pieSub', '$60.00 of $100.00 spent in March so far');
  },

  async 'tapping a slice or its row picks it, and again lets go'(t) {
    await t.open(seed([buy('groceries', 75), buy('gas', 25)]), insights);
    await t.click(asPie);
    const on = (id) => t.page.getAttribute(`.pie-row[data-slice="${id}"]`, 'aria-pressed');
    await t.click('.pie-slice[data-slice="gas"]');
    await t.see('#pieBig', '25% went to Gas');
    await t.see('#pieSub', '$25.00 of $100.00 spent in March so far');
    t.ok(await on('gas') === 'true' && await on('groceries') === 'false', 'the row of the picked slice should be pressed');
    await t.click('.pie-row[data-slice="groceries"]');
    await t.see('#pieBig', '75% went to Groceries');
    t.ok(await on('groceries') === 'true', 'the tapped row should be pressed');
    await t.click('.pie-row[data-slice="groceries"]');
    t.ok(await on('groceries') === 'false', 'a second tap should let go');
    // A mouse shows the category it is on, and leaving goes back to the largest.
    await t.page.hover('.pie-slice[data-slice="gas"]');
    await t.see('#pieBig', '25% went to Gas');
    await t.page.mouse.move(5, 5);
    await t.see('#pieBig', '75% went to Groceries');
    t.ok(!(await t.page.$('.has-pick, .pie-slice.is-on')), 'nothing should stand out once the mouse is gone');
  },

  async 'follows new purchases, and is gone with nothing spent'(t) {
    await t.open(seed([]), insights);
    await t.shown('#pieSection', false);
    await t.click('#addFab');
    await t.keys('8 00');
    await t.click('#padCats [data-cat="fun"]');
    await t.click('#padSave');
    await t.see('#pieBig', 'All of it went to Fun');
    await t.see('#pieList', 'Fun$8.00 100%');
    await t.click('#toastAction');
    await t.shown('#pieSection', false);
  },

  async 'a category keeps its color, and every category gets a slice'(t) {
    const categories = [cat('groceries', 'Groceries'), cat('dining', 'Dining'), cat('gas', 'Gas'), cat('shopping', 'Shopping'), cat('fun', 'Fun'), cat('other', 'Other'), cat('k', 'Kites'), cat('l', 'Lamps'), cat('m', 'Moss')];
    const all = categories.map((c, i) => buy(c.id, 90 - i * 5));
    await t.open(seed([...all, buy('k', 5, '2031-02-10'), buy('gas', 30, '2031-02-11')], { categories }), insights);
    const march = await fills(t);
    t.ok(Object.keys(march).length === 9, 'all nine categories should have a slice');
    t.ok(new Set(Object.values(march)).size === 8 && march.other === march.m, 'eight should differ, and the ninth should share the gray of Other');
    await t.click('#prevMonth');
    await t.see('#pieBig', '86% went to Gas');
    const feb = await fills(t);
    t.ok(feb.k === march.k && feb.gas === march.gas, 'a category should look the same in another month');
  },

  async 'hidden amounts stay hidden, and See all goes to the tips'(t) {
    const loan = (i) => ({ id: `e${i}`, name: `Kiln loan ${i}`, type: 'loan', payment: 40, balance: 900, apr: 9 + i, dueDay: 18 + i, start: '2031-01', recurring: true });
    await t.open(seed([buy('gas', 33.21), buy('fun', 11.07)], { expenses: [1, 2, 3, 4].map(loan) }));
    await t.click('#hideBtn');
    await t.click('#homeRecsMore');
    await t.shown('#screen-insights');
    await t.page.waitForFunction(() => { const y = document.querySelector('#recsTitle').getBoundingClientRect().top; return y > 0 && y < 60; });
    const text = await t.page.textContent('#pieSection');
    t.ok(!/33\.21|11\.07|44\.28/.test(text) && /75%/.test(text), `amounts should be hidden: ${text.replace(/\s+/g, ' ')}`);
  },
};
