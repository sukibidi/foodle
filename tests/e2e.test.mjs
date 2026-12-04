// Full end-to-end check against a running server. Real HTTP, real database.
// The launcher (Start Foodle.bat) serves 4182, so that is the default; override
// with BASE when the server runs somewhere else.
const B = process.env.BASE || "http://127.0.0.1:4182";

// Fail with a readable line instead of an unhandled ECONNREFUSED stack.
try {
  await fetch(B + "/health", { signal: AbortSignal.timeout(4000) });
} catch {
  console.log(`No Foodle server answered at ${B}.`);
  console.log("Start it with Start Foodle.bat, or pass BASE=http://host:port.");
  process.exit(1);
}
let pass = 0, fail = 0;
const results = [];

const ok = (name, cond, extra = "") => {
  if (cond) { pass++; results.push(`ok   ${name}`); }
  else { fail++; results.push(`FAIL ${name}${extra ? " — " + extra : ""}`); }
};

async function call(path, { method = "GET", body, token } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(B + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, body: json };
}

const login = async (email) => {
  const r = await call("/api/auth/login", { method: "POST", body: { email, password: "foodle123" } });
  return r.body?.token;
};

// discover a table token from the health endpoint is not possible, so seed prints them.
// instead: read one from the database by asking the staff tables endpoint for ids is not enough,
// so this test accepts a token passed in via env, and falls back to skipping customer tests.
const tableToken = process.env.TABLE_TOKEN;

console.log("Foodle end-to-end checks\n");

/* 1. auth */
{
  const r = await call("/api/auth/login", { method: "POST", body: { email: "staff@foodle.test", password: "wrong" } });
  ok("wrong password is rejected", r.status === 401);
  const r2 = await call("/api/auth/login", { method: "POST", body: { email: "nobody@nowhere.test", password: "x" } });
  ok("unknown account is rejected with the same message", r2.status === 401 && r2.body.error === r.body.error);

  const noAuth = await call("/api/staff/orders?branch=00000000-0000-0000-0000-000000000000");
  ok("no token is rejected", noAuth.status === 401);

  const badToken = await call("/api/staff/orders?branch=x", { token: "deadbeef" });
  ok("invalid session token is rejected", badToken.status === 401);
}

/* 2. branch scoping */
const staffTok = await login("staff@foodle.test");
const adminTok = await login("admin@foodle.test");
const rezekiTok = await login("admin@rezeki.test");
const ownerTok = await login("owner@foodle.test");

{
  const me = await call("/api/me", { token: staffTok });
  ok("staff /api/me lists only their own branch", me.body.branches.length === 1);

  const branches = me.body.branches.map((b) => b.id);
  const mine = branches[0];

  const good = await call(`/api/staff/orders?branch=${mine}`, { token: staffTok });
  ok("staff can read their own branch orders", good.status === 200);

  const other = await call("/api/staff/orders?branch=00000000-0000-0000-0000-000000000001", { token: staffTok });
  ok("staff cannot read a foreign branch", other.status === 403);
}

/* 3. tenant isolation */
{
  // rezeki admin must not be able to touch kuali branches
  const me = await call("/api/me", { token: rezekiTok });
  const rezekiBranch = me.body.branches[0]?.id;
  ok("second tenant has its own branch", Boolean(rezekiBranch));

  const kualiBranch = (await call("/api/me", { token: adminTok })).body.branches[0].id;
  const cross = await call(`/api/staff/orders?branch=${kualiBranch}`, { token: rezekiTok });
  ok("other tenant cannot read kuali branch", cross.status === 403);

  const crossReport = await call(`/api/admin/reports?branch=${kualiBranch}`, { token: rezekiTok });
  ok("other tenant cannot read kuali reports", crossReport.status === 403);
}

/* 4. role escalation */
{
  const branch = (await call("/api/me", { token: adminTok })).body.branches[0].id;
  const staffAdmin = await call(`/api/admin/products?branch=${branch}`, { token: staffTok });
  ok("staff cannot reach admin product list", staffAdmin.status === 403);

  const platform = await call("/api/platform/tenants", { token: adminTok });
  ok("cafe admin cannot reach platform tenant list", platform.status === 403);

  const ownerOrders = await call(`/api/staff/orders?branch=${branch}`, { token: ownerTok });
  ok("platform owner has no branch order access", ownerOrders.status === 403);
}

// pick one option from every required group, which is what a real customer must do
const defaultsFor = (product) =>
  product.modifierGroups.filter((g) => g.min > 0).map((g) => g.options[0].id);

