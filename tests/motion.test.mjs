// Motion regressions: the phone menu icon crossfade and the View cart pulse.
// Runs in a real browser with no server. The page is a small fixture that loads
// the real stylesheets and the real motion.js.
// Run: PLAYWRIGHT_CORE=playwright-core BROWSER_PATH=<browser> node --test tests/motion.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH }); });
after(async () => browser?.close());

const motion = (await readFile(join(process.cwd(), 'src/motion.js'), 'utf8')).replace(/^export /gm, '');
const fixture = `<!doctype html><html><head>
<link rel="stylesheet" href="/pos.css"><link rel="stylesheet" href="/motion.css">
</head><body class="work"><div class="pos-app pos-app--nav"><aside class="pos-nav" id="nav">
<div class="pos-nav-bar"><button type="button" class="pos-nav-toggle" id="toggle" aria-expanded="false" aria-controls="g">
<span class="fd-icon" aria-hidden="true"><span class="fd-icon-bars"><i></i></span><span class="fd-icon-close"></span></span><span id="word">Menu</span></button></div>
<nav class="pos-nav-groups" id="g"></nav></aside><div class="pos-main"><main id="app" data-view="customer"></main></div></div>
<script>
window.seen = [];
document.addEventListener('animationstart', (e) => window.seen.push(e.animationName));
document.getElementById('app').innerHTML = '<button type="button" class="bag-shortcut" id="bag">View cart (1) · RM4.45</button>';
document.getElementById('toggle').onclick = () => { const b = document.getElementById('toggle'); b.setAttribute('aria-expanded', b.getAttribute('aria-expanded') !== 'true'); };
// Like the real app: only the text inside the existing bar changes.
window.changeCart = (text) => { document.getElementById('bag').textContent = 'View cart (2) · ' + text; };
${motion}
</script></body></html>`;

async function page(t, width) {
  const context = await browser.newContext({ viewport: { width, height: 740 }, hasTouch: width < 800 });
  const p = await context.newPage();
  t.after(() => context.close());
  const root = join(process.cwd(), 'public');
  await p.route('**/*', async route => {
    const name = new URL(route.request().url()).pathname.slice(1);
    const types = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
    try {
      await route.fulfill({ contentType: types[name.split('.').pop()] || 'text/plain', body: name.endsWith('.html') ? fixture : await readFile(join(root, name)) });
    } catch { await route.fulfill({ status: 404 }); }
  });
  await p.goto('http://motion.test/fixture.html');
  return p;
}

const iconState = (p, which) => p.evaluate((w) => {
  const s = getComputedStyle(document.querySelector(`.pos-nav-toggle .fd-icon-${w}`));
  return { opacity: Number(s.opacity), blur: s.filter };
}, which);

for (const width of [320, 390]) {
  test(`menu icon crossfades at ${width}px`, async t => {
    const p = await page(t, width);
    const toggle = p.locator('#toggle');
    await p.waitForTimeout(350);
    const closed = { bars: await iconState(p, 'bars'), close: await iconState(p, 'close') };
    await toggle.click();
    await p.waitForTimeout(350);
    const open = { bars: await iconState(p, 'bars'), close: await iconState(p, 'close') };
    assert.equal(closed.bars.opacity, 1);
    assert.equal(closed.close.opacity, 0);
    assert.equal(open.bars.opacity, 0);
    assert.equal(open.close.opacity, 1);
    assert.match(open.bars.blur, /blur\(3px\)/, 'bars soften while they leave');
    assert.match(closed.close.blur, /blur\(3px\)/, 'the cross arrives sharpened');
    assert.equal(await p.locator('#word').textContent(), 'Menu');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.ok(await toggle.evaluate(el => el.getBoundingClientRect().height >= 44), '44px touch target');
  });
}

for (const width of [320, 390, 1280]) {
  test(`View cart pulses when the total changes at ${width}px`, async t => {
    const p = await page(t, width);
    await p.waitForTimeout(150);
    assert.deepEqual(await p.evaluate(() => window.seen.filter(n => n === 'fd-cart-pulse')), [], 'the first appearance does not pulse');
    await p.evaluate(() => window.changeCart('RM8.90'));
    await p.waitForTimeout(600);
    assert.deepEqual(await p.evaluate(() => window.seen.filter(n => n === 'fd-cart-pulse')), ['fd-cart-pulse']);
    assert.ok(await p.locator('#bag').evaluate(el => { const r = el.getBoundingClientRect(); return r.height >= 44 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; }), 'bar stays inside the screen');
  });
}

// The drawer behaviour is tested against the real app, so this part starts a
// throwaway copy of it on a free port.
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';

