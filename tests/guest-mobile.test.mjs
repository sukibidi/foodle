// Run with playwright-core installed (or PLAYWRIGHT_CORE pointing to its module).
// BROWSER_PATH may point at a local Chromium. No server, DB or live API is used.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
let browser, bundle;
before(async () => {
  bundle = (await build({ entryPoints: ['src/main.jsx'], bundle: true, write: false, minify: true, jsx: 'automatic', loader: { '.js': 'jsx' } })).outputFiles[0].contents;
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
});
after(async () => browser?.close());
async function fixture(t, width) {
  const page = await browser.newPage({ viewport: { width, height: 640 }, isMobile: true, hasTouch: true });
  t.after(() => page.context().close());
  const requests = [];
  const menu = { tenant: { name: 'Fixture cafe' }, branch: { name: 'North' }, table: { token: 'fixture', label: '01', id: 'test' }, charges: { taxBp: 0, serviceBp: 0 }, categories: [{ id: 'food', name: 'Food' }], products: Array.from({ length: 16 }, (_, i) => ({ id: `item${i}`, categoryId: 'food', name: `Dish ${i}`, available: true, modifierGroups: [], priceSen: 500 })) };
  const order = { id: 'fixture-order', orderNumber: 'FIXTURE', status: 'new', items: [{ name: 'Dish 0', qty: 1, unitPriceSen: 500 }] };
  await page.route('**/*', async route => {
    const { origin, pathname } = new URL(route.request().url());
    if (origin !== 'http://guest.test') return route.abort();
    if (pathname.startsWith('/api/')) {
      requests.push(route.request());
      if (pathname === '/api/menu') return route.fulfill({ json: menu });
      if (['/api/orders', '/api/orders/fixture-order'].includes(pathname)) return route.fulfill({ json: order });
      return route.fulfill({ status: 404 });
    }
    if (pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: Buffer.from(bundle) });
    if (pathname === '/order' || pathname === '/') return route.fulfill({ contentType: 'text/html', body: await readFile(`public/${pathname === '/' ? 'landing' : 'index'}.html`) });
    if (pathname === '/logo.svg') return route.fulfill({ contentType: 'image/svg+xml', body: await readFile('public/logo.svg') });
    if (/^\/[\w-]+\.css$/.test(pathname)) return route.fulfill({ contentType: 'text/css', body: await readFile('public' + pathname) });
    return route.fulfill({ status: 404 });
  });
  await page.goto('http://guest.test/');
  await page.evaluate(() => sessionStorage.setItem('foodle.staff.token', 'fixture-staff'));
  await page.goto('http://guest.test/order?table=fixture');
  await page.locator('.prod').first().waitFor();
  return { page, requests };
}
test('guest can leave a QR table and go home without signing out staff', async t => {
  const { page, requests } = await fixture(t, 320);
  const home = page.getByRole('link', { name: 'Foodle home' });
  assert.equal(await home.count(), 1, 'guest wordmark must be a named home link');
  await home.tap();
  await page.waitForURL('http://guest.test/');
  await page.goBack();
  await page.getByRole('button', { name: 'Add', exact: true }).first().tap();
  const leave = page.getByRole('button', { name: 'Leave table' });
  page.once('dialog', dialog => dialog.dismiss());
  await leave.tap();
  assert.equal(await page.locator('.cart-line').count(), 1);
  page.once('dialog', dialog => dialog.accept());
  await leave.tap();
  await page.locator('#table-code').waitFor();
  assert.equal(await page.locator('#table-code').inputValue(), '');
  assert.equal(new URL(page.url()).searchParams.has('table'), false);
  await page.reload();
  await page.locator('#table-code').waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('foodle.staff.token')), 'fixture-staff');
  assert.ok(requests.every(r => !r.headers().authorization && r.method() === 'GET'));
  await home.focus(); await page.keyboard.press('Enter');
  await page.waitForURL('http://guest.test/');
});
for (const width of [320, 390]) test(`cart shortcut yields to checkout at ${width}px`, async t => {
  const { page, requests } = await fixture(t, width);
  await page.getByRole('button', { name: 'Add', exact: true }).first().tap();
  const shortcut = page.getByRole('button', { name: /View cart/ });
  await shortcut.waitFor();
  // The bar pulses for about 0.4 s when it appears. Measure it at rest.
  await page.waitForFunction(() => !document.querySelector('.bag-shortcut')?.classList.contains('pulse-cart'), null, { timeout: 3000 });
  assert.ok(await shortcut.evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.height >= 44; }), 'shortcut is reachable without scrolling');
  await shortcut.tap({ timeout: 3000 });
  await shortcut.waitFor({ state: 'hidden', timeout: 2500 });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'cart-rail');
  await page.evaluate(() => window.scrollTo(0, 0));
  await shortcut.waitFor();
  const place = page.getByRole('button', { name: 'Place order' });
  await place.scrollIntoViewIfNeeded();
  await shortcut.waitFor({ state: 'hidden' });
  assert.ok(await place.evaluate(el => { const r = el.getBoundingClientRect(); return r.height >= 44 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el; }));
  await place.tap();
  await page.getByText('Order FIXTURE', { exact: true }).waitFor();
  const posts = requests.filter(r => r.method() === 'POST');
  assert.equal(posts.length, 1); assert.equal(posts[0].postDataJSON().tableToken, 'fixture');
});
