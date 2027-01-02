// Walking from month to month by pulling the number.
import { context, finger, seed, stored } from './helper-hands.mjs';

export { context };

const month = '#monthLabel .m-short';
const walking = (t) => t.page.evaluate(() => document.documentElement.matches('.is-walking'));
const still = (t) => t.page.waitForFunction(() => !document.documentElement.matches('.is-walking') && !document.querySelector('.ridge-walk, .is-walked'));
const hour = (t) => t.page.$eval('#sky', (e) => Number(getComputedStyle(e).getPropertyValue('--p')));
const numberY = async (t) => { const b = await t.page.locator('#remaining').boundingBox(); return b.y + b.height / 2; };
const told = (t) => t.page.evaluate(() => document.querySelector('#toast').matches('.show'));
const tells = async (t) => {
  await t.page.waitForFunction(() => document.querySelector('#toast').matches('.show'), null, { timeout: 6000 });
  await t.see('#toastText', 'Pull the number sideways to walk to the next month');
};

export default {
  async 'pulling the number walks to the next month and back'(t) {
    await t.open(seed());
    const [f, y, was] = [await finger(t), await numberY(t), await stored(t)];
    await t.see('#remaining', '$840.00');
    await t.page.waitForTimeout(900); // the sky has reached its hour
    const dark = await hour(t);
    await f.down(340, y);
    await f.move(165, y);
    // Halfway stands payday, and the sun with it.
    t.ok(await hour(t) > dark + 0.1, `the sky should get brighter on the way, got ${await hour(t)} after ${dark}`);
    const seen = Number((await t.page.textContent('#remaining')).replace(/[$,]/g, ''));
    t.ok(seen > 840 && seen < 1050, `the number should be between both months, got ${seen}`);
    await f.move(90, y);
    await f.up();
    await t.see(month, 'Apr 2031');
    await still(t);
    await t.see('#remaining', '$1,050.00');
    await t.see('#delta', '$1,350.00 committed, 56% of budget');
    await t.page.waitForTimeout(800);
    t.ok(await hour(t) < 0.01, `a month to come should wait in the dark, got ${await hour(t)}`);
    await f.down(60, y);
    await f.move(300, y);
    await f.up();
    await t.see(month, 'Mar 2031');
    await still(t);
    await t.see('#remaining', '$840.00');
    t.ok(await stored(t) === was, 'walking should save nothing');
  },

  async 'a short pull, a turn around and a call coming in all stay in the month'(t) {
    await t.open(seed());
    const [f, y] = [await finger(t), await numberY(t)];
    const stays = async (what) => {
      await still(t);
      await t.see(month, 'Mar 2031');
      await t.see('#remaining', '$840.00');
      t.ok(await t.page.$eval('.hero-label-row', (e) => !e.style.opacity && !e.style.transform), `the words should be back after ${what}`);
    };
    await f.down(300, y); await f.move(255, y); await f.rest(120); await f.up();
    await stays('a short pull');
    await f.down(340, y); await f.move(90, y); await f.move(320, y); await f.rest(120); await f.up();
    await stays('a turn around');
    await f.down(340, y); await f.move(60, y); await f.cancel();
    await stays('a call');
    // The phone's own swipe back starts at the edge, and a second finger pulls nothing.
    await f.down(8, y); await f.move(260, y); await f.up();
    await stays('a swipe from the edge');
    await f.down(200, y); await f.second(300, y); await f.up();
    await stays('two fingers');
    // A finger that goes down the page scrolls it.
    await f.down(200, y); await f.move(190, y - 60); await f.move(120, y - 120);
    t.ok(!await walking(t), 'a scroll should not walk');
    await f.up();
    await stays('a scroll');
  },

  async 'the graph is still for reading'(t) {
    await t.open(seed());
    const f = await finger(t);
    const box = await t.page.locator('#chart').boundingBox();
    await f.down(60, box.y + 150);
    await f.move(330, box.y + 150, { steps: 24 });
    await t.see('#remainingLabel', /^Left on Mar 2\d/);
    t.ok(!await walking(t), 'reading should not walk');
    await f.up();
    await t.see(month, 'Mar 2031');
    await t.see('#remaining', '$840.00');
    // A finger that lands on moving land reads the month it comes to rest in.
    await t.page.tap('#nextMonth');
    await f.down(200, box.y + 150);
    await f.move(215, box.y + 150, { steps: 4 });
    t.ok(await t.page.evaluate(() => !document.querySelector('#heroHead').matches('.is-reading')), 'moving land should not be read');
    await still(t);
    await f.move(290, box.y + 150, { steps: 8 });
    await t.see('#remainingLabel', /^Left on Apr \d+/);
    await f.up();
    await t.see('#remaining', '$1,050.00');
  },

  async 'the arrows walk too, as fast as they are tapped'(t) {
    await t.open(seed());
    for (let i = 0; i < 5; i += 1) await t.click('#nextMonth');
    await t.see(month, 'Aug 2031');
    await still(t);
    await t.click('#prevMonth');
    await t.page.waitForTimeout(80);
    t.ok(await walking(t), 'an arrow should walk');
    // Whatever else is tapped finds the month it was heading for.
    await t.click('[data-tab="expenses"]');
    await t.see(month, 'Jul 2031');
    await still(t);
    await t.click('[data-tab="home"]');
    await t.click('#monthLabel');
    await t.see(month, 'Mar 2031');
    // Keys work as before.
    await t.page.focus('#nextMonth');
    await t.page.keyboard.press('Enter');
    await t.see(month, 'Apr 2031');
    await still(t);
  },

  async 'the longer ranges, the other tabs and Reduce Motion keep the plain swipe'(t) {
    await t.open(seed({ settings: { payAsked: true, chartRange: '3M' } }));
    const [f, y] = [await finger(t), await numberY(t)];
    const swipe = async (at, want) => {
      await f.down(330, at); await f.move(200, at);
      t.ok(!await walking(t), 'this swipe should not walk');
      await f.up();
      await t.see(month, want);
    };
    await swipe(y, 'Apr 2031');
    await t.click('[data-tab="expenses"]');
    await swipe(40, 'May 2031');
    await t.click('[data-tab="home"]');
    await t.click('#ranges [data-range="1M"]');
    await t.page.emulateMedia({ reducedMotion: 'reduce' });
    await swipe(y, 'Jun 2031');
  },

  async 'every pay schedule walks over its own payday'(t) {
    const pay = (schedule) => seed({ paySchedule: { startBudget: true, ask: true, ...schedule } });
    const cases = [
      [pay({ kind: 'monthly', days: [12], weekend: 'before' }), /^Left until payday, Apr 11$/, /^Left until payday, May 12$/],
      [pay({ kind: 'monthly', days: [12], weekend: 'after' }), /^Left until payday, Apr 14$/, /^Left until payday, May 12$/],
      [pay({ kind: 'monthly', days: [31], weekend: null }), /^Left until payday, Mar 31$/, /^Left until payday, Apr 30$/],
      [pay({ kind: 'semimonthly', days: [3, 18], weekend: 'before' }), /^Left /, /^Left /],
      [pay({ kind: 'biweekly', anchor: '2031-03-07' }), /^Left /, /^Left /],
      [pay({ kind: 'weekly', anchor: '2031-03-07' }), /^Left /, /^Left /],
    ];
    for (const [data, here, next] of cases) {
      await t.open(data);
      const [f, y] = [await finger(t), await numberY(t)];
      await t.see('#remainingLabel', here);
      await f.down(340, y); await f.move(90, y); await f.up();
      await still(t);
      await t.see('#remainingLabel', next);
      const walked = await t.page.$eval('#chart', (e) => e.innerHTML);
      const number = await t.page.textContent('#remaining');
      await t.page.emulateMedia({ reducedMotion: 'reduce' });
      await t.click('#prevMonth');
      await t.click('#nextMonth');
      t.ok(await t.page.$eval('#chart', (e) => e.innerHTML) === walked && await t.page.textContent('#remaining') === number, 'a walked month should look like one opened with a tap');
      await t.page.emulateMedia({ reducedMotion: 'no-preference' });
    }
  },

  async 'hidden amounts, a month over budget and a month without one'(t) {
    await t.open(seed({ budgets: { '2031-01': 2400, '2031-04': 900 } }));
    const [f, y] = [await finger(t), await numberY(t)];
    await t.click('#hideBtn');
    const rest = await t.page.textContent('#remaining');
    await f.down(340, y); await f.move(160, y);
    t.ok(await t.page.textContent('#remaining') === rest && !/\d/.test(rest), 'a hidden number should stay hidden on the way');
    await f.move(90, y); await f.up();
    await still(t);
    await t.see('#remainingLabel', 'Over budget by');
    await t.click('#hideBtn');
    await t.see('#remaining', '$450.00');
    t.ok(await t.page.$eval('#remaining', (e) => e.matches('.is-negative')), 'a month over budget should be marked');
    await f.down(60, y); await f.move(300, y); await f.up();
    await still(t);
    await t.see('#remaining', '$840.00');
    t.ok(!await t.page.$eval('#remaining', (e) => e.matches('.is-negative')), 'the mark should go');
    // Nothing is known about these months, and years away there is still a next one.
    await t.open(null);
    const lower = await numberY(t); // the first questions stand above it
    await f.down(340, lower); await f.move(90, lower); await f.up();
    await t.see(month, 'Apr 2031');
    await still(t);
    await t.see('#remaining', '$0.00');
  },

  async 'the phone is turned in the middle of a walk'(t) {
    await t.open(seed());
    const [f, y] = [await finger(t), await numberY(t)];
    await f.down(340, y); await f.move(200, y);
    t.ok(await walking(t), 'it should be on its way');
    await t.page.setViewportSize({ width: 844, height: 390 });
    await still(t);
    await f.up();
    await t.see(month, 'Mar 2031');
    await t.see('#remaining', '$840.00');
    const [w, drawn] = await t.page.$eval('#chart svg', (s) => [s.getBoundingClientRect().width, s.viewBox.baseVal.width]);
    t.ok(Math.abs(w - drawn) < 1, `the land should fit the new screen, got ${drawn} for ${w}`);
  },

  async 'the walk shows itself once, when nothing else is going on'(t) {
    const moves = () => t.page.evaluate(() => new Promise((done) => {
      const seen = new Set();
      const until = performance.now() + 2200;
      const look = () => { seen.add(document.querySelector('.walk-land')?.style.transform); if (performance.now() < until) requestAnimationFrame(look); else done([seen.size, document.querySelector('#remaining').textContent]); };
      look();
    }));
    await t.open(seed(), { hints: true });
    await t.page.waitForTimeout(1500);
    t.ok(!await told(t), 'it should not come right away');
    // Whoever is busy is left alone: a finger that rests on the graph, and a sheet.
    const reader = await finger(t);
    const graph = await t.page.locator('#chart').boundingBox();
    await reader.down(150, graph.y + 120); await reader.move(200, graph.y + 120);
    await t.page.waitForTimeout(3000);
    t.ok(!await told(t) && !await walking(t), 'it should not come under a finger');
    await reader.up();
    await t.click('#addFab');
    await t.page.waitForTimeout(3000);
    t.ok(!await told(t), 'it should not come over a sheet');
    await t.click('#padDialog [data-close]');
    await tells(t);
    const [frames, number] = await moves();
    t.ok(frames > 10 && number === '$840.00', `the land should lean over and the number stay, got ${frames} places and ${number}`);
    await still(t);
    await t.see(month, 'Mar 2031');
    await t.page.reload();
    await t.page.waitForTimeout(3600);
    t.ok(!await told(t), 'it should come only once');
  },

  async 'the walk does not show itself to whoever knows it, or without a budget'(t) {
    await t.open(seed(), { hints: true });
    const [f, y] = [await finger(t), await numberY(t)];
    await f.down(340, y); await f.move(90, y); await f.up();
    await still(t);
    await t.page.waitForTimeout(3600);
    t.ok(!await told(t), 'it should not come after it was used');
    // Only words with Reduce Motion, and nothing in an app without a budget.
    await t.page.emulateMedia({ reducedMotion: 'reduce' });
    await t.open(seed(), { hints: true });
    await tells(t);
    t.ok(!await walking(t) && !await t.page.$('.ridge-walk'), 'nothing should move');
    await t.open(null, { hints: true });
    await t.page.waitForTimeout(3600);
    t.ok(!await told(t), 'an empty app asks for the budget first');
  },
};