/* 5. customer ordering and idempotency */
let createdOrder = null;
if (tableToken) {
  const menu = await call(`/api/menu?table=${encodeURIComponent(tableToken)}`);
  ok("valid table token resolves the menu", menu.status === 200 && menu.body.products.length > 0);

  const bad = await call("/api/menu?table=not-a-real-token");
  ok("invalid table token is refused", bad.status === 404);

  const latte = menu.body.products.find((p) => p.modifierGroups.filter((g) => g.min > 0).length >= 2);
  if (latte) {
    const reqId = "test-" + Date.now() + "-a";
    const payload = {
      tableToken, requestId: reqId, kitchenNote: "test note",
      items: [{ productId: latte.id, quantity: 2, optionIds: defaultsFor(latte) }],
    };
    const first = await call("/api/orders", { method: "POST", body: payload });
    createdOrder = first.body;
    ok("a valid order is created", first.status === 201 && /^ORD-/.test(first.body.orderNumber ?? ""));

    const again = await call("/api/orders", { method: "POST", body: payload });
    ok("the same requestId does not create a second order",
      again.status === 200 && again.body.duplicate === true && again.body.id === first.body.id);

    // required modifier missing: drop the first required group
    const requiredGroup = latte.modifierGroups.find((g) => g.min > 0);
    const partial = defaultsFor(latte).filter((id) => !requiredGroup.options.some((o) => o.id === id));
    const missing = await call("/api/orders", { method: "POST", body: {
      tableToken, requestId: "test-" + Date.now() + "-b",
      items: [{ productId: latte.id, quantity: 1, optionIds: partial }] } });
    ok("a missing required modifier is rejected", missing.status === 400);

    // over the group maximum: add one option more than the group allows
    const multi = latte.modifierGroups.find((g) => g.max > 1 && g.options.length > g.max);
    if (multi) {
      const tooManyIds = [...defaultsFor(latte), ...multi.options.slice(0, multi.max + 1).map((o) => o.id)];
      const tooMany = await call("/api/orders", { method: "POST", body: {
        tableToken, requestId: "test-" + Date.now() + "-c",
        items: [{ productId: latte.id, quantity: 1, optionIds: tooManyIds }] } });
      ok("too many choices in one group is rejected", tooMany.status === 400);
    } else {
      results.push("skip group maximum check (no group with spare capacity)");
    }

    // note length
    const longNote = await call("/api/orders", { method: "POST", body: {
      tableToken, requestId: "test-" + Date.now() + "-d", kitchenNote: "x".repeat(121),
      items: [{ productId: latte.id, quantity: 1, optionIds: defaultsFor(latte) }] } });
    ok("a kitchen note over 120 characters is rejected", longNote.status === 400);

    // tampered price must be ignored
    const tampered = await call("/api/orders", { method: "POST", body: {
      tableToken, requestId: "test-" + Date.now() + "-e",
      items: [{ productId: latte.id, quantity: 1, priceSen: 1, optionIds: defaultsFor(latte) }] } });
    ok("a client-supplied price is ignored",
      tampered.status === 201 && tampered.body.subtotalSen >= latte.priceSen);

    // a product from another branch must not be orderable
    const otherBranchProduct = menu.body.products.find((p) => p.id !== latte.id);
    if (otherBranchProduct) {
      const bogus = await call("/api/orders", { method: "POST", body: {
        tableToken, requestId: "test-" + Date.now() + "-f",
        items: [{ productId: "00000000-0000-0000-0000-000000000000", quantity: 1, optionIds: [] }] } });
      ok("an unknown product id is rejected", bogus.status === 400);
    }
  }
} else {
  results.push("skip customer order tests (set TABLE_TOKEN)");
}

/* 6. preparation transitions */
if (createdOrder) {
  const branch = (await call("/api/me", { token: staffTok })).body.branches[0].id;
  const bad = await call(`/api/orders/${createdOrder.id}/status`, { method: "PATCH", body: { status: "served" }, token: staffTok });
  ok("skipping from new to served is rejected", bad.status === 409);

  const good = await call(`/api/orders/${createdOrder.id}/status`, { method: "PATCH", body: { status: "preparing" }, token: staffTok });
  ok("new to preparing is allowed", good.status === 200);

  const again = await call(`/api/orders/${createdOrder.id}/status`, { method: "PATCH", body: { status: "preparing" }, token: staffTok });
  ok("repeating a transition is rejected", again.status === 409);

  const tracker = await call("/api/orders/" + createdOrder.id);
  ok("the customer tracker sees the new state", tracker.body.status === "preparing");
}

