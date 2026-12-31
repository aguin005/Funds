import { readFileSync } from 'node:fs';

// The one suite with the service worker on, for the offline test.
export const context = { serviceWorkers: 'allow', permissions: ['clipboard-read', 'clipboard-write'] };

const seed = {
  budgets: { '2031-03': 1270 },
  expenses: [{ id: 'o', name: 'Orchard dues', type: 'bill', payment: 72, dueDay: 28, start: '2031-03', recurring: true }],
  settings: { payAsked: true },
};
const names = (d) => d.expenses.map((e) => e.name);

async function download(t, sel) {
  const [file] = await Promise.all([t.page.waitForEvent('download'), t.click(sel)]);
  return { path: await file.path(), text: readFileSync(await file.path(), 'utf8') };
}

export default {
  async 'exports a backup, erases, and imports it again'(t) {
    await t.open(seed, { hash: '#settings' });
    const backup = await download(t, '#exportBtn');
    await t.see('#toastText', 'Backup exported');
    await t.click('#eraseBtn');
    await t.saved(names, []);
    await t.page.setInputFiles('#importFile', { name: 'no.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await t.see('#toastText', 'That file is not a Funds backup');
    await t.page.setInputFiles('#importFile', backup.path);
    await t.see('#importSummary', /1 bill, 0 purchases, 0 goals, and a \$1,270\.00 monthly budget/);
    await t.click('#importConfirm');
    await t.saved(names, ['Orchard dues']);
  },

  async 'a backup is named after today here, and shows its own currency before it comes in'(t) {
    // 8:30 in the evening of March 31 in Chicago is already April 1 in UTC.
    await t.open(seed, { hash: '#settings', now: '2031-04-01T01:30:00Z' });
    const [file] = await Promise.all([t.page.waitForEvent('download'), t.click('#exportBtn')]);
    t.ok(file.suggestedFilename() === 'funds-backup-2031-03-31.json', `the backup was named ${file.suggestedFilename()}`);
    const euros = { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...seed, settings: { currency: 'EUR' } })) };
    await t.page.setInputFiles('#importFile', euros);
    await t.see('#importSummary', /a €1,270\.00 monthly budget/);
    await t.click('#importDialog .btn[data-close]');
    await t.click('#hideSwitch');
    await t.page.setInputFiles('#importFile', euros);
    await t.see('#importSummary', /a •••• monthly budget/);
  },

  // Presses each tab where it shows, so anything lying over the tabs is found.
  async 'the tabs work after every way of bringing data in'(t) {
    const tabs = async (how) => {
      for (const name of ['home', 'expenses', 'insights', 'settings']) {
        const box = await t.page.locator(`#tabbar [data-tab="${name}"]`).boundingBox();
        await t.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        const open = await t.page.evaluate(() => document.querySelector('.screen:not([hidden])').dataset.screen);
        t.ok(open === name, `after ${how}, the ${name} tab opened ${open}`);
      }
    };
    await t.open(seed, { hash: '#settings' });
    await t.click('#sendBtn');
    await t.click('#copyCode');
    await t.see('#toastText', /^Code copied/);
    const code = await t.page.evaluate(() => navigator.clipboard.readText());
    const file = { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) };

    await t.open(null, { hash: '#settings' });
    await t.page.setInputFiles('#importFile', file);
    await t.click('#importConfirm');
    await tabs('a backup file');

    await t.click('#receiveBtn');
    await t.page.fill('#pasteCode', code);
    await t.click('#useCode');
    await t.click('#importConfirm');
    await tabs('a pasted code');

    // A scanned link can arrive while a sheet is open. That sheet used to stay behind, over the tabs.
    await t.click('[data-tab="home"]');
    await t.click('#addFab');
    await t.shown('#padDialog');
    await t.page.evaluate((x) => { location.hash = x.slice(x.indexOf('#')); }, code);
    await t.click('#importConfirm');
    await tabs('a link over an open sheet');
  },

  async 'the bars are laid out anew when the keyboard closes'(t) {
    await t.open(seed, { hash: '#settings' });
    const got = await t.page.evaluate(async () => {
      const v = window.visualViewport;
      const bar = document.querySelector('#tabbar');
      const seen = [];
      new MutationObserver((list) => list.forEach(() => seen.push(bar.style.display))).observe(bar, { attributes: true, attributeFilter: ['style'] });
      scrollTo(0, 120);
      const from = scrollY;
      const resize = async (height) => {
        Object.defineProperty(v, 'height', { configurable: true, value: height });
        v.dispatchEvent(new Event('resize'));
        await new Promise((r) => setTimeout(r, 80));
      };
      await resize(innerHeight - 40); // only Safari's toolbar
      const toolbar = seen.length;
      await resize(innerHeight - 320);
      const opened = seen.length;
      await resize(innerHeight);
      return { toolbar, opened, closed: seen.length, shown: getComputedStyle(bar).display !== 'none', moved: scrollY - from };
    });
    t.ok(got.toolbar === 0 && got.opened === 0 && got.closed > 0, `only a closing keyboard should do it, got ${JSON.stringify(got)}`);
    t.ok(got.shown && got.moved === 0, `the bar should show and the page stay, got ${JSON.stringify(got)}`);
  },

  async 'moves data with a copied code'(t) {
    await t.open(seed, { hash: '#settings' });
    await t.click('#sendBtn');
    await t.click('#copyCode');
    await t.see('#toastText', /^Code copied/);
    const code = await t.page.evaluate(() => navigator.clipboard.readText());
    await t.open(null, { hash: '#settings' });
    await t.click('#receiveBtn');
    await t.page.fill('#pasteCode', 'nonsense');
    await t.click('#useCode');
    await t.see('#receiveError', /^That is not a Funds code/);
    await t.page.fill('#pasteCode', code);
    await t.click('#useCode');
    await t.click('#importConfirm');
    await t.saved(names, ['Orchard dues']);
  },

  async 'hidden amounts stay hidden, while widget and calendar get real ones'(t) {
    await t.open(seed);
    await t.click('#hideBtn');
    await t.see('#remaining', '$••••');
    await t.page.reload();
    await t.see('#budgetValue', '$••••');
    await t.click('[data-tab="settings"]');
    await t.click('#copyWidget');
    await t.see('#toastText', /^Copied/);
    const widget = await t.page.evaluate(() => navigator.clipboard.readText());
    t.ok(widget.includes('Left to spend: $1,198.00') && widget.includes('Mar 1 to Mar 31'), `widget text was ${widget}`);
    await t.click('[data-tab="expenses"]');
    await t.click('#calendarBtn');
    const { text } = await download(t, '#calendarForm [type="submit"]');
    t.ok(/DTSTART;VALUE=DATE:20310328\r\nDTEND.*\r\nRRULE:FREQ=MONTHLY;BYMONTHDAY=28\r\nSUMMARY:Orchard dues due: \$72\.00/.test(text), `calendar was ${text}`);
  },

  async 'the calendar names the day of a one-time bill'(t) {
    const once = { id: 'x', name: 'Piano tuning', type: 'other', payment: 90, dueDay: 19, start: '2031-03', recurring: false };
    await t.open({ ...seed, expenses: [once] }, { hash: '#expenses' });
    await t.click('#calendarBtn');
    await t.see('#calendarDialog', /Piano tuning.*One time, Mar 19, 2031/);
  },

  async 'opens with no connection after one visit'(t) {
    await t.open(seed);
    await t.page.waitForFunction(() => navigator.serviceWorker.controller);
    // This load goes through the worker, which saves what it fetches.
    await t.page.reload();
    await t.page.waitForFunction(() => window.fundsReady);
    await t.page.context().setOffline(true);
    await t.page.reload();
    await t.see('#remaining', '$1,198.00');
    t.allow(/503 \(Offline\)/);
    const status = await t.page.evaluate(() => fetch('not-saved').then((r) => r.status));
    t.ok(status === 503, `offline, the worker should answer 503 for an unsaved file, got ${status}`);
  },
  async 'asks for all of its files together with the page'(t) {
    await t.open(seed);
    await t.page.waitForFunction(() => navigator.serviceWorker.controller);
    const context = t.page.context(), asked = new Set();
    context.on('request', (r) => { if (r.serviceWorker()) asked.add(new URL(r.url()).pathname.split('/').pop()); });
    let early = [];
    // Holds the page back and notes what the worker asks for in the meantime.
    await context.route((url) => url.pathname === '/Funds/', async (route) => {
      for (let i = 0; i < 40 && !asked.has('swipe.js'); i += 1) await new Promise((r) => setTimeout(r, 25));
      early = [...asked]; await route.continue();
    });
    await t.page.reload();
    await t.page.waitForFunction(() => window.fundsReady);
    t.ok(['app.js', 'logic.js', 'swipe.js'].every((f) => early.includes(f)), `before the page came, the worker had asked for: ${early.join(' ') || 'nothing'}`);
  },

  async 'downloads each file once on a first visit'(t) {
    // A visitor of its own, because a context with routes has no browser cache.
    const context = await t.page.context().browser().newContext(), page = await context.newPage();
    await page.goto(t.base.replace('Funds', 'Once'));
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    await context.close();
    const files = t.sent.filter((url) => /^\/Once\/.+\?v=/.test(url));
    t.ok(files.length && files.length === new Set(files).size, `${new Set(files).size} files were sent in full ${files.length} times`);
  },

  async 'right after a release, stops downloading the old files'(t) {
    const context = await t.page.context().browser().newContext(), page = await context.newPage(), stopped = [];
    await page.goto(t.base.replace('Funds', 'Next'));
    await page.waitForFunction(() => navigator.serviceWorker.controller);
    const old = await page.evaluate(() => document.querySelector('[rel="stylesheet"]').href.split('?')[1]);
    context.on('requestfailed', (r) => { if (r.url().endsWith(old)) stopped.push(r.url()); });
    // The page and its files now name a newer version, and the old files never arrive.
    await context.route('**/Next/**', async (route) => {
      if (route.request().url().endsWith(old)) return;
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replaceAll(old, 'v=999') });
    });
    await page.reload();
    await page.waitForFunction(() => window.fundsReady);
    t.ok(stopped.length === 13, `the worker stopped ${stopped.length} of 13 old files`);
    await context.close();
  },
};