async function realApp() {
  const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = socket.address().port; await new Promise(r => socket.close(r));
  const data = await mkdtemp(join(process.env.FOODLE_QA_TMP || tmpdir(), 'motion-nav-'));
  const env = { ...process.env, FOODLE_DATA: data, DATABASE_URL: '', FOODLE_GUIDED: '', FOODLE_PRESENTATION_HOST: '127.0.0.1', PORT: String(port) };
  execFileSync(process.execPath, ['db/seed.mjs'], { env, encoding: 'utf8', timeout: 25000 });
  const server = spawn(process.execPath, ['server.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('test server did not start')), 20000);
    server.stdout.on('data', d => { if (String(d).includes(`:${port}  (db: pglite)`)) { clearTimeout(timer); resolve(); } });
    server.once('exit', () => { clearTimeout(timer); reject(Error('test server exited')); });
  });
  return { base: `http://127.0.0.1:${port}`, async stop() { if (server.exitCode === null) { const done = once(server, 'exit'); server.kill(); await done; } await rm(data, { recursive: true, force: true, maxRetries: 5 }); } };
}

test('the phone menu is a drawer that closes from outside, and wide menu links are 44px', async t => {
  const app = await realApp(); t.after(() => app.stop());
  const login = await (await fetch(app.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@foodle.test', password: 'foodle123' }) })).json();
  for (const width of [320, 390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 780 }, hasTouch: width < 800 });
    t.after(() => context.close());
    const p = await context.newPage();
    await p.addInitScript(({ login }) => { for (const [k, v] of Object.entries({ token: login.token, user: JSON.stringify(login.user), branch: '' })) sessionStorage.setItem('foodle.admin.' + k, v); }, { login });
    await p.goto(app.base + '/admin', { waitUntil: 'networkidle' });
    await p.waitForTimeout(500);
    const toggle = p.locator('.pos-nav-toggle');
    if (width > 760) {
      assert.equal(await p.locator('.pos-nav-dim').count(), 0, 'no dim layer on a wide screen');
      assert.ok((await p.locator('.pos-nav-item').evaluateAll(els => els.map(e => e.getBoundingClientRect().height))).every(h => h >= 44), `menu links are 44px at ${width}px`);
      assert.ok(await p.locator('.pos-nav .pos-brand').evaluate(el => el.getBoundingClientRect().height >= 44), `the wordmark is 44px at ${width}px`);
      continue;
    }
    await toggle.click(); await p.waitForTimeout(400);
    const drawer = await p.evaluate(() => { const n = document.querySelector('.pos-nav'), d = document.querySelector('.pos-nav-dim'); const r = n.getBoundingClientRect(); return { right: Math.round(r.right), vw: innerWidth, dim: !!d, dimAbovePage: d ? Number(getComputedStyle(d).zIndex) > 1 : false, dimBlur: d ? getComputedStyle(d).backdropFilter : '', brand: document.querySelector('.pos-nav .pos-brand').getBoundingClientRect().height, links: [...document.querySelectorAll('.pos-nav-item')].every(e => e.getBoundingClientRect().height >= 44), signOut: document.querySelector('.pos-signout').getBoundingClientRect().height }; });
    assert.ok(drawer.right < drawer.vw - 30, 'the drawer leaves part of the page visible');
    assert.ok(drawer.dim && drawer.dimAbovePage, 'the page behind the drawer is dimmed');
    assert.match(drawer.dimBlur, /blur\(\d+px\)/, 'the page behind the drawer is blurred');
    assert.ok(drawer.brand >= 44, 'the Foodle wordmark is a finger-sized link');
    assert.ok(drawer.links && drawer.signOut >= 44, 'menu links and Sign out are finger sized');
    await p.mouse.click(width - 12, 400); await p.waitForTimeout(300);
    assert.equal(await p.locator('.pos-nav-dim').count(), 0, 'tapping the dim layer closes the drawer');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.ok(await toggle.evaluate(el => document.activeElement === el), 'focus returns to the Menu button');
    await toggle.click(); await p.waitForTimeout(300);
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    assert.equal(await p.locator('.pos-nav-dim').count(), 0, 'Escape closes the drawer');
    await toggle.click(); await p.waitForTimeout(300);
    await p.locator('.pos-nav-item', { hasText: 'Products' }).click(); await p.waitForTimeout(300);
    assert.equal(await p.locator('.pos-nav-dim').count(), 0, 'choosing an item closes the drawer');
    assert.match(await p.locator('#workspace-label').textContent(), /Products/);
  }
});

test('reduced motion turns the effects off', async t => {
  const p = await page(t, 390);
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.waitForTimeout(100);
  await p.evaluate(() => window.changeCart('RM8.90'));
  await p.waitForTimeout(300);
  assert.equal(await p.locator('#bag').evaluate(el => getComputedStyle(el).animationName), 'none');
  const transition = await p.locator('.fd-icon-bars').evaluate(el => getComputedStyle(el).transitionDuration);
  assert.equal(transition, '0s', 'icon changes at once');
});
