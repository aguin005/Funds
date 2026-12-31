// Time cards close on the 20th. Pay arrives on the 5th: April 5, 2031 is a Saturday.
const seed = (more) => ({
  budgets: { '2031-03': 1500 },
  paySchedule: { kind: 'monthly', days: [5], weekend: 'before', startBudget: false, ask: true },
  paychecks: { '2031-03-05': 735 },
  rollovers: { '2031-02': { to: 'keep' } },
  work: { rate: 17.5, close: 20, tax: null },
  ...more,
});

export default {
  async 'turns hours on and logs today'(t) {
    await t.open(seed({ work: null }), { hash: '#settings' });
    await t.click('#hoursSetting');
    await t.page.fill('[name="rate"]', '17.5');
    await t.page.fill('#workClose', '20');
    await t.see('#workCloseHint', /Feb 21 to Mar 20 are paid Fri, Apr 4/);
    await t.click('#workForm [type="submit"]');
    await t.see('#hoursSettingSub', '$17.50 an hour, time card closes on the 20th');
    await t.click('[data-tab="home"]');
    await t.click('#hoursLog');
    await t.keys('6 . 5');
    await t.see('#padHint', '$113.75 before taxes');
    await t.click('#padSave');
    await t.see('#toastText', 'Logged 6.5 h for Mar 18');
    await t.see('#hoursRows', /^Apr 4 Next paycheck6\.5 h so far, Feb 21 to Mar 20 \$113\.75before taxes/);
  },

  async 'fills in the calendar, refusing days that cannot be'(t) {
    await t.open(seed());
    await t.click('#hoursOpen');
    t.ok(await t.page.isDisabled('[data-day="2031-03-19"]'), 'tomorrow should not take hours');
    await t.click('[data-day="2031-03-10"]');
    await t.keys('2 5');
    await t.click('#padSave');
    await t.see('#padError', 'Enter the hours you worked that day, up to 24.');
    await t.keys('back back 8');
    await t.page.fill('#padDate', '2031-03-19');
    await t.keys('8');
    await t.click('#padSave');
    await t.see('#padError', 'That day has not happened yet.');
    await t.page.fill('#padDate', '2031-03-10');
    await t.keys('8');
    await t.click('#padSave');
    await t.see('#cardBig', '$140.00');
    await t.click('[data-day="2031-03-10"]');
    await t.click('#padDelete');
    await t.see('#cardBig', '$0.00');
    await t.click('#toastAction');
    await t.see('#cardBig', '$140.00');
    await t.click('#cardPrev');
    await t.see('#cardRange', 'Jan 21 to Feb 20');
    await t.see('#cardPaid', 'Payday Wed, Mar 5');
  },

  async 'works out take-home from a paycheck, or from a set percent'(t) {
    // 50 hours at 17.50 is 875, and 735 came in: 16% taken out.
    await t.open(seed({ hours: { '2031-02-03': 24, '2031-02-04': 24, '2031-02-05': 2, '2031-03-03': 10 } }));
    await t.see('#hoursRows', /\$147\.00take-home/);
    await t.click('#hoursOpen');
    await t.see('#cardTax', '16% taken out, learned from your Mar 5 paycheck.');
    await t.click('#hoursSettings');
    await t.page.fill('#workTax', '40');
    await t.click('#workForm [type="submit"]');
    await t.see('#hoursRows', /\$105\.00take-home/);
  },

  async 'on payday the hours become the estimate'(t) {
    await t.open(seed({ hours: { '2031-03-03': 10 }, work: { rate: 17.5, close: 20, tax: 12 } }), { now: '2031-04-04T09:00:00' });
    await t.see('#paydaySub', /Your 10 h come to about \$154\.00/);
    await t.see('#paydaySame', 'Use $154');
    await t.click('#paydaySame');
    await t.saved((d) => d.paychecks['2031-04-04'], 154);
    await t.see('#budgetValue', '$154.00');
    await t.click('[data-tab="settings"]');
    await t.click('#hoursSetting');
    await t.click('#workOff');
    await t.click('[data-tab="home"]');
    await t.shown('#hoursHome', false);
    await t.saved((d) => d.hours['2031-03-03'], 10);
  },
};