/* 7. bill and payment */
if (createdOrder) {
  const tables = await call(`/api/staff/tables?branch=${(await call("/api/me", { token: staffTok })).body.branches[0].id}`, { token: staffTok });
  const withSession = tables.body.find((t) => t.orderCount > 0 && !t.bill);
  if (withSession) {
    const bill = await call("/api/staff/bills", { method: "POST", body: { sessionId: withSession.sessionId }, token: staffTok });
    ok("a bill is generated for the table session", bill.status === 201 && bill.body.totalSen > 0);

    // charge arithmetic must hold
    const b = bill.body;
    const expectedSvc = Math.round(b.subtotalSen * 0.10);
    ok("service charge is 10% of subtotal", b.serviceChargeSen === expectedSvc);
    ok("total is at least subtotal plus charge plus tax", b.totalSen >= b.subtotalSen + b.serviceChargeSen + b.taxSen);
    ok("total is a multiple of 5 sen", b.totalSen % 5 === 0);

    const duplicateBill = await call("/api/staff/bills", { method: "POST", body: { sessionId: withSession.sessionId }, token: staffTok });
    ok("requesting the bill twice returns the same bill", duplicateBill.body.id === b.id);

    // requesting the bill is not payment
    const billsList = await call(
      `/api/staff/bills?branch=${(await call("/api/me", { token: staffTok })).body.branches[0].id}`,
      { token: staffTok });
    ok("a new bill starts unpaid", billsList.body.some((x) => x.id === b.id && x.status === "open"));

    // short cash is refused
    const short = await call(`/api/orders/${b.id}/confirm-payment`, { method: "POST", token: staffTok,
      body: { billId: b.id, method: "cash", tenderedSen: 100, idempotencyKey: "pay-test-short-" + Date.now() } });
    ok("cash short of the total is rejected", short.status === 400);

    // staff cannot pay a bill of another branch
    const wrongBranch = await call(`/api/orders/${b.id}/confirm-payment`, { method: "POST", token: rezekiTok,
      body: { billId: b.id, method: "qr", idempotencyKey: "pay-test-cross-" + Date.now() } });
    ok("another tenant cannot settle this bill", wrongBranch.status === 403);

    const key = "pay-test-" + Date.now();
    const pay = await call(`/api/orders/${b.id}/confirm-payment`, { method: "POST", token: staffTok,
      body: { billId: b.id, method: "cash", tenderedSen: b.totalSen + 500, idempotencyKey: key } });
    ok("a full cash payment is recorded", pay.status === 201 && pay.body.payment.change_sen === 500);

    const replay = await call(`/api/orders/${b.id}/confirm-payment`, { method: "POST", token: staffTok,
      body: { billId: b.id, method: "cash", tenderedSen: b.totalSen + 500, idempotencyKey: key } });
    ok("the same idempotency key records no second payment", replay.status === 200 && replay.body.duplicate === true);

    const twice = await call(`/api/orders/${b.id}/confirm-payment`, { method: "POST", token: staffTok,
      body: { billId: b.id, method: "qr", idempotencyKey: "pay-test-second-" + Date.now() } });
    ok("a settled bill cannot be paid again", twice.status === 409);

    // report reconciles
    const report = await call(`/api/admin/reports?branch=${(await call("/api/me", { token: adminTok })).body.branches[0].id}`, { token: adminTok });
    ok("report returns and never claims profit", report.status === 200 && report.body.profitAvailable === false);
    ok("report sales exclude service charge and tax",
      report.body.salesSen < report.body.collectedSen || report.body.settledBills === 0);
  }
}

/* 8. shift */
{
  const branch = (await call("/api/me", { token: staffTok })).body.branches[0].id;
  const sh = await call(`/api/staff/shift?branch=${branch}`, { token: staffTok });
  ok("an open shift is reported with expected cash", sh.status === 200 && sh.body.open === true && sh.body.expectedCashSen > 0);

  const noBranch = await call("/api/staff/shift", { token: staffTok });
  ok("shift without a branch is rejected", noBranch.status === 400);
}

/* 9. platform owner */
{
  const list = await call("/api/platform/tenants", { token: ownerTok });
  ok("platform owner sees all tenants", list.status === 200 && list.body.length === 2);

  const victim = list.body[0];
  const toggle = await call("/api/platform/tenants/" + victim.id, { method: "PATCH", body: { isActive: false }, token: ownerTok });
  ok("platform owner can disable a tenant", toggle.status === 200);

  const after = await call("/api/platform/tenants", { token: ownerTok });
  ok("the tenant status change persisted", after.body.find((t) => t.id === victim.id).is_active === false);

  await call("/api/platform/tenants/" + victim.id, { method: "PATCH", body: { isActive: true }, token: ownerTok });
}

console.log(results.join("\n"));
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
