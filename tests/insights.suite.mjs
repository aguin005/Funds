const debt = (id, name, balance, apr, payment) => ({ id, name, type: 'loan', balance, apr, payment, dueDay: 27, start: '2031-03', recurring: true });
const stash = { id: 's', name: 'Acorn savings', type: 'savings', balance: 3000, apy: 0, payment: 50, dueDay: 25, start: '2031-03', recurring: true };
const payday = { kind: 'monthly', days: [14], weekend: 'before', startBudget: true, ask: false };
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

  async 'a removed card leaves the plan at once, also when it is due before payday'(t) {
    const cards = [{ ...debt('a', 'Kiln loan', 600, 0, 100), start: '2031-01' }, { ...debt('b', 'Attic loan', 900, 0, 100), start: '2031-01', dueDay: 3 }];
    await t.open(seed({ expenses: cards }), { hash: '#insights' });
    await t.see('#planSub', /across 2 debts/);
    const remove = async () => {
      await t.click('[data-tab="expenses"]');
      await t.click('[data-id="b"] [data-action="edit"]');
      await t.click('#removeBtn');
      await t.see('#planSub', /^\$600\.00 across 1 debt,/);
      await t.see('#worthSub', /\$600\.00 owed/);
    };
    await remove();
    // Paid on the 14th, so the bill due on the 3rd is April's when it goes in March.
    await t.open(seed({ expenses: cards, paySchedule: payday, rollovers: { '2031-02': { to: 'keep' } } }), { hash: '#insights' });
    await remove();
  },

  async 'pay later plans and yearly bills due before payday count from their own month'(t) {
    const sofa = { id: 'k', name: 'Klarna sofa', type: 'bnpl', payment: 40, dueDay: 4, start: '2031-02', paymentsLeft: 3, recurring: true };
    const site = { id: 'y', name: 'Web address', type: 'subscription', billing: 'yearly', renewMonth: 5, payment: 60, dueDay: 4, start: '2030-05', recurring: true };
    const data = seed({ expenses: [sofa, site], paySchedule: payday, rollovers: { '2031-02': { to: 'keep' }, '2031-04': { to: 'keep' } } });
    await t.open(data, { hash: '#insights' });
    // The payment on April 4 comes from March's paycheck, and is the last.
    await t.see('#recs', /Klarna sofa ends this month/);
    await t.see('#recs', /Web address renews next month.*on May 4/);
    await t.see('#worthSub', /\$80\.00 owed/);
    await t.click('[data-tab="expenses"]');
    await t.click('[data-id="k"] .check');
    await t.see('#worthSub', /\$40\.00 owed/);
    await t.open(data, { now: '2031-05-20T10:00:00', hash: '#expenses' });
    await t.click('[data-action="toggle-yearly"]');
    await t.click('[data-id="y"] [data-action="edit"]');
    await t.see('#expenseDetail', /^Renews in May 2032 on the 4th/);
  },

  async 'last year\'s Roth IRA tip ends with the tax deadline, also in a month that starts on payday'(t) {
    const roth = { id: 'r', name: 'Roth IRA', type: 'roth', payment: 50, dueDay: 20, start: '2031-01', recurring: true };
    const data = seed({ expenses: [roth], paySchedule: { ...payday, days: [10] }, rollovers: { '2031-03': { to: 'keep' } } });
    await t.open(data, { now: '2031-04-14T10:00:00', hash: '#insights' });
    await t.see('#recs', /There is still time for 2030/);
    // April's budget still runs on May 3.
    await t.open(data, { now: '2031-05-03T10:00:00', hash: '#insights' });
    await t.see('#recs', /Max out Roth IRA/);
    t.ok(!/still time for 2030/.test(await t.page.textContent('#recs')), 'the deadline has passed');
  },

  async 'a goal counts the next transfer, and keeps its money when its account is removed'(t) {
    const data = seed({ expenses: [{ ...stash, start: '2031-01' }], goals: [{ id: 'g', name: 'Telescope', target: 3100, savingsId: 's', saved: null }] });
    await t.open(data, { hash: '#expenses' });
    // 50 now and 50 in April.
    await t.see('#goalList', /get there in April 2031/);
    await t.click('[data-id="s"] .check');
    await t.see('#goalList', /\$3,050\.00 of \$3,100\.00.*get there in April 2031/);
    await t.click('[data-id="s"] [data-action="edit"]');
    await t.click('#removeBtn');
    await t.see('#goalList', /\$3,050\.00 of \$3,100\.00 \$50\.00 to go\. Add a date to see how much to save each month\.$/);
    await t.saved((d) => [d.goals[0].savingsId, d.goals[0].saved], [null, 3050]);
    // An account that was only added this month goes for good.
    await t.open({ ...data, expenses: [stash] }, { hash: '#expenses' });
    await t.click('[data-id="s"] [data-action="edit"]');
    await t.click('#removeBtn');
    await t.see('#goalList', /\$3,000\.00 of \$3,100\.00/);
    await t.click('#toastAction');
    await t.see('#goalList', /Following Acorn savings/);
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
