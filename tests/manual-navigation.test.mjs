import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manual = readFileSync(new URL('../public/manual.html', import.meta.url), 'utf8');

test('manual contents link to unique article headings', () => {
  const contents = manual.match(/<nav class="toc"[^>]*>([\s\S]*?)<\/nav>/)?.[1];
  assert.ok(contents, 'contents sidebar exists');
  const targets = [...contents.matchAll(/href="#([^"]+)"/g)].map(m => m[1]);
  const headings = [...manual.matchAll(/<h[23] id="([^"]+)"/g)].map(m => m[1]);
  assert.ok(targets.length > 0);
  for (const target of targets) assert.equal(headings.filter(id => id === target).length, 1, target);
});

test('the contents scroll away in the single-column manual layout', () => {
  assert.match(manual, /@media screen and \(max-width: 760px\)\s*\{\s*\.wrap\s*\{[^}]*\}\s*\.wrap > \.toc\s*\{\s*position: static;/);
});
