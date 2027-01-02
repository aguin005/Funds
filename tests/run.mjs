// Usage: node tests/run.mjs [part of a suite file name]
import { execSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
process.env.TZ = 'America/Chicago';
const TESTS = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(TESTS);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const load = (dir) => createRequire(path.join(dir, 'x.js'))('playwright').chromium;
let chromium;
try { chromium = load(ROOT); } catch { chromium = load(execSync('npm root -g').toString().trim()); }
const files = readdirSync(TESTS).filter((f) => f.endsWith('.suite.mjs') && f.includes(process.argv[2] ?? '')).sort();
if (!files.length) { console.error(`No suite file name contains "${process.argv[2]}"`); process.exit(1); }
// Served under /Funds/ as in production. A test that counts downloads opens it under a name of its own.
const sent = []; // addresses answered with a whole file
const server = createServer((req, res) => {
  const name = new URL(req.url, 'http://x').pathname.replace(/^\/\w+\//, '') || 'index.html';
  const file = path.join(ROOT, name);
  let body;
  try { if (file.startsWith(ROOT + path.sep)) body = readFileSync(file); } catch { /* 404 */ }
  const etag = `"${body?.length}"`, same = body && req.headers['if-none-match'] === etag;
  if (!same) sent.push(req.url);
  res.writeHead(same ? 304 : body ? 200 : 404, { etag, 'content-type': MIME[path.extname(name)] ?? 'text/plain', 'cache-control': 'max-age=60' });
  res.end(same ? undefined : body);
});
// What a test gets: one page, and checks that wait up to 3 seconds for the thing itself.
function kit(page, base, count, allowed) {
  let opened = 0;
  // `got` and `holds` are expressions run in the page.
  const wait = (what, got, holds) => (count.checks += 1, page.waitForFunction(holds)
    .catch(async () => { throw new Error(`${what}, got ${JSON.stringify(await page.evaluate(got))}`); }));
  return {
    page, base, sent, click: (sel) => page.click(sel),
    // For an error the test causes on purpose.
    allow: (pattern) => allowed.push(pattern),
    async open(data, { now = '2031-03-18T10:00:00', hash = '', hints = false } = {}) {
      await page.clock.setFixedTime(new Date(now));
      // Seeds storage once, before the app starts, so a later reload keeps what the app saved.
      await page.addInitScript(([d, flag, h]) => {
        if (location.protocol !== 'http:' || sessionStorage.getItem(flag)) return;
        sessionStorage.setItem(flag, '1');
        localStorage.clear();
        // Gestures show themselves once, when nothing has happened for a while. Only their own tests wait for it.
        if (!h) localStorage.setItem('funds:known', '["walk","run"]');
        if (d) localStorage.setItem('funds:v1', JSON.stringify(d));
      }, [data, `seeded${++opened}`, hints]);
      await page.goto(`${base}?open=${opened}${hash}`);
      await page.waitForFunction(() => window.fundsReady);
    },
    async keys(text) { for (const k of text.split(' ')) await page.click(`#keypad [data-key="${k}"]`); },
    async see(sel, want) {
      const got = `(document.querySelector(${JSON.stringify(sel)})?.textContent.replace(/\\s+/g, ' ').trim() ?? null)`;
      const [shown, holds] = want instanceof RegExp ? [String(want), `${want}.test(${got} ?? '')`] : [JSON.stringify(want), `${got} === ${JSON.stringify(want)}`];
      await wait(`${sel}: wanted ${shown}`, got, holds);
    },
    async shown(sel, yes = true) {
      count.checks += 1; await page.locator(sel).first().waitFor({ state: yes ? 'visible' : 'hidden' });
    },
    // `pick` runs in the page on the saved data.
    async saved(pick, want) {
      const got = `(${pick})(JSON.parse(localStorage.getItem('funds:v1')))`;
      await wait(`saved ${pick}: wanted ${JSON.stringify(want)}`, got, `JSON.stringify(${got}) === ${JSON.stringify(JSON.stringify(want))}`);
    },
    ok(yes, message) { count.checks += 1; if (!yes) throw new Error(message); },
  };
}
async function runSuite(browser, base, file, shots) {
  const started = Date.now();
  const suite = await import(pathToFileURL(path.join(TESTS, file)));
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', timezoneId: process.env.TZ, reducedMotion: 'reduce', serviceWorkers: 'block', ...suite.context });
  context.setDefaultTimeout(3000);
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort()); // no outside hosts
  const count = { checks: 0 }, failures = [], tests = Object.entries(suite.default);
  for (const [name, test] of tests) {
    const page = await context.newPage();
    const errors = [], allowed = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    let timer;
    try {
      const limit = new Promise((_, no) => { timer = setTimeout(no, 30000, new Error('test ran over 30 seconds')); });
      await Promise.race([test(kit(page, base, count, allowed)), limit]);
      if (errors.some((e) => !allowed.some((a) => a.test(e)))) throw new Error('the page logged errors');
    } catch (err) {
      const shot = path.join(shots, `${file.split('.')[0]}-${failures.length + 1}.png`);
      const taken = await page.screenshot({ path: shot }).then(() => shot, () => 'none');
      failures.push(`${file} > ${name}\n  ${err.message}\n  page errors: ${errors.join(' | ') || 'none'}\n  screenshot: ${taken}`);
    }
    clearTimeout(timer);
    await Promise.all([context.setOffline(false), page.close()]);
  }
  await context.close();
  console.log(`${failures.length ? 'FAIL' : 'ok  '} ${file.padEnd(22)} ${tests.length - failures.length}/${tests.length} tests, ${count.checks} checks, ${((Date.now() - started) / 1000).toFixed(1)}s`);
  return failures;
}
let browser;
try {
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}/Funds/`;
  browser = await chromium.launch();
  const shots = mkdtempSync(path.join(tmpdir(), 'funds-tests-'));
  const results = await Promise.allSettled(files.map((f) => runSuite(browser, base, f, shots)));
  const failures = results.flatMap((r, i) => r.value ?? [`${files[i]} crashed\n  ${r.reason.stack}`]);
  if (failures.length) console.log(`\n${failures.join('\n\n')}`);
  process.exitCode = failures.length ? 1 : 0;
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
