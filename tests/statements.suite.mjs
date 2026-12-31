const card = { id: 'z', name: 'Zephyr Card', type: 'credit', payment: 135, dueDay: 26, balance: 1850, apr: 24, start: '2030-10', recurring: true };
const seed = (more, rest) => ({ budgets: { '2030-10': 2600 }, expenses: [{ ...card, ...more }], rollovers: { '2031-02': { to: 'keep' } }, settings: { payAsked: true }, ...rest });
const now = (balance, paying) => ({ statements: { '2031-03': { balance, paying } } });
const openStatement = async (t) => {
  await t.click('[data-id="z"] [data-action="edit"]');
  await t.click('#stmtBtn');
};
const bills = { hash: '#expenses' };

export default {
  async 'paying part of a statement shows what rolls over, for that month only'(t) {
    await t.open(seed(), bills);
    await t.click('[data-id="z"] [data-action="edit"]');
    await t.see('#stmtBox', 'Statement due Mar 26See if interest rolls over Add');
    await t.click('#stmtBtn');
    await t.click('#padSave');
    await t.see('#padError', 'Enter the balance on the statement.');
    await t.keys('5 00 00');
    // The usual payment is the starting point.
    await t.see('#stmtPaying', '$135.00');
    await t.see('#stmtResult', /^\$365\.00 rolls over ?About \$7\.30 in interest next month at 24% APR\./);
    await t.click('[data-stmt="paying"]');
    await t.keys('3 00 00');
    await t.see('#stmtResult', /^\$200\.00 rolls over ?About \$4\.00 in interest/);
    // A payment that was typed stays when the statement changes.
    await t.click('[data-stmt="balance"]');
    await t.keys('6 00 00');
    await t.see('#stmtPaying', '$300.00');
    await t.see('#stmtResult', /^\$300\.00 rolls over ?About \$6\.00/);
    await t.click('#padSave');
    await t.see('#toastText', 'Statement saved. $300.00 rolls over');
    await t.see('#stmtSub', 'Paying $300.00. $300.00 rolls over, about $6.00 in interest');
    await t.saved((d) => d.expenses[0].statements, { '2031-03': { balance: 600, paying: 300 } });
    // Saving the open form keeps it.
    await t.click('#expenseForm [type="submit"]');
    await t.see('[data-id="z"] .amt-pill', '$300.00');
    await t.see('[data-id="z"] .when', 'Mar 26');
    await t.see('[data-id="z"] .item-meta', '$300.00 rolls over');
    await t.see('#dueValue', '$300.00');
    await t.see('#remaining', '$2,300.00');
    await t.click('#nextMonth');
    await t.see('[data-id="z"] .amt-pill', '$135.00');
    await t.see('[data-id="z"] .when', 'Apr 26');
    await t.see('[data-id="z"] .item-meta', '$1,850 at 24%');
  },

  async 'Pay it all follows the statement, and is the choice next time too'(t) {
    await t.open(seed(), bills);
    await openStatement(t);
    await t.click('#payFull');
    await t.keys('4 8 2 1 5');
    await t.see('#stmtPaying', '$482.15');
    await t.see('#stmtResult', /^Nothing rolls over/);
    await t.page.keyboard.press('Enter');
    await t.see('#toastText', 'Statement saved. Nothing rolls over');
    await t.see('#stmtSub', 'Paying in full, nothing rolls over');
    await t.click('#expenseDialog [data-close]');
    await t.see('[data-id="z"] .when', 'Mar 26');
    await t.see('[data-id="z"] .item-meta', 'Full statement');
    await t.click('#nextMonth');
    await openStatement(t);
    await t.keys('9 0 00');
    await t.see('#stmtPaying', '$90.00');
    // The usual payment would cover all of this one, so it is no separate choice.
    await t.shown('#payUsual', false);
    await t.keys('00');
    await t.see('#stmtPaying', '$9,000.00');
    await t.click('#payUsual');
    await t.see('#stmtPaying', '$135.00');
    await t.click('[data-stmt="paying"]');
    await t.keys('0');
    await t.see('#stmtResult', /^\$9,000\.00 rolls over.*Skipping a payment usually adds a late fee\.$/);
  },

  async 'marking the card paid takes the chosen payment off, and follows later changes'(t) {
    await t.open(seed(now(1900, 300)), bills);
    await t.click('[data-id="z"] .check');
    // The statement is higher than the balance on file and has the interest in it: 1900 less 300.
    await t.see('#toastText', 'Zephyr Card marked paid. Balance $1,600.00');
    await openStatement(t);
    await t.click('#payFull');
    await t.click('#padSave');
    await t.see('#stmtSub', 'Paid in full, nothing rolls over');
    t.ok(await t.page.inputValue('[name="balance"]') === '0', 'the open form should show the new balance');
    await t.saved((d) => d.expenses[0].balance, 0);
    await t.click('#toastAction');
    await t.see('#stmtSub', /^Paid \$300\.00\. \$1,600\.00 rolls over/);
    t.ok(await t.page.inputValue('[name="balance"]') === '1600', 'Undo should bring the balance back in the form');
    await t.click('#stmtBtn');
    await t.click('#padDelete');
    await t.see('#toastText', 'Statement removed');
    // Back to the regular way: 1850 plus a month of 24% interest, less 135.
    await t.saved((d) => [d.expenses[0].balance, 'statements' in d.expenses[0]], [1752, false]);
    await t.click('#expenseDialog [data-close]');
    await t.click('[data-id="z"] .check');
    await t.saved((d) => d.expenses[0].balance, 1850);
  },

  async 'asks for a missing APR and saves it on the card'(t) {
    await t.open(seed({ apr: null }), bills);
    await openStatement(t);
    await t.keys('5 00 00');
    await t.see('#stmtResult', "$365.00 rolls overAdd the card's APR below to see the interest.");
    await t.page.fill('#stmtApr', '240');
    await t.click('#padSave');
    await t.see('#padError', 'APR should be between 0 and 100.');
    await t.page.fill('#stmtApr', '12');
    await t.see('#stmtResult', /About \$3\.65 in interest next month at 12% APR/);
    await t.click('#padSave');
    t.ok(await t.page.inputValue('[name="apr"]') === '12', 'the open form should show the new APR');
    await t.click('#expenseForm [type="submit"]');
    await t.saved((d) => d.expenses[0].apr, 12);
  },

  async 'tips ask for the statement, then offer to pay the rest'(t) {
    await t.open(seed(), { hash: '#insights' });
    await t.see('#recs [data-tip^="statement:"] h3', "Add Zephyr Card's statement");
    await t.click('#recs [data-tip^="statement:"] [data-tip-do]');
    await t.keys('5 00 00');
    await t.click('#padSave');
    await t.shown('#recs [data-tip^="statement:"]', false);
    const tip = '#recs [data-tip^="rolls-over-z"]';
    await t.see(`${tip} h3`, '$365.00 will roll over on Zephyr Card');
    await t.see(`${tip} p`, /^You are paying \$135\.00 of a \$500\.00 statement, so \$365\.00 rolls over and adds about \$7\.30 in interest next month\. You have \$2,465\.00 left after bills, enough to pay the rest by Mar 26 and avoid it\.$/);
    await t.click(`${tip} [data-tip-do]`);
    await t.see('#toastText', 'Paying the full $500.00 on Zephyr Card');
    await t.shown(tip, false);
    // A card paid in full costs no interest, so nothing asks to pay it down.
    await t.shown('#recs [data-tip^="payoff-z"]', false);
    await t.saved((d) => d.expenses[0].statements['2031-03'], { balance: 500, paying: 500 });
    await t.click('#toastAction');
    await t.shown(tip);
  },

  async 'the debt-free plan counts this month\'s chosen payment'(t) {
    await t.open(seed({ balance: 600, apr: 0, payment: 100 }), { hash: '#insights' });
    await t.see('#planBig', 'Debt-free by August 2031');
    await t.open(seed({ balance: 600, apr: 0, payment: 100, ...now(600, 400) }), { hash: '#insights' });
    await t.see('#planBig', 'Debt-free by May 2031');
    await t.open(seed({ balance: 600, apr: 0, payment: 100, ...now(600, 400) }, { paid: { '2031-03': { z: true } } }), { hash: '#insights' });
    // The 400 has already come off the 600 on file, so all of it is still ahead.
    await t.see('#planBig', 'Debt-free by September 2031');
  },

  async 'earlier statements stay on the card, and damaged ones are left out'(t) {
    const statements = { '2031-01': { balance: 640, paying: 640 }, '2031-02': { balance: 900, paying: 700 }, '2030-12': { balance: 'x', paying: 1 }, junk: { balance: 5, paying: 5 }, '2030-11': null };
    await t.open(seed({ statements }), bills);
    await t.click('[data-id="z"] [data-action="edit"]');
    await t.see('#stmtPast', 'Feb 2031$900.00$200.00 rolled overJan 2031$640.00Paid in full');
    await t.click('#stmtBtn');
    await t.see('#stmtResult', /^Will interest roll over\? ?\$200\.00 rolled over last time\./);
    await t.click('#padDialog [data-close]');
    await t.click('#expenseDialog [data-close]');
    await t.click('#prevMonth');
    await t.see('[data-id="z"] .amt-pill', '$700.00');
    await openStatement(t);
    await t.see('#stmtBalance', '$900.00');
    // A statement from an ended month is a record, so the balance on file stays.
    await t.click('#payFull');
    await t.click('#padSave');
    await t.saved((d) => [d.expenses[0].balance, Object.keys(d.expenses[0].statements)], [1850, ['2031-01', '2031-02']]);
    // Only cards have statements.
    await t.page.check('#expenseForm [name="type"][value="loan"]', { force: true });
    await t.shown('#stmtBox', false);
    await t.click('#expenseForm [type="submit"]');
    await t.saved((d) => 'statements' in d.expenses[0], false);
  },

  async 'a statement stays in its budget month when the due day crosses payday'(t) {
    const pay = { paySchedule: { kind: 'monthly', days: [5], startBudget: true } };
    await t.open(seed({ dueDay: 26, ...now(500, 300) }, pay), bills);
    await t.see('[data-id="z"] .when', 'Mar 26');
    await t.see('[data-id="z"] .item-meta', '$200.00 rolls over');
    await t.click('[data-id="z"] [data-action="edit"]');
    await t.page.fill('[name="dueDay"]', '2');
    await t.click('#expenseForm [type="submit"]');
    await t.see('[data-id="z"] .when', 'Apr 2');
    await t.see('[data-id="z"] .item-meta', '$200.00 rolls over');
    await t.saved((d) => d.expenses[0].statements, { '2031-04': { balance: 500, paying: 300 } });
  },
};
