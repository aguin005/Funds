// February ends with 2350 - 310 - 40 = 2000 left.
const seed = {
  budgets: { '2031-02': 2350 },
  expenses: [{ id: 'l', name: 'Lumen power', type: 'bill', payment: 310, dueDay: 24, start: '2031-02', recurring: true }],
  purchases: [{ id: 'p', amount: 40, cat: 'fun', date: '2031-02-08' }],
  goals: [{ id: 'g', name: 'Canoe', target: 5000, saved: 125 }],
  settings: { payAsked: true },
};

export default {
  async 'a first budget, then money added and subtracted for one month'(t) {
    await t.open(null);
    await t.page.fill('#setupBudget', '1,750');
    await t.click('#setupForm [type="submit"]');
    await t.see('#remaining', '$1,750.00');
    // 14 days left, counting today.
    await t.see('#perDay', '$125 a day for 14 days');
    await t.click('#editBudget');
    await t.click('#sheetPlus');
    await t.keys('9 0 00');
    await t.click('#padSave');
    await t.see('#budgetValue', '$1,840');
    await t.click('#editBudget');
    await t.click('#sheetMinus');
    await t.keys('4 0 00');
    await t.click('#padSave');
    await t.see('#toastText', 'Subtracted $40.00 from March');
    await t.see('#budgetValue', '$1,800');
    await t.click('#nextMonth');
    await t.see('#budgetValue', '$1,750');
    await t.click('#monthLabel');
    await t.see('#monthLabel .m-long', 'March 2031');
  },

  async 'Undo in the budget sheet brings its rows back, and keeps a setting picked since'(t) {
    await t.open({ ...seed, rollovers: { '2031-02': { to: 'keep' } }, adjustments: { '2031-03': [{ id: 'x', amount: 71, note: 'Gift' }] } });
    await t.click('#editBudget');
    await t.click('#adjList [data-adj]');
    await t.see('#budgetTotal', '$2,350.00');
    await t.click('#toastAction');
    await t.see('#adjList', /Gift/);
    await t.see('#budgetTotal', '$2,421.00');
    await t.click('#adjList [data-adj]');
    await t.click('#budgetDialog [data-close]');
    await t.click('[data-range="6M"]');
    await t.click('#toastAction');
    await t.saved((d) => [d.adjustments['2031-03'].length, d.settings.chartRange], [1, '6M']);
  },

  async 'carries last month over from the Home card, with Undo'(t) {
    await t.open(seed);
    await t.see('#leftoverCardTitle', 'February ended with $2,000.00 left');
    await t.click('#leftoverCarry');
    await t.see('#budgetValue', '$4,350');
    await t.see('#budgetFrom', '+$2,000 carried');
    await t.shown('#leftoverCard', false);
    await t.click('#toastAction');
    await t.see('#budgetValue', '$2,350');
    await t.shown('#leftoverCard');
  },

  async 'sends the leftover to a goal, then changes its mind'(t) {
    await t.open(seed);
    await t.click('#leftoverOptions');
    await t.click('[data-choice="goal:g"]');
    await t.see('#toastText', 'Added $2,000.00 to Canoe');
    await t.saved((d) => d.goals[0].saved, 2125);
    await t.click('#prevMonth');
    await t.see('#leftoverLine', 'Added $2,000.00 to Canoe');
    await t.click('#leftoverLine');
    await t.click('[data-choice="keep"]');
    await t.see('#remaining', '$2,000.00');
    await t.saved((d) => d.goals[0].saved, 125);
  },

  async 'carry over in Settings happens on its own from then on'(t) {
    await t.open(seed, { hash: '#settings' });
    await t.click('#rolloverSwitch');
    await t.see('#rolloverHelp', /^From March 2031 on/);
    await t.click('[data-tab="home"]');
    // February ended before the switch, so it is still asked about.
    await t.shown('#leftoverCard');
    await t.open({ ...seed, settings: { payAsked: true, rollover: 'carry', rolloverFrom: '2031-02' } });
    await t.shown('#leftoverCard', false);
    await t.see('#budgetValue', '$4,350');
    await t.click('[data-range="3M"]');
    await t.see('#delta', /left by May 2031/);
  },
};
