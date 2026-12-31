// March 2031: the 14th is a Friday, the 16th a Sunday.
const monthly = (day, more) => ({ kind: 'monthly', days: [day], weekend: 'before', startBudget: true, ask: true, ...more });
const seed = (more) => ({ budgets: {}, paySchedule: monthly(14), rollovers: { '2031-02': { to: 'keep' } }, ...more });
const water = { id: 'w', name: 'Creek utility', type: 'bill', payment: 64, dueDay: 3, start: '2031-01', recurring: true };

export default {
  async 'a new user sets a pay schedule and enters the first paycheck'(t) {
    await t.open(null);
    await t.click('#setupPay');
    await t.page.check('[name="kind"][value="monthly"]', { force: true });
    await t.page.fill('[name="dayM"]', '14');
    await t.click('#payForm [type="submit"]');
    await t.see('#toastText', 'Pay schedule saved. March runs Mar 14 to Apr 13');
    await t.see('#paydayTitle', 'How much did you get paid on Mar 14?');
    await t.shown('#paydaySame', false);
    await t.click('#paydayEnter');
    await t.keys('2 0 8 7 00');
    await t.click('#padSave');
    await t.see('#budgetValue', '$2,087');
    await t.see('#budgetFrom', 'Paid Mar 14');
    await t.see('#remainingLabel', 'Left until payday, Apr 14');
    await t.shown('#paydayCard', false);
  },

  async 'the last paycheck is the estimate until Same is tapped'(t) {
    await t.open(seed({ paychecks: { '2031-02-14': 1930 } }));
    await t.see('#budgetFrom', 'Estimate, Mar 14');
    await t.see('#budgetValue', '$1,930');
    await t.see('#paydaySame', 'Same, $1,930');
    await t.click('#paydaySame');
    await t.saved((d) => d.paychecks['2031-03-14'], 1930);
    await t.see('#budgetFrom', 'Paid Mar 14');
    await t.click('#editBudget');
    await t.click('[data-check="2031-03-14"]');
    await t.click('#padDelete');
    await t.shown('#paydayCard');
  },

  async 'a weekend payday moves, and bills around it stay in their own month'(t) {
    const data = seed({ paySchedule: monthly(16), expenses: [water, { ...water, id: 'n', name: 'Net line', dueDay: 15 }] });
    await t.open(data, { now: '2031-03-14T09:00:00' });
    await t.see('#monthLabel .m-long', 'March 2031');
    t.ok(await t.page.getAttribute('#monthLabel', 'title') === 'Mar 14 to Apr 15', 'Sunday payday should move to Friday');
    // Due the 15th: still February's to pay, although March has started.
    await t.see('#upNext', /^Mar 15 Net line/);
    await t.click('#dueRow');
    await t.see('#list', /Net line.*February's budget/);
    await t.click('#list [data-month="2031-02"] .check');
    await t.saved((d) => Object.keys(d.paid['2031-03']), ['n']);
    await t.click('[data-id="w"] .check');
    await t.saved((d) => Object.keys(d.paid['2031-04']), ['w']);
  },

  async 'bills on the first and last day of a month with a moved payday, or on the 31st, show up'(t) {
    const net = (dueDay) => [{ ...water, name: 'Net line', dueDay }];
    // Paid on Friday the 14th: a bill due that day is still February's.
    await t.open(seed({ paySchedule: monthly(16), expenses: net(14) }), { now: '2031-03-14T09:00:00', hash: '#expenses' });
    await t.see('#list', /Net line.*February's budget/);
    // Paid on Monday the 17th: a bill due on the 16th is already March's.
    await t.open(seed({ paySchedule: monthly(16, { weekend: 'after' }), expenses: net(16) }), { now: '2031-03-16T09:00:00', hash: '#expenses' });
    await t.see('#list', /Net line.*March's budget/);
    await t.open({ budgets: { '2031-04': 900 }, expenses: net(31) }, { now: '2031-04-20T09:00:00' });
    await t.see('#upNext', /^Apr 30 Net line/);
  },

  async 'pay every 2 weeks adds up paychecks in calendar months'(t) {
    await t.open({ budgets: { '2031-03': 100 } });
    await t.click('#payAskSet');
    await t.page.check('[name="kind"][value="biweekly"]', { force: true });
    await t.page.fill('[name="anchor"]', '2031-03-07');
    await t.page.fill('#payForm [name="amount"]', '815');
    await t.shown('[name="startBudget"]', false);
    await t.click('#payForm [type="submit"]');
    await t.see('#toastText', 'Pay schedule saved');
    await t.see('#budgetValue', '$1,630');
    await t.see('#remainingLabel', 'Left to spend');
    await t.click('[data-tab="insights"]');
    await t.see('#payBody', /Paycheck 1, Mar 7 .*Paycheck 2, Mar 21 /);
  },
};
