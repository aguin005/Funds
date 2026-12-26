const debt = (id, name, balance, apr, payment) => ({ id, name, type: 'loan', balance, apr, payment, dueDay: 27, start: '2031-03', recurring: true });
const stash = { id: 's', name: 'Acorn savings', type: 'savings', balance: 3000, apy: 0, payment: 50, dueDay: 25, start: '2031-03', recurring: true };
const seed = (more) => ({ budgets: { '2031-03': 4000 }, settings: { payAsked: true }, ...more });

export default {
  async 'the debt-free month moves with extra money'(t) {
    await t.open(seed({ expenses: [debt('a', 'Kiln loan', 600, 0, 100)] }), { hash: '#insights' });
    await t.see('#planBig', 'Debt-free by August 2031');
    await t.page.fill('#planExtra', '100');
    await t.page.press('#planExtra', 'Tab');
    await t.see('#planBig', 'Debt-free by May 2031');
    await t.see('#planSave', /and 3 months compared/);
    await t.saved((d) => d.settings.planExtra, 100);
  },

  async 'the payoff order follows the strategy in Settings'(t) {
    await t.open(seed({ expenses: [debt('a', 'Kiln loan', 900, 5, 80), debt('b', 'Attic loan', 2500, 22, 90)] }), { hash: '#insights' });
    await t.see('#planOrder .is-target .po-name', /^Attic loan.*highest APR/);
    await t.click('[data-tab="settings"]');
    await t.page.check('[value="snowball"]', { force: true });
    await t.click('[data-tab="insights"]');
    await t.see('#planOrder .is-target .po-name', /^Kiln loan.*smallest balance/);
  },

  async 'net worth, spending trend and a new goal that follows savings'(t) {
    const purchases = [{ id: 'x', amount: 40, cat: 'gas', date: '2031-02-10' }, { id: 'y', amount: 60, cat: 'gas', date: '2031-03-08' }];
    await t.open(seed({ expenses: [stash, debt('a', 'Kiln loan', 600, 0, 100)], purchases }), { hash: '#insights' });
    await t.see('#worthBig', '$2,400.00');
    await t.see('#worthSub', /^\$3,000\.00 saved, \$600\.00 owed\./);
    await t.see('#trendBig', /Spending up 50% from February/);
    await t.click('#goalAdd');
    await t.page.fill('#goalForm [name="name"]', 'Telescope');
    await t.page.fill('[name="target"]', '4,200');
    await t.page.fill('[name="by"]', '2031-09');
    await t.shown('#goalSavedField', false);
    await t.click('#goalForm [type="submit"]');
    // 1200 to go over six months.
    await t.see('#goalList', /\$3,000\.00 of \$4,200\.00.*Save \$200\.00 a month.*Following Acorn savings/);
  },

  async 'a tip opens the bill it is about, and can be hidden and shown again'(t) {
    await t.open(seed({ expenses: [debt('a', 'Kiln loan', 5000, 36, 90)] }), { hash: '#insights' });
    const tip = '#recs [data-tip^="growing-a"]';
    await t.see(`${tip} h3`, 'Kiln loan is growing');
    await t.click(`${tip} [data-tip-do]`);
    t.ok(await t.page.inputValue('#expenseForm [name="name"]') === 'Kiln loan', 'the tip should open its bill');
    await t.click('#expenseDialog [data-close]');
    await t.click(`${tip} [data-tip-hide]`);
    await t.shown(tip, false);
    await t.click('#recsHidden');
    await t.shown(tip);
  },
};
