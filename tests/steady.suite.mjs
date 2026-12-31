// Things that used to move, flash or stay behind while the app was used.
export const context = { viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'no-preference' };

const bill = (id, name, type, payment, dueDay, more = {}) => ({ id, name, type, payment, dueDay, start: '2031-01', recurring: true, ...more });
const buy = (cat, amount, date) => ({ id: `${cat}${date}`, cat, amount, note: '', date, at: 1 });
const seed = (more) => ({
  budgets: { '2031-01': 2400 },
  expenses: [
    bill('c', 'Blue card', 'credit', 150, 24, { balance: 1850, apr: 22 }), bill('l', 'Student loan', 'loan', 180, 28, { balance: 6200, apr: 5 }),
    bill('s', 'Rainy day', 'savings', 200, 6, { balance: 3400, apy: 4 }), bill('r', 'Rent', 'bill', 820, 1),
  ],
  worth: { '2031-01': { assets: 2600, debts: 9000 }, '2031-02': { assets: 3000, debts: 8500 } },
  purchases: [buy('groceries', 120, '2031-03-04'), buy('gas', 90, '2031-03-15'), buy('dining', 60, '2031-03-09'), buy('groceries', 200, '2031-02-10'), buy('gas', 40, '2031-02-12')],
  paid: {},
  settings: { payAsked: true },
  ...more,
});
const top = (t, sel) => t.page.$eval(sel, (e) => Math.round(e.getBoundingClientRect().top));
const bring = async (t, sel) => { await t.page.$eval(sel, (e) => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await t.page.waitForTimeout(100); };

export default {
  async 'choices in Settings do not move the rows below them'(t) {
    for (const width of [320, 430]) {
      await t.page.setViewportSize({ width, height: 844 });
      await t.open(seed(), { hash: '#settings' });
      const rows = () => t.page.evaluate(() => ['rolloverSwitch', 'paySetting', 'eraseBtn'].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().top + scrollY)).join());
      const rest = await rows();
      await t.page.check('[name="strategy"][value="snowball"]', { force: true });
      await t.see('#strategyHelp', /^Snowball/);
      t.ok(await rows() === rest, `at ${width}, the strategy moved ${rest} to ${await rows()}`);
      await t.click('#rolloverSwitch');
      await t.see('#rolloverHelp', /^From March 2031 on/);
      t.ok(await rows() === rest, `at ${width}, carry over moved ${rest} to ${await rows()}`);
    }
  },

  async 'the second tap of a double tap presses nothing else'(t) {
    // Without the glide, the next bill is under the finger right away.
    await t.page.emulateMedia({ reducedMotion: 'reduce' });
    const twice = (sel) => t.page.evaluate((s) => {
      const box = document.querySelector(s).getBoundingClientRect();
      const at = { clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, bubbles: true, cancelable: true };
      for (let i = 0; i < 2; i += 1) {
        const el = document.elementFromPoint(at.clientX, at.clientY);
        el.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'touch' }));
        el.dispatchEvent(new MouseEvent('click', { ...at, detail: 1 }));
      }
    }, sel);
    const open = () => t.page.evaluate(() => [...document.querySelectorAll('dialog[open]')].map((d) => d.id).join());
    const bills = [bill('a', 'Water', 'bill', 40, 20), bill('b', 'Power', 'bill', 60, 20)];
    await t.open(seed({ expenses: bills }), { hash: '#expenses' });
    // Paid bills move down, which puts the next one under the finger.
    const [first] = await t.page.$$eval('#list .item', (rows) => rows.map((r) => r.dataset.id));
    await twice(`[data-id="${first}"] .check`);
    await t.saved((d) => Object.keys(d.paid['2031-03']).length, 1);
    await t.click('[data-tab="home"]');
    await twice('#addFab');
    t.ok(await open() === 'padDialog', `only the keypad should open, got ${await open()}`);
    // Two taps on one key are two digits.
    await twice('#keypad [data-key="5"]');
    await t.see('#padAmount', '$0.55');
  },

  async 'the land fills the screen after its height changes'(t) {
    await t.open(seed());
    await t.page.setViewportSize({ width: 390, height: 640 });
    await t.page.waitForTimeout(150);
    const [box, drawn] = await t.page.$eval('#chart svg', (s) => [s.getBoundingClientRect().height, s.viewBox.baseVal.height]);
    t.ok(Math.abs(box - drawn) < 1, `the land is ${box} high but was drawn for ${drawn}`);
  },

  async 'the plan and net worth charts stay in place while they are read'(t) {
    for (const width of [320, 390]) {
      await t.page.setViewportSize({ width, height: 844 });
      await t.open(seed(), { hash: '#insights' });
      for (const [chart, big] of [['#planChart', '#planBig'], ['#worthChart', '#worthBig']]) {
        await bring(t, chart);
        const [rest, said, box] = [await top(t, chart), await t.page.textContent(big), await t.page.locator(chart).boundingBox()];
        const seen = new Set();
        for (let x = 4; x < box.width; x += 24) {
          await t.page.mouse.move(box.x + x, box.y + 90);
          seen.add(await top(t, chart));
          const edges = await t.page.$eval(`${chart} .chart-tag`, (e) => { const r = e.getBoundingClientRect(); return [r.left, innerWidth - r.right]; });
          t.ok(Math.min(...edges) >= 0, `the date over ${chart} should be whole at ${width}, got ${edges}`);
        }
        t.ok(await t.page.textContent(big) !== said, `${big} should say what is under the finger`);
        t.ok(seen.size === 1 && seen.has(rest), `${chart} should stay at ${rest} at ${width}, got ${[...seen]}`);
        await t.page.mouse.move(2, 2);
        await t.see(big, said.trim());
        t.ok(await top(t, chart) === rest, `${chart} should be where it was after`);
      }
    }
  },

  async 'a control stays under the finger when the page above it changes'(t) {
    await t.open(seed(), { hash: '#insights' });
    await bring(t, '#trendBars');
    const bars = await top(t, '#trendBars');
    await t.click('#trendBars [data-month="2031-02"]');
    await t.see('#monthLabel .m-short', 'Feb 2031');
    t.ok(Math.abs(await top(t, '#trendBars') - bars) <= 1, `the months should stay at ${bars}, got ${await top(t, '#trendBars')}`);
    await t.click('#nextMonth');
    await bring(t, '#spendAs');
    await t.page.evaluate(() => scrollBy({ top: 150, behavior: 'instant' }));
    const at = await top(t, '#spendAs');
    await t.click('[data-as="pie"]');
    await t.shown('#pieBody');
    t.ok(Math.abs(await top(t, '#spendAs') - at) <= 1, `By day and Pie should stay at ${at}, got ${await top(t, '#spendAs')}`);
    // The arrows, from the shortest month name to the longest.
    for (const width of [390, 820]) {
      await t.page.setViewportSize({ width, height: 844 });
      const xs = new Set();
      for (let i = 0; i < 12; i += 1) { xs.add(Math.round((await t.page.locator('#prevMonth').boundingBox()).x)); await t.click('#nextMonth'); }
      t.ok(Math.max(...xs) - Math.min(...xs) <= 1, `the back arrow should stay in place at ${width}, got ${[...xs]}`);
    }
  },

  async 'a tap on a peak picks its own category'(t) {
    await t.open(seed(), { hash: '#insights' });
    await t.page.waitForFunction(() => !document.querySelector('#screen-insights').getAnimations({ subtree: true }).some((x) => x.playState === 'running'));
    for (const id of ['groceries', 'gas', 'dining']) {
      const spot = await t.page.$eval(`.spend-ridge[data-slice="${id}"] .spend-edge`, (e) => {
        const [n, svg] = [e.getTotalLength(), e.ownerSVGElement.getBoundingClientRect()];
        const p = Array.from({ length: 301 }, (_, k) => e.getPointAtLength((n * k) / 300)).reduce((a, b) => (b.y < a.y ? b : a));
        return [svg.left + p.x, svg.top + p.y + 10];
      });
      await t.page.touchscreen.tap(...spot);
      await t.page.waitForFunction((want) => document.querySelector('.ridge-pick.is-on')?.dataset.slice === want, id).catch(() => { throw new Error(`a tap on the peak of ${id} should pick it`); });
    }
  },

  async 'the path runs from the first light to the sun after every tap'(t) {
    const pay = { paySchedule: { kind: 'monthly', days: [5], weekend: 'before', startBudget: true }, paychecks: { '2031-03-05': 2400 }, rollovers: { '2031-02': { to: 'keep' } } };
    const bills = [bill('a', 'Power', 'bill', 60, 9), bill('b', 'Phone', 'bill', 45, 12), bill('d', 'Car', 'bill', 90, 22), bill('e', 'Rent', 'bill', 820, 1)];
    await t.open(seed({ ...pay, expenses: bills, paid: { '2031-03': { a: true } } }), { hash: '#expenses' });
    for (const id of ['a', 'a', 'b', 'd', 'd']) {
      await t.click(`#list .item[data-id="${id}"] .check`);
      const heads = await t.page.$$eval('#list .tonight, #list .list-head', (els) => els.map((e) => [e.classList[0], e.getAnimations().length]));
      t.ok(heads.length && heads.some(([, n]) => n) || id !== 'a', `Today should glide with the bills, got ${JSON.stringify(heads)}`);
      await t.page.waitForFunction(() => !document.querySelector('#list').getAnimations({ subtree: true }).some((x) => x.playState === 'running'));
      const gap = await t.page.evaluate(() => {
        const [sun, first] = ['.horizon', '.path-start'].map((s) => document.querySelector(`#list ${s}`));
        const f = first.getBoundingClientRect();
        return sun.getBoundingClientRect().top - parseFloat(sun.style.getPropertyValue('--path')) - (f.top + f.height / 2);
      });
      t.ok(Math.abs(gap) <= 1.5, `the line should start at the first light after ${id}, got ${gap} off`);
    }
  },

  async 'a bill swiped to paid slides back before the list changes'(t) {
    await t.open(seed(), { hash: '#expenses' });
    const row = t.page.locator('#list [data-id="r"] .item-row').first();
    const box = await row.boundingBox();
    await t.page.mouse.move(box.x + 60, box.y + 20);
    await t.page.mouse.down();
    await t.page.mouse.move(box.x + 100, box.y + 20);
    await t.page.mouse.move(box.x + 210, box.y + 20);
    const far = (await row.boundingBox()).x - box.x;
    await t.page.mouse.up();
    t.ok(far > 80 && !(await t.page.evaluate(() => JSON.parse(localStorage.getItem('funds:v1')).paid['2031-03']?.r)), 'the row should still be on its way back');
    await t.saved((d) => !!d.paid['2031-03']?.r, true);
  },

  async 'the statement keypad stays put while amounts are typed'(t) {
    await t.page.setViewportSize({ width: 320, height: 568 });
    const cards = [bill('c', 'Blue rewards card from the credit union', 'credit', 150, 24, { balance: 1850, apr: 22 })];
    await t.open(seed({ expenses: cards }), { hash: '#insights' });
    await t.click('#recs [data-tip^="statement:"] [data-tip-do]');
    await t.shown('#padDialog');
    // It slides in first.
    await t.page.waitForFunction(() => !document.querySelector('#padDialog').getAnimations().some((x) => x.playState === 'running'));
    const at = await top(t, '#keypad');
    const wide = await t.page.$eval('#padDialog', (d) => d.scrollWidth - d.clientWidth);
    t.ok(wide === 0, `a long name should end inside the sheet, got ${wide} too wide`);
    for (const key of ['9', '0', '0', '0', '0']) { await t.keys(key); t.ok(await top(t, '#keypad') === at, `the keys should stay at ${at}, got ${await top(t, '#keypad')}`); }
  },

  async 'sheets hold the page still, and errors go once they are fixed'(t) {
    await t.open(seed());
    const overflow = () => t.page.evaluate(() => getComputedStyle(document.documentElement).overflowY);
    await t.click('#addFab');
    await t.shown('#padDialog');
    t.ok(await overflow() === 'hidden', 'the page should not scroll behind a sheet');
    await t.click('#padSave');
    await t.see('#padError', 'Enter an amount.');
    await t.keys('5');
    await t.see('#padError', '');
    await t.page.keyboard.press('Escape');
    await t.page.waitForFunction(() => !document.querySelector('dialog[open]'));
    t.ok(await overflow() !== 'hidden', 'the page should scroll again');
  },

  async 'the number slides in once for a month, and Home goes back to its top'(t) {
    await t.open(seed());
    await t.click('#prevMonth');
    await t.page.waitForFunction(() => !document.querySelector('#heroHead').matches('.slide-from-left, .slide-from-right'));
    await t.page.evaluate(() => scrollTo({ top: 300, behavior: 'instant' }));
    await t.click('#tabbar [data-tab="home"]');
    await t.page.waitForFunction(() => scrollY === 0);
    t.ok(true, 'the open tab goes to its top');
  },
};
