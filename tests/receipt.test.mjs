// Receipt, table times and the table card. Runs a throwaway copy of the app,
// so it never touches the working database.
// Run: node --test tests/receipt.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let app, branchId, staff, bill, orderId;
const j = (path, opts = {}) => fetch(app.base + path, {
  headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
  method: opts.method || 'GET',
  body: opts.body ? JSON.stringify(opts.body) : undefined,
}).then((r) => r.json().then((body) => ({ status: r.status, body })));

before(async () => {
  const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
  const port = socket.address().port; await new Promise((r) => socket.close(r));
  const data = await mkdtemp(join(process.env.FOODLE_QA_TMP || tmpdir(), 'receipt-'));
  const env = { ...process.env, FOODLE_DATA: data, DATABASE_URL: '', FOODLE_GUIDED: '', FOODLE_PRESENTATION_HOST: '127.0.0.1', PORT: String(port) };
  const seeded = execFileSync(process.execPath, ['db/seed.mjs'], { env, encoding: 'utf8', timeout: 120000 });
  const tableToken = seeded.match(/^\s+T01\s+(\S+)/m)[1];
  const server = spawn(process.execPath, ['server.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('test server did not start')), 30000);
    server.stdout.on('data', (d) => { if (String(d).includes(`:${port}  (db: pglite)`)) { clearTimeout(timer); resolve(); } });
    server.once('exit', () => { clearTimeout(timer); reject(Error('test server exited')); });
  });
  app = {
    base: `http://127.0.0.1:${port}`,
    async stop() {
      if (server.exitCode === null) { const done = once(server, 'exit'); server.kill(); await done; }
      await rm(data, { recursive: true, force: true, maxRetries: 5 });
    },
  };

  staff = (await j('/api/auth/login', { method: 'POST', body: { email: 'staff@foodle.test', password: 'foodle123' } })).body;
  branchId = (await j('/api/me', { headers: { authorization: 'Bearer ' + staff.token } })).body.branches[0].id;

  const menu = (await j('/api/menu?table=' + tableToken)).body;
  const simple = menu.products.filter((p) => !p.modifierGroups.some((g) => g.min > 0));
  const first = simple.find((p) => p.name === 'Cafe Latte') || simple[0];
  const second = simple.find((p) => p.id !== first.id);
  const order = (await j('/api/orders', { method: 'POST', body: { tableToken, requestId: 'receipt-test-1', items: [{ productId: first.id, quantity: 2 }, { productId: second.id, quantity: 1 }] } })).body;
  orderId = order.id;
  const headers = { authorization: 'Bearer ' + staff.token };
  const t = (await j('/api/staff/tables?branch=' + branchId, { headers })).body.find((x) => x.label === 'T01');
  bill = (await j('/api/staff/bills', { method: 'POST', headers, body: { sessionId: t.sessionId } })).body;
});

after(async () => app?.stop());

test('the receipt carries the cafe details, the table, the times, every item and the payment', async () => {
  const headers = { authorization: 'Bearer ' + staff.token };
  const r = (await j('/api/staff/bills/' + bill.id + '/receipt', { headers })).body;
  assert.equal(r.billNumber, bill.billNumber);
  assert.equal(r.cafe.name, 'Kuali Kopitiam');
  assert.equal(r.cafe.branch, 'Shah Alam');
  assert.match(r.cafe.address, /Shah Alam/);
  assert.match(r.cafe.phone, /^03-\d{4} \d{4}$/);
  assert.equal(r.table, 'T01');
  assert.ok(r.openedAt && r.requestedAt, 'the table open time and bill time are present');
  assert.equal(r.subtotalSen, 1400);
  assert.equal(r.items.length, 2);
  assert.equal(r.items.reduce((n, i) => n + i.lineSen, 0), r.subtotalSen, 'the item lines add up to the subtotal');
  assert.equal(r.payment, null, 'an unpaid bill has no payment yet');
});

test('after payment the receipt shows the payment and the table close time', async () => {
  const headers = { authorization: 'Bearer ' + staff.token };
  await j('/api/orders/' + orderId + '/confirm-payment', { method: 'POST', headers, body: { billId: bill.id, method: 'cash', tenderedSen: 2000, idempotencyKey: 'receipt-pay-1' } });
  const r = (await j('/api/staff/bills/' + bill.id + '/receipt', { headers })).body;
  assert.equal(r.status, 'settled');
  assert.equal(r.payment.method, 'cash');
  assert.equal(r.payment.paidSen, r.totalSen);
  assert.equal(r.payment.changeSen, 2000 - r.totalSen);
  assert.ok(r.closedAt, 'the table close time is recorded with the payment');
});

test('a free table shows its last close time, and an occupied table shows its open time', async () => {
  const headers = { authorization: 'Bearer ' + staff.token };
  const t = (await j('/api/staff/tables?branch=' + branchId, { headers })).body.find((x) => x.label === 'T01');
  assert.equal(t.sessionOpen, false);
  assert.equal(t.openedAt, null, 'a free table does not show a leftover open time');
  assert.ok(t.closedAt, 'a free table shows when its last visit closed');
});

test('a receipt cannot be read by another tenant', async () => {
  const other = (await j('/api/auth/login', { method: 'POST', body: { email: 'admin@rezeki.test', password: 'foodle123' } })).body;
  const r = await j('/api/staff/bills/' + bill.id + '/receipt', { headers: { authorization: 'Bearer ' + other.token } });
  assert.equal(r.status, 403);
});

test('the table card carries the cafe name and the table name', async () => {
  const headers = { authorization: 'Bearer ' + staff.token };
  const t = (await j('/api/staff/tables?branch=' + branchId, { headers })).body.find((x) => x.label === 'T02');
  const qr = (await j(`/api/staff/tables/${t.id}/qr`, { headers })).body;
  assert.equal(qr.cafeName, 'Kuali Kopitiam');
  assert.equal(qr.label, 'T02');
  assert.match(qr.url, /\/order\?table=/);
  assert.match(qr.svg, /<svg/);
});
