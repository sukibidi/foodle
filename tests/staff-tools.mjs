// Table QR cards, stock movements, signup and the public pages.
// Runs against a live server, like tests/e2e.test.mjs. Checked by check-local.py.
const B = process.env.BASE || "http://localhost:4173";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log(`ok   ${name}`); }
  else { fail++; console.log(`FAIL ${name}${extra ? " — " + extra : ""}`); }
};

async function call(path, { method = "GET", body, token, raw = false } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const res = await fetch(B + path, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: "manual" });
  if (raw) return { status: res.status, text: await res.text(), headers: res.headers };
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, body: json };
}

const login = async (email, password = "foodle123") => {
  const r = await call("/api/auth/login", { method: "POST", body: { email, password } });
  return r.body?.token;
};

console.log("Foodle landing, table cards and stock checks\n");

/* ---------------------------------------------------------- public pages */

{
  const home = await call("/", { raw: true });
  ok("the root serves the landing page", home.status === 200 && home.text.includes("Register a business"));
  ok("the landing page is a self contained page", home.text.includes("--paper: #fff7ee") && !home.text.includes("<script src="));

  const register = await call("/register", { raw: true });
  ok("/register serves the same form", register.status === 200 && register.text.includes('id="form-up"'));

  for (const page of ["/policy", "/manual"]) {
    const r = await call(page, { raw: true });
    ok(`${page} is served`, r.status === 200 && r.text.length > 3000, String(r.status));
  }

  const terms = await call("/terms", { raw: true });
  ok("/terms redirects to the policy page", terms.status === 302 && String(terms.headers.get("location")).includes("/policy"));

  const summary = await call("/api/public/summary");
  ok("the public summary returns counts only", summary.status === 200
    && typeof summary.body.cafes === "number"
    && Object.keys(summary.body).sort().join(",") === "branches,cafes,products");
}

/* --------------------------------------------------------------- signup */

{
  const bad = await call("/api/signup", { method: "POST", body: { businessName: "A", branchName: "B", adminName: "C", email: "nope", password: "12345678", acceptTerms: true } });
  ok("signup rejects a malformed email", bad.status === 400);

  const shortPassword = await call("/api/signup", { method: "POST", body: { businessName: "Kopi A", branchName: "B", adminName: "C", email: "a@b.test", password: "short", acceptTerms: true } });
  ok("signup rejects a password under eight characters", shortPassword.status === 400);

  const noTerms = await call("/api/signup", { method: "POST", body: { businessName: "Kopi B", branchName: "B", adminName: "C", email: "b@b.test", password: "longenough1", acceptTerms: false } });
  ok("signup requires the policy acceptance", noTerms.status === 400 && /terms/i.test(noTerms.body.error));

  const email = `owner.${Date.now()}@sinar.test`;
  const created = await call("/api/signup", { method: "POST", body: {
    businessName: "Sinar Kopi Test", branchName: "Seksyen 7", adminName: "Aisyah",
    email, password: "kopi12345", acceptTerms: true,
  }});
  ok("signup creates a cafe, a branch and an admin", created.status === 201
    && created.body.user?.role === "admin"
    && created.body.tenant?.slug?.startsWith("sinar-kopi-test")
    && Boolean(created.body.branch?.id), JSON.stringify(created.body).slice(0, 120));

  const again = await call("/api/signup", { method: "POST", body: {
    businessName: "Sinar Kopi Test", branchName: "Seksyen 7", adminName: "Aisyah",
    email, password: "kopi12345", acceptTerms: true,
  }});
  ok("the same email cannot register twice", again.status === 409);

  const login = await call("/api/public/login", { method: "POST", body: { email, password: "kopi12345" } });
  ok("the new admin can sign in from the landing page", login.status === 200 && login.body.redirect === "/admin");

  const wrong = await call("/api/public/login", { method: "POST", body: { email, password: "wrongpass1" } });
  ok("a wrong password is rejected with one message", wrong.status === 401 && wrong.body.error === "invalid email or password");

  const staffLogin = await call("/api/public/login", { method: "POST", body: { email: "staff@foodle.test", password: "foodle123" } });
  ok("staff sign in lands on the staff terminal", staffLogin.status === 200 && staffLogin.body.redirect === "/staff");
}

/* --------------------------------------------------- table QR for staff */

const staffTok = await login("staff@foodle.test");
const staffMe = await call("/api/me", { token: staffTok });
const branch = staffMe.body?.branches?.[0]?.id;
ok("the staff account resolves exactly one branch", Boolean(branch));

