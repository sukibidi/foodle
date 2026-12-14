// The two buttons in the guest welcome panel keep readable text on hover.
// They used to turn white while the text stayed white, so the label vanished.
// No server is needed: the page is a fixture with the real stylesheets.
// Run: PLAYWRIGHT_CORE=playwright-core BROWSER_PATH=<browser> node --test tests/welcome-hover.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
let browser;
before(async () => { browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH }); });
after(async () => browser?.close());

const sheetNames = ['base.css', 'foodle.css', 'ordering.css', 'two-bar.css', 'service.css', 'app.css', 'pos.css', 'motion.css'];
const fixture = `<!doctype html><html><head><meta charset="utf-8">
${sheetNames.map((n) => `<link rel="stylesheet" href="/${n}">`).join('')}
</head><body class="work"><div class="pos-app"><main id="app" data-view="customer">
<div class="card customer-welcome">
  <button class="btn" type="submit" id="open-table">Open table</button>
  <button class="btn" type="button" id="demo-table">Open sample table →</button>
</div></main></div></body></html>`;

// Contrast between two colours, as a ratio (1 to 21), using the WCAG formula.
async function contrast(page, selector) {
  return page.locator(selector).evaluate((el) => {
    const s = getComputedStyle(el);
    const lum = (c) => {
      const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const a = lum(s.backgroundColor), b = lum(s.color);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
}

async function page(t) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(() => context.close());
  const p = await context.newPage();
  const root = join(process.cwd(), 'public');
  await p.route('**/*', async (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    try {
      await route.fulfill({ contentType: name.endsWith('.css') ? 'text/css' : 'text/html', body: name.endsWith('.css') ? await readFile(join(root, name)) : fixture });
    } catch { await route.fulfill({ status: 404 }); }
  });
  await p.goto('http://welcome.test/', { timeout: 5000 });
  await p.waitForTimeout(400);
  return p;
}

for (const [id, label] of [['#demo-table', 'Open sample table'], ['#open-table', 'Open table']]) {
  test(`${label} keeps readable text when hovered`, async (t) => {
    const p = await page(t);
    const rest = await contrast(p, id);
    await p.locator(id).hover();
    await p.waitForTimeout(450);
    const hovered = await contrast(p, id);
    assert.ok(rest >= 4.5, `at rest the contrast is ${rest.toFixed(1)}, it should be at least 4.5`);
    assert.ok(hovered >= 4.5, `on hover the contrast is ${hovered.toFixed(1)}, it should be at least 4.5`);
    assert.equal((await p.locator(id).textContent()).trim(), label === 'Open sample table' ? 'Open sample table →' : label);
  });
}
