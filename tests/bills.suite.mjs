const card = { id: 'z', name: 'Zephyr Card', type: 'credit', payment: 135, dueDay: 26, balance: 1850, apr: 18, start: '2031-01', recurring: true };
const flat = { id: 'f', name: 'Maple flat', type: 'housing', payment: 912, dueDay: 22, start: '2031-01', recurring: true };
const seed = { budgets: { '2031-01': 2600 }, expenses: [card, flat], rollovers: { '2031-02': { to: 'keep' } }, settings: { payAsked: true } };

export default {
  async 'adds a pay later plan that runs out after its last payment'(t) {
    await t.open(seed, { hash: '#expenses' });
    await t.click('#addFab');
    await t.click('#expenseForm [type="submit"]');
    await t.see('#formError', 'Give this bill a name.');
    await t.page.fill('#expenseForm [name="name"]', 'Klarna sofa');
    t.ok(await t.page.isChecked('[name="type"][value="bnpl"]'), 'a known name should pick Pay later');
    await t.page.fill('[name="payment"]', '41.25');
    await t.page.fill('[name="dueDay"]', '29');
    await t.page.fill('[name="paymentsLeft"]', '2');
    await t.click('#expenseForm [type="submit"]');
    await t.see('#toastText', 'Added Klarna sofa');
    await t.see('#list', /Klarna sofa.*2 payments left/);
    await t.see('#countValue', '3');
    await t.click('#nextMonth');
    await t.see('#list', /Klarna sofa.*Last payment/);
    await t.click('#nextMonth');
    await t.see('#countValue', '2');
  },

  async 'marking a card paid lowers its balance, and Undo restores it'(t) {
    await t.open(seed, { hash: '#expenses' });
    await t.click('[data-id="z"] .check');
    // 1850 plus a month of 18% interest, less the 135 payment.
    await t.see('#toastText', 'Zephyr Card marked paid. Balance $1,742.75');
    await t.saved((d) => [d.expenses[0].balance, Object.keys(d.paid['2031-03'])], [1742.75, ['z']]);
    await t.see('#dueValue', '$912.00');
    await t.see('#paidValue', '1 bill');
    await t.click('#toastAction');
    await t.see('#dueValue', '$1,047');
    await t.saved((d) => [d.expenses[0].balance, d.paid['2031-03']?.z ?? null], [1850, null]);
  },

  async 'takes a decimal comma, and going back closes the sheet'(t) {
    await t.open(seed);
    await t.click('[data-tab="expenses"]');
    for (const [typed, shown] of [['12,50', '$12.50'], ['1.234,5', '$1,234.50'], ['1,234', '$1,234.00'], ['1,234.50', '$1,234.50'], ['1,234,567', '$1,234,567.00']]) {
      await t.click('[data-id="f"] [data-action="edit"]');
      await t.page.fill('[name="payment"]', typed);
      await t.click('#expenseForm [type="submit"]');
      await t.see('[data-id="f"] .amt-pill', shown);
    }
    await t.click('[data-id="f"] [data-action="edit"]');
    await t.page.goBack();
    await t.see('#brand', 'funds');
    await t.shown('#expenseDialog', false);
  },

  async 'edits a bill, then removes it from this month on'(t) {
    await t.open(seed, { hash: '#expenses' });
    await t.click('[data-id="f"] [data-action="edit"]');
    await t.page.fill('[name="payment"]', '948.60');
    await t.click('#expenseForm [type="submit"]');
    await t.see('[data-id="f"] .amt-pill', '$948.60');
    await t.click('[data-id="f"] [data-action="edit"]');
    await t.click('#removeBtn');
    await t.see('#toastText', 'Maple flat removed from March 2031 on');
    await t.see('#countValue', '1');
    await t.click('#prevMonth');
    await t.see('#countValue', '2');
    await t.click('#toastAction');
    await t.click('#nextMonth');
    await t.see('#countValue', '2');
  },

  async 'swiping a row pays it or removes it'(t) {
    await t.open(seed, { hash: '#expenses' });
    const swipe = async (id, dx) => {
      const box = await t.page.locator(`[data-id="${id}"] .item-row`).boundingBox();
      const y = box.y + box.height / 2;
      const x = box.x + box.width * (dx < 0 ? 0.9 : 0.2);
      await t.page.mouse.move(x, y);
      await t.page.mouse.down();
      await t.page.mouse.move(x + dx, y, { steps: 5 });
      await t.page.mouse.up();
    };
    await swipe('f', 140);
    await t.see('#toastText', 'Maple flat marked paid');
    await t.shown('[data-id="f"].is-paid');
    // A long swipe left removes without asking.
    await swipe('z', -260);
    await t.see('#toastText', 'Zephyr Card removed from March 2031 on');
    await t.see('#countValue', '1');
    await t.saved((d) => d.expenses.find((e) => e.id === 'z').end, '2031-02');
  },
};
