// A made-up budget, and a finger, for the suites about what a hand can do.
export const context = { viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'no-preference' };

export const bill = (id, name, type, payment, dueDay, more = {}) => ({ id, name, type, payment, dueDay, start: '2031-01', recurring: true, ...more });
const buy = (cat, amount, date) => ({ id: `${cat}${date}`, cat, amount, note: '', date, at: 1 });
export const seed = (more) => ({
  budgets: { '2031-01': 2400 },
  expenses: [
    bill('c', 'Blue card', 'credit', 150, 24, { balance: 1850, apr: 22 }), bill('l', 'Student loan', 'loan', 180, 28, { balance: 6200, apr: 5 }),
    bill('s', 'Rainy day', 'savings', 200, 6, { balance: 3400, apy: 4 }), bill('r', 'Rent', 'housing', 820, 1),
  ],
  purchases: [buy('groceries', 120, '2031-03-04'), buy('gas', 90, '2031-03-15'), buy('groceries', 200, '2031-02-10')],
  paid: {},
  settings: { payAsked: true },
  ...more,
});

// One finger, in real touch events.
export async function finger(t) {
  const cdp = await t.page.context().newCDPSession(t.page);
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  let at;
  const f = {
    down: (x, y) => { at = [x, y]; return send('touchStart', [at]); },
    async move(x, y, { steps = 10, wait = 12 } = {}) {
      const [x0, y0] = at;
      for (let i = 1; i <= steps; i += 1) {
        await send('touchMove', [[x0 + ((x - x0) * i) / steps, y0 + ((y - y0) * i) / steps]]);
        await t.page.waitForTimeout(wait);
      }
      at = [x, y];
    },
    rest: (ms) => t.page.waitForTimeout(ms),
    up: () => send('touchEnd', []),
    cancel: () => send('touchCancel', []),
    second: (x, y) => send('touchStart', [at, [x, y]]),
  };
  return f;
}
export const stored = (t) => t.page.evaluate(() => localStorage.getItem('funds:v1'));
