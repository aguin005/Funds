// Budget months run from payday to payday: March 5 to April 3, 2031, since April 5 is a Saturday.
const pay = { kind: 'monthly', days: [5], weekend: 'before', startBudget: true };
const bill = (id, name, payment, dueDay) => ({ id, name, type: 'bill', payment, dueDay, start: '2031-03', recurring: true });
const buy = (cat, amount, day) => ({ id: `${cat}${day}`, cat, amount, note: '', date: `2031-03-${day}`, at: 1 });
const seed = (more) => ({
  budgets: { '2031-03': 1500 },
  paySchedule: pay,
  expenses: [bill('u', 'Creek utility', 64, 8), bill('l', 'Lantern club', 40, 10), bill('g', 'Harbor gym', 30, 20), bill('m', 'Maple flat', 600, 1)],
  paid: { '2031-03': { u: true } },
  purchases: [buy('gas', 20, '07'), buy('dining', 30, '12'), buy('dining', 10, '14'), buy('groceries', 60, '12')],
  settings: { payAsked: true },
  ...more,
});
// Purchases from the month before, enough to know a usual pace.
const old = ['2031-02-10', '2031-02-24'].map((date, i) => ({ id: `o${i}`, cat: 'gas', amount: 90, note: '', date, at: 1 }));
const bills = { hash: '#expenses' };
const insights = { hash: '#insights' };
const tabs = ['home', 'expenses', 'insights', 'settings'];
const hour = (t) => t.page.$eval('#sky', (e) => Number(e.style.getPropertyValue('--p')));
const same = (t, got, want, what) => t.ok(JSON.stringify(got) === JSON.stringify(want), `${what}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
// Each stop on the list: the days since the stop before it, then its date and name.
const stops = (t) => t.page.$$eval('#list > li', (els) => els.map((li) => {
  const name = li.matches('.horizon') ? li.querySelector('.horizon-name') : li.querySelector('.item-name') ?? li.lastElementChild ?? li;
  return [li.style.getPropertyValue('--days'), li.querySelector('.when')?.textContent, name.textContent].filter(Boolean).join(' ');
}));

export default {
  async 'the ridge shows any day, and the sun shows today'(t) {
    await t.open(seed());
    await t.see('#remaining', '$646.00');
    const near = async (p, what) => t.ok(Math.abs(await hour(t) - p) < 0.001, `${what}, got ${await hour(t)}`);
    await near(13 / 29, 'the night should be 13 of its 29 days old on March 18');
    same(t, await t.page.$$eval('.ridge-light', (els) => els.map((e) => `${e.classList[1]} ${e.dataset.i}`)), ['paid 3', 'due 5', 'due 15', 'due 27'], 'lights on the days with bills');
    // Over March 7, the third day of thirty.
    const box = await t.page.locator('#chart').boundingBox();
    const over = (day) => t.page.mouse.move(box.x + 14 + (day / 29) * (box.width - 28), box.y + box.height / 2);
    await over(2);
    await t.see('#remainingLabel', 'Left on Mar 7');
    await t.see('#remaining', '$1,480.00');
    await t.see('#heroDay', 'Gas −$20.00');
    await near(2 / 29, 'the sky should go dark with the day under the finger');
    await over(29);
    await t.see('#remainingLabel', 'Left on Apr 3');
    await near(1, 'the sky should be bright on the last day');
    await t.page.mouse.move(5, 5);
    await t.see('#remainingLabel', 'Left until payday, Apr 4');
    await near(13 / 29, 'the sky should come back to tonight');
    // The arrow keys start from today.
    await t.page.focus('#chart');
    await t.page.keyboard.press('ArrowRight');
    await t.see('#scrubReadout', 'Left on Mar 19: $1,276.00. Nothing due this day.');
    await t.page.keyboard.press('Escape');
    // A month that is over ends in daylight, one still to come waits in the dark.
    await t.click('#nextMonth');
    await near(0, 'April should not have begun');
    await t.click('#prevMonth');
    await t.click('#prevMonth');
    await near(1, 'February should be over');
  },

  async 'the ridge is as high as the money left, and falls with a purchase'(t) {
    await t.open(seed());
    // Heights of the lights, from the ground at 0 to the top at the 1500 the month began with.
    const heights = () => t.page.$$eval('.ridge-light', (els) => els.map((e) => Number(e.getAttribute('transform').match(/ ([\d.]+)\)/)[1])));
    const [a, b, , d] = await heights();
    // 1416 left on March 8, 1376 on March 10 and 646 on April 1.
    t.ok(Math.abs((b - a) / (d - a) - 40 / 770) < 0.002, `drops of 40 and 770 dollars should be to scale, got ${b - a} and ${d - a}`);
    t.ok(!/NaN|undefined/.test(await t.page.innerHTML('#chart')), 'every number in the drawing should be real');
    await t.click('#addFab');
    await t.keys('2 00 00');
    await t.click('#padTiles [data-cat="groceries"]');
    await t.see('#remaining', '$446.00');
    const [a2, , , d2] = await heights();
    t.ok(Math.abs(a2 - a) < 0.2 && Math.abs((d2 - a2) / (d - a) - 970 / 770) < 0.002, 'the end of the ridge should sink by 200 dollars, and earlier days should stay');
    // The other ranges draw a month at each point.
    await t.click('[data-range="3M"]');
    await t.page.waitForFunction(() => document.querySelectorAll('.ridge-light').length === 3);
  },

  async 'bills stand on a path to payday, as far apart as their days'(t) {
    await t.open(seed(), bills);
    await t.see('#owedBig', '$670.00');
    await t.see('#owedSub', 'still due, 3 bills before payday');
    same(t, await stops(t), ['0 Mar 10 Lantern club', '8 Mar 18 Today', '2 Mar 20 Harbor gym', '12 Apr 1 Maple flat', '3 Payday, Friday, Apr 4', '1 bill paid, $64.00', 'Mar 8 Creek utility'], 'the path');
    await t.shown('[data-id="l"].is-late');
    const gaps = await t.page.$$eval('.is-path > li', (els) => els.slice(1, 5).map((li) => li.getBoundingClientRect().top - li.previousElementSibling.getBoundingClientRect().bottom));
    same(t, gaps.map(Math.round), [72, 18, 108, 27], 'space for 8, 2, 12 and 3 days');
    // The line runs from the first stop to the horizon, and the sky down to the end of the hills.
    await t.page.waitForFunction(() => {
      const top = (sel) => document.querySelector(sel).getBoundingClientRect();
      const first = top('.path-start');
      const long = parseFloat(document.querySelector('.horizon').style.getPropertyValue('--path'));
      return Math.abs(top('.horizon').top - (first.top + first.height / 2) - long) < 1.5
        && Math.abs(top('.horizon-hills').bottom - 2 - top('#sky').bottom) < 1.5;
    });
    // A tap on the scenery does nothing, and a tap on a bill still opens it.
    await t.click('[data-id="m"] [data-action="edit"]');
    await t.shown('#expenseDialog');
    await t.click('#expenseDialog [data-close]');
    // Sorted another way, it is a plain list under a plain sky.
    await t.page.selectOption('#sortSelect', 'name');
    same(t, await stops(t), ['Mar 20 Harbor gym', 'Mar 10 Lantern club', 'Apr 1 Maple flat', 'Mar 8 Creek utility'], 'the list by name');
    await t.page.waitForFunction(() => document.querySelector('#sky').dataset.sky === 'night' && !document.querySelector('.is-path, .horizon, .tonight'));
  },

  async 'a bill leaves the path when it is paid'(t) {
    await t.open(seed(), bills);
    await t.click('[data-id="g"] .check');
    await t.see('#owedBig', '$640.00');
    await t.see('.list-head', '2 bills paid, $94.00');
    same(t, (await stops(t)).slice(2), ['14 Apr 1 Maple flat', '3 Payday, Friday, Apr 4', '2 bills paid, $94.00', 'Mar 8 Creek utility', 'Mar 20 Harbor gym'], 'the path without the gym');
    await t.click('[data-id="l"] .check');
    await t.click('[data-id="m"] .check');
    await t.see('#owedBig', '$0.00');
    await t.see('#owedSub', 'due. Clear sky until payday.');
    same(t, (await stops(t)).slice(0, 2), ['0 Mar 18 Today', '17 Payday, Friday, Apr 4'], 'the path with nothing on it');
    await t.click('#toastAction');
    await t.see('#owedSub', 'still due, 1 bill before payday');
    // With Paid last off, paid bills keep their place.
    await t.click('#paidLastBtn');
    same(t, await stops(t), ['0 Mar 8 Creek utility', '2 Mar 10 Lantern club', '8 Mar 18 Today', '2 Mar 20 Harbor gym', '12 Apr 1 Maple flat', '3 Payday, Friday, Apr 4'], 'the path with paid bills on it');
  },

  async 'without a payday the sun comes up on the next month'(t) {
    const garden = bill('n', 'Garden share', 12, null);
    await t.open(seed({ paySchedule: null, expenses: [bill('g', 'Harbor gym', 30, 20), garden], paid: {} }), bills);
    await t.see('#owedSub', 'still due, 2 bills this month');
    same(t, await stops(t), ['0 Mar 18 Today', '2 Mar 20 Harbor gym', '0 Any day Garden share', '12 April begins, Tuesday, Apr 1'], 'the path of a calendar month');
    // Another month has no tonight.
    await t.click('#nextMonth');
    await t.see('#owedSub', 'still due, 2 bills in April');
    same(t, await stops(t), ['0 Apr 20 Harbor gym', '0 Any day Garden share', '11 May begins, Thursday, May 1'], 'the path of April');
  },

  async 'every category is a ridge that peaks when the money went'(t) {
    await t.open(seed(), insights);
    await t.see('#pieBig', '50% went to Groceries');
    await t.see('#pieSub', '$60.00 of $120.00 spent in March so far, all on Mar 12');
    await t.see('#ridgePicks', 'Groceries50%$60.00 Dining33%$40.00 Gas17%$20.00');
    await t.see('#ridgeAxis', 'Mar 5Mar 12today');
    // The highest point of each ridge, as a day after March 5.
    const peaks = await t.page.$$eval('.spend-edge', (els) => els.map((path) => {
      const at = Array.from({ length: 801 }, (_, i) => path.getPointAtLength((i / 800) * path.getTotalLength()));
      const top = at.reduce((a, b) => (b.y < a.y ? b : a));
      return [Math.round(-0.8 + (top.x / path.ownerSVGElement.viewBox.baseVal.width) * 14.6), Math.round(Math.max(...at.map((p) => p.y)) - top.y)];
    }));
    same(t, peaks.map(([day]) => day), [7, 7, 2], 'days of the peaks');
    t.ok(Math.abs(peaks[1][1] / peaks[0][1] - 0.5) < 0.04 && Math.abs(peaks[2][1] / peaks[0][1] - 1 / 3) < 0.04, `peaks for 60, 30 and 20 dollars should be to scale, got ${peaks.map((p) => p[1])}`);
    const pick = (id) => `.ridge-pick[data-slice="${id}"] b`;
    await t.click(pick('dining'));
    await t.see('#pieBig', '33% went to Dining');
    await t.see('#pieSub', '$40.00 of $120.00 spent in March so far, most on Mar 12');
    same(t, await t.page.$$eval('.ridge-pick', (els) => els.map((e) => e.getAttribute('aria-pressed'))), ['false', 'true', 'false'], 'only the pick should be pressed');
    await t.shown('.spend-ridge.is-on[data-slice="dining"]');
    await t.click(pick('dining'));
    await t.page.mouse.move(5, 5);
    await t.see('#pieBig', '50% went to Groceries');
    t.ok(!(await t.page.$('.has-pick, .is-on')), 'a second tap should let go');
  },

  async 'the pie is one tap away, and the choice stays'(t) {
    await t.open(seed(), insights);
    await t.click('.ridge-pick[data-slice="gas"] b');
    await t.click('[data-as="pie"]');
    await t.shown('#pieBody');
    await t.shown('#ridges', false);
    // The pick comes along. The pie has no days, so its words leave them out.
    await t.see('#pieSub', '$20.00 of $120.00 spent in March so far');
    await t.shown('.pie-slice.is-on[data-slice="gas"]');
    await t.page.waitForFunction(() => document.querySelector('#sky').dataset.sky === 'night');
    await t.page.reload();
    await t.page.waitForFunction(() => window.fundsReady);
    await t.shown('#pieBody');
    t.ok(await t.page.getAttribute('[data-as="pie"]', 'aria-pressed') === 'true', 'the pie should be the pressed choice');
    await t.click('[data-as="days"]');
    await t.shown('#ridges');
    await t.see('#pieSub', '$60.00 of $120.00 spent in March so far, all on Mar 12');
    await t.page.waitForFunction(() => document.querySelector('#sky').dataset.sky === 'hills');
  },

  async 'the forecast draws where the usual pace leads'(t) {
    // 120 dollars in 13 days is well inside the 646 left.
    await t.open(seed({ purchases: [...old, ...seed().purchases] }), insights);
    await t.shown('#pace svg');
    await t.see('#paceAxis', 'Mar 5todayApr 4');
    await t.shown('.pace-end:not(.is-out)');
    t.ok(/^\$646\.00 left to spend now, about \$\d+ left on Apr 4 at your pace\.$/.test(await t.page.getAttribute('#pace svg', 'aria-label')), 'the drawing should describe itself');
    // With 24 dollars left it runs out first.
    await t.open(seed({ budgets: { '2031-03': 878 }, purchases: [...old, ...seed().purchases] }), insights);
    await t.shown('.pace-end.is-out');
    t.ok(/^\$24\.00 left to spend now, gone around Mar \d+ at your pace\.$/.test(await t.page.getAttribute('#pace svg', 'aria-label')), 'it should say when the money is gone');
  },

  async 'the moon counts the nights until the next payday'(t) {
    const nights = { hash: '#settings' };
    const lit = () => t.page.getAttribute('.moon-lit', 'd');
    await t.open(seed(), nights);
    await t.see('#nights', 'Next payday is Friday, Apr 4, in 17 nights');
    const half = await lit();
    await t.open(seed(), { ...nights, now: '2031-04-03T21:00:00' });
    await t.see('#nights', 'Next payday is Friday, Apr 4, in one night');
    t.ok(await lit() !== half, 'the moon should wane');
    // On payday itself, the next one is a month away.
    await t.open(seed(), { ...nights, now: '2031-04-04T09:00:00' });
    await t.see('#nights', 'Next payday is Monday, May 5, in 31 nights');
    await t.open(seed({ paySchedule: null }), nights);
    await t.see('#nights', 'A new month begins Tuesday, Apr 1, in 14 nights');
  },

  async 'a purchase says what it leaves for each day'(t) {
    await t.open(seed());
    await t.click('#addFab');
    await t.see('#padTitle', 'Log a purchase');
    await t.see('#padHint', '$38 a day is yours to spend');
    await t.shown('#padSave', false);
    await t.keys('2 3 4 5');
    // 646 less 23.45, over 17 days.
    await t.see('#padHint', 'Leaves $36 a day until payday');
    // So does each category, and it logs nothing yet.
    const tile = (cat) => t.page.getAttribute(`#padTiles [data-cat="${cat}"]`, 'aria-label');
    t.ok(/^Log for Dining, \$\d+ so far$/.test(await tile('dining')), `a tile should say what it does, got ${await tile('dining')}`);
    t.ok(await t.page.evaluate(() => JSON.parse(localStorage.getItem('funds:v1')).purchases.length) === seed().purchases.length, 'typing should save nothing');
    // A purchase in another budget month takes nothing from this one.
    await t.page.fill('#padDate', '2031-03-02');
    await t.see('#padHint', '');
    await t.page.fill('#padDate', '2031-03-09');
    await t.see('#padHint', 'Leaves $36 a day until payday');
    await t.click('#padDialog [data-close]');
    // One that is counted already is not taken off twice.
    await t.click('#spentRow');
    await t.click('[data-id="dining12"] [data-action="edit"]');
    await t.see('#padHint', 'Leaves $38 a day until payday');
    await t.see('#padSave', 'Save');
    await t.keys('7 0 0 00');
    await t.see('#padHint', '$24.00 more than you have left');
  },

  async 'the purchase hint on the last day, over budget, and without a budget'(t) {
    const hint = async (more, now, want, typed) => {
      await t.open(seed(more), { now: `${now}T09:00:00` });
      await t.click('#addFab');
      await t.see('#padHint', want);
      await t.keys('5 00');
      await t.see('#padHint', typed);
    };
    await hint({}, '2031-04-03', '$646 left to spend today', 'Leaves $641 for today');
    await hint({ budgets: { '2031-03': 800 } }, '2031-03-18', 'Already $54.00 over budget', '$59.00 more than you have left');
    await hint({ paySchedule: null, expenses: [], paid: {} }, '2031-03-18', '$98 a day is yours to spend', 'Leaves $98 a day until April');
    await hint({ budgets: {} }, '2031-03-18', '', '');
  },

  async 'nothing runs off a 320 pixel wide phone'(t) {
    await t.page.setViewportSize({ width: 320, height: 568 });
    const fits = async (where) => {
      const wide = await t.page.evaluate(() => {
        scrollTo(200, 0);
        const words = document.createTreeWalker(document.querySelector('dialog[open]') ?? document.body, NodeFilter.SHOW_TEXT);
        const out = scrollX || document.documentElement.scrollWidth > innerWidth ? ['the page moves sideways'] : [];
        while (words.nextNode()) {
          const el = words.currentNode.parentElement;
          if (!words.currentNode.data.trim() || !el.checkVisibility({ visibilityProperty: true }) || el.closest('.sr-only, option')) continue;
          const r = el.getBoundingClientRect();
          if (r.left < -0.5 || r.right > innerWidth + 0.5) out.push(words.currentNode.data.trim());
        }
        return out;
      });
      t.ok(!wide.length, `${where} should fit, but not: ${wide.join(' | ')}`);
    };
    for (const more of [{}, { budgets: { '2031-03': 123456.78 }, purchases: [...seed().purchases, buy('fun', 98765.43, '15')] }]) {
      await t.open(seed(more));
      for (const tab of tabs) {
        await t.click(`[data-tab="${tab}"]`);
        await t.shown(`#screen-${tab}`);
        await fits(tab);
      }
      await t.click('[data-tab="insights"]');
      await t.click('[data-as="pie"]');
      await fits('the pie');
      await t.click('[data-as="days"]');
      await t.click('[data-tab="expenses"]');
      await t.click('[data-view="spending"]');
      await fits('spending');
      await t.click('#addFab');
      await t.keys('1 2 3 4 5 6 7 8 9');
      await fits('the purchase sheet');
    }
  },

  async 'hidden amounts stay hidden on the new drawings'(t) {
    await t.open(seed({ purchases: [...old, ...seed().purchases] }));
    await t.click('#hideBtn');
    await t.see('#remaining', '$••••');
    const shows = async (sel) => {
      const said = await t.page.$eval(sel, (e) => [e.textContent, ...[e, ...e.querySelectorAll('[aria-label]')].map((x) => x.getAttribute('aria-label'))].join(' ').replace(/\s+/g, ' '));
      t.ok(!/\$ ?\d/.test(said), `${sel} should hide its amounts: ${said.match(/.{0,40}\$ ?\d.{0,20}/)?.[0]}`);
    };
    await shows('#screen-home');
    await t.click('#addFab');
    await t.see('#padHint', '$•••• a day is yours to spend');
    await t.keys('5 00');
    await t.see('#padHint', 'Leaves $•••• a day until payday');
    await t.click('#padDialog [data-close]');
    await t.click('[data-tab="expenses"]');
    await t.see('#owedBig', '$••••');
    await t.see('.list-head', '1 bill paid, $••••');
    await shows('#screen-expenses');
    await t.click('[data-tab="insights"]');
    await t.shown('#pace svg');
    await t.see('#pieSub', '$•••• of $•••• spent in March so far, all on Mar 12');
    await shows('#pieSection');
    await shows('#forecastSection');
    await t.click('[data-as="pie"]');
    await shows('#pieSection');
  },
};