{
  const label = "Q" + String(Date.now()).slice(-6);
  const created = await call("/api/staff/tables", { method: "POST", token: staffTok, body: { branch, label } });
  ok("staff can create a table", created.status === 201 && created.body.label === label && created.body.token?.length >= 12,
    JSON.stringify(created.body));

  const dup = await call("/api/staff/tables", { method: "POST", token: staffTok, body: { branch, label } });
  ok("a duplicate table label is refused", dup.status === 409);

  const noLabel = await call("/api/staff/tables", { method: "POST", token: staffTok, body: { branch, label: "  " } });
  ok("a blank table label is refused", noLabel.status === 400);

  const qr = await call(`/api/staff/tables/${created.body.id}/qr`, { token: staffTok });
  ok("the QR endpoint returns an SVG", qr.status === 200 && qr.body.svg?.startsWith("<svg"), String(qr.status));
  ok("the QR encodes the guest order URL with this table token",
    qr.body.url === `${B}/order?table=${encodeURIComponent(created.body.token)}`, qr.body.url);

  // The printed code must actually open the guest menu for that table.
  const menu = await call(`/api/menu?table=${encodeURIComponent(created.body.token)}`);
  ok("the printed code opens the guest menu", menu.status === 200 && menu.body.table.label === label);

  const anonymous = await call(`/api/staff/tables/${created.body.id}/qr`);
  ok("the QR endpoint needs a session", anonymous.status === 401);

  const admin = await login("admin@rezeki.test");
  const cross = await call(`/api/staff/tables/${created.body.id}/qr`, { token: admin });
  ok("another cafe cannot print this table", cross.status === 403, String(cross.status));
}

/* --------------------------------------------------------------- stock */

{
  const list = await call("/api/staff/stock?branch=" + branch, { token: staffTok });
  ok("staff can read branch stock", list.status === 200 && Array.isArray(list.body) && list.body.length > 0);
  ok("stock rows mark untracked items", list.body.some((row) => row.tracked === false));

  const untracked = list.body.find((row) => row.tracked === false);
  const tracked = list.body.find((row) => row.tracked && !row.soldOut);

  const started = await call("/api/staff/stock/movement", { method: "POST", token: staffTok, body: {
    branch, productId: untracked.id, delta: 12, kind: "restock", note: "delivery",
  }});
  ok("a delivery starts a count for an uncounted item", started.status === 200 && started.body.stockQty === 12);

  const removeTooMuch = await call("/api/staff/stock/movement", { method: "POST", token: staffTok, body: {
    branch, productId: untracked.id, delta: -50, kind: "waste", note: "spoiled",
  }});
  ok("stock cannot go below zero", removeTooMuch.status === 409);

  const zero = await call("/api/staff/stock/movement", { method: "POST", token: staffTok, body: {
    branch, productId: untracked.id, delta: 0, kind: "adjust", note: "x",
  }});
  ok("a zero movement is refused", zero.status === 400);

  const badKind = await call("/api/staff/stock/movement", { method: "POST", token: staffTok, body: {
    branch, productId: untracked.id, delta: 2, kind: "borrow", note: "x",
  }});
  ok("an unknown movement kind is refused", badKind.status === 400);

  const waste = await call("/api/staff/stock/movement", { method: "POST", token: staffTok, body: {
    branch, productId: untracked.id, delta: -2, kind: "waste", note: "spoiled",
  }});
  ok("waste reduces the count", waste.status === 200 && waste.body.stockQty === 10);

  const soldOut = await call("/api/staff/stock/movement", { method: "POST", token: staffTok, body: {
    branch, productId: tracked.id, delta: -tracked.stockQty, kind: "adjust", note: "count correction",
  }});
  ok("a count that reaches zero is marked sold out", soldOut.status === 200 && soldOut.body.soldOut === true,
    JSON.stringify(soldOut.body));

  const menuAfter = await call("/api/menu?table=" + process.env.TABLE_TOKEN);
  const item = menuAfter.body?.products?.find((p) => p.id === tracked.id);
  ok("a sold out item leaves the guest menu", item && item.available === false);

  // put it back so later checks and the demo data are not left broken
  const restored = await call("/api/staff/stock/movement", { method: "POST", token: staffTok, body: {
    branch, productId: tracked.id, delta: tracked.stockQty, kind: "restock", note: "restore",
  }});
  ok("a sold out item can be restocked", restored.status === 200 && restored.body.soldOut === false);
  const platform = await login("owner@foodle.test");
  const owner = await call("/api/staff/stock?branch=" + branch, { token: platform });
  ok("the platform owner has no stock access", owner.status === 403);

  const anonymous = await call("/api/staff/stock?branch=" + branch);
  ok("stock needs a session", anonymous.status === 401);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
