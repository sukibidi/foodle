import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const admin = readFileSync(new URL('../src/AdminApp.jsx', import.meta.url), 'utf8');

test('sales overview puts the trend chart before its date controls and the summary last', () => {
  const chart = admin.indexOf('<SalesLine');
  const slider = admin.indexOf('<PeriodSlider');
  const otherCharts = admin.indexOf('className="chart-pair"');
  const summary = admin.indexOf('aria-label="Sales summary"');
  assert.ok(chart >= 0 && chart < slider && slider < otherCharts && otherCharts < summary);
});

test('custom dates are applied together instead of fetching on each date edit', () => {
  assert.match(admin, /<form[^>]+onSubmit=\{applyCustomRange\}/);
  assert.match(admin, /type="submit"[^>]*>Apply dates/);
});
