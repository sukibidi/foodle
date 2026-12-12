// Foodle prototype — Express + Postgres (PGlite locally, hosted Supabase via DATABASE_URL)
import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { tableBill } from './guided-flow.mjs';
import { resolveBindHost } from './presentation.mjs';
import { expandDemoMenu, backfillMenuPhotos, mountCatalog } from './catalog.mjs';
import { mountLanding } from './landing.mjs';
import { mountStaffTools } from './tables-qr.mjs';
import { fillDemoHistory, clearDemoHistory } from './db/demo-history.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 4173);
const guided = process.env.FOODLE_GUIDED === '1' && !process.env.DATABASE_URL && process.env.FOODLE_DATA === path.join(__dirname, 'data-guided');
const bindHost = resolveBindHost(process.env.FOODLE_PRESENTATION_HOST, guided);

app.use(express.json({ limit: "256kb" }));

/* ---------------------------------------------------------------- database */

let db;
let driver;

async function connect() {
  if (process.env.DATABASE_URL) {
    const { default: pg } = await import("pg").catch(() => ({ default: null }));
    if (!pg) throw new Error("DATABASE_URL set but the 'pg' package is not installed. Run: npm i pg");
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    driver = "postgres";
    db = {
      query: (text, params) => pool.query(text, params),
      exec: async (sql) => { await pool.query(sql); return { rows: [] }; },
      transaction: async (fn) => {
        const c = await pool.connect();
        try { await c.query("begin"); const r = await fn({ query: (t, p) => c.query(t, p) }); await c.query("commit"); return r; }
        catch (e) { await c.query("rollback"); throw e; }
        finally { c.release(); }
      },
    };
  } else {
    const dataDir = process.env.FOODLE_DATA || path.join(__dirname, "data");
    if (!process.env.DATABASE_URL) {
      const { acquire } = await import("./db/lock.mjs");
      if (!acquire(dataDir, "server")) {
        console.error("Another instance is already running. Stop it before starting a second one.");
        process.exit(1);
      }
    }
    const pg = new PGlite(dataDir);
    driver = "pglite";
    db = {
      query: async (text, params) => (await pg.query(text, params)),
      exec: async (sql) => (await pg.exec(sql)),
      transaction: async (fn) => {
        await pg.exec("begin");
        try { const r = await fn({ query: (t, p) => pg.query(t, p) }); await pg.exec("commit"); return r; }
        catch (e) { await pg.exec("rollback"); throw e; }
      },
    };
  }
}

async function migrate() {
  const schema = fs.readFileSync(path.join(__dirname, "db/schema.sql"), "utf8");
  await db.exec(schema);
}

/* ------------------------------------------------------------------ helpers */

const sen = (n) => Math.round(Number(n) || 0);

function moneyParts(subtotalSen, tenant) {
  const service = Math.round((subtotalSen * tenant.service_charge_bp) / 10000);
  const taxable = tenant.tax_base === "subtotal" ? subtotalSen : subtotalSen + service;
  const tax = Math.round((taxable * tenant.tax_bp) / 10000);
  const raw = subtotalSen + service + tax;
  const step = tenant.rounding_sen || 1;
  const total = Math.round(raw / step) * step;
  return { subtotal_sen: subtotalSen, service_charge_sen: service, tax_sen: tax, rounding_sen: total - raw, total_sen: total };
}

const hash = (pw, salt = crypto.randomBytes(16).toString("hex")) =>
  `${salt}:${crypto.scryptSync(pw, salt, 32).toString("hex")}`;

const verify = (pw, stored) => {
  const [salt, digest] = String(stored).split(":");
  if (!salt || !digest) return false;
  const check = crypto.scryptSync(pw, salt, 32).toString("hex");
  return crypto.timingSafeEqual(Buffer.from(check, "hex"), Buffer.from(digest, "hex"));
};

class HttpError extends Error {
  constructor(status, message, detail) { super(message); this.status = status; this.detail = detail; }
}
const fail = (s, m, d) => { throw new HttpError(s, m, d); };

// every request is scoped to exactly one tenant + branch; nothing is inferred from the client body
function scopeFromUser(user) {
  if (user.role === "platform_owner") return { tenantId: null, branchIds: [] };
  return { tenantId: user.tenant_id, branchIds: user.branch_ids };
}

function requireBranch(scope, branchId) {
  if (!branchId) fail(400, "branch is required");
  if (!scope.branchIds.includes(branchId)) fail(403, "not authorised for this branch");
  return branchId;
}

function requireAdmin(user) {
  if (user.role !== "admin" && user.role !== "platform_owner") fail(403, "admin access required");
}

function requirePlatformOwner(user) {
  if (user.role !== "platform_owner") fail(403, "platform owner access required");
}

/* ---------------------------------------------------------------- middleware */

const authCache = new Map();

async function requireUser(req, _res, next) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return next(new HttpError(401, "missing bearer token"));

  let user = authCache.get(token);
  if (!user) {
    const { rows } = await db.query(
      `select u.id, u.tenant_id, u.role, u.display_name, u.email, u.is_active, s.expires_at
         from auth_session s join app_user u on u.id = s.user_id
        where s.token = $1`,
      [token]
    );
    const row = rows[0];
    if (!row) return next(new HttpError(401, "invalid session"));
    if (new Date(row.expires_at) < new Date()) return next(new HttpError(401, "session expired"));
    if (!row.is_active) return next(new HttpError(403, "account disabled"));
    const { rows: branches } = await db.query("select branch_id from user_branch where user_id = $1", [row.id]);
    user = { ...row, branch_ids: branches.map((b) => b.branch_id) };
    authCache.set(token, user);
  }
  req.user = user;
  req.scope = scopeFromUser(user);
  req.token = token;
  next();
}

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

/* --------------------------------------------------------------- auth routes */

const signIn = wrap(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) fail(400, "email and password are required");
  const { rows } = await db.query(
    "select id, tenant_id, role, display_name, email, password_hash, is_active from app_user where lower(email)=lower($1)",
    [email]
  );
  const user = rows[0];
  // same message either way: do not reveal which accounts exist
  if (!user || !verify(password, user.password_hash)) fail(401, "invalid email or password");
  if (!user.is_active) fail(403, "account disabled");
  const token = crypto.randomBytes(32).toString("hex");
  await db.query("insert into auth_session (token, user_id, expires_at) values ($1,$2, now() + interval '12 hours')", [token, user.id]);
  const { rows: branches } = await db.query("select branch_id from user_branch where user_id=$1", [user.id]);
  res.json({ token, user: { id: user.id, name: user.display_name, email: user.email, role: user.role, branchIds: branches.map((b) => b.branch_id), tenantId: user.tenant_id } });
});
app.post('/api/auth/login', signIn);
app.get('/api/demo/table', wrap(async (_req,res) => {
  if (!guided) fail(404,'Start the guided demo using Start Guided Demo.bat.');
  const {rows} = await db.query("select t.qr_token from dining_table t join branch b on b.id=t.branch_id join tenant n on n.id=b.tenant_id where n.slug='kuali' and b.name='Shah Alam' and t.label='T05'");
  if (!rows[0]) fail(503,'Demo table is not seeded.');
  res.set('Cache-Control','no-store').json({tableToken:rows[0].qr_token});
}));
app.post('/api/demo/role', (req,res,next) => {
  if (!guided) return next(new HttpError(404,'Guided demo is disabled.'));
  if (!req.is('application/json') || !['staff','admin'].includes(req.body?.role)) return next(new HttpError(400,'Choose staff or admin.'));
  req.body = {email:`${req.body.role}@foodle.test`, password:'foodle123'};
  res.set('Cache-Control','no-store');
  return signIn(req,res,next);
});

app.post("/api/auth/logout", requireUser, wrap(async (req, res) => {
  await db.query("delete from auth_session where token=$1", [req.token]);
  authCache.delete(req.token);
  res.json({ ok: true });
}));

app.get("/api/me", requireUser, wrap(async (req, res) => {
  if (req.user.role === "platform_owner") {
    return res.json({ user: req.user, tenant: null, branches: [] });
  }
  const { rows } = await db.query(
    "select id, name, slug, service_charge_bp, tax_bp, tax_base, rounding_sen from tenant where id=$1",
    [req.user.tenant_id]);
  // only branches this user is actually assigned to, never the whole tenant
  const { rows: branches } = await db.query(
    `select b.id, b.name from branch b
       join user_branch ub on ub.branch_id = b.id
      where ub.user_id = $1 and b.is_active
      order by b.name`, [req.user.id]);
  res.json({ user: req.user, tenant: rows[0] || null, branches });
}));

/* ------------------------------------------------------- customer: QR entry */

// guest table context: the token IS the authorization, nothing else
app.get("/api/menu", wrap(async (req, res) => {
  const token = String(req.query.table || req.query.qr_token || "");
  if (!token) fail(400, "table token is required");
  const { rows } = await db.query(
    `select t.id as table_id, t.label as table_label, b.id as branch_id, b.name as branch_name,
            te.id as tenant_id, te.name as tenant_name,
            te.service_charge_bp, te.tax_bp, te.tax_base, te.rounding_sen
       from dining_table t
       join branch b  on b.id = t.branch_id
       join tenant te on te.id = b.tenant_id
      where t.qr_token = $1 and t.is_active and b.is_active and te.is_active`,
    [token]
  );
  const ctx = rows[0];
  if (!ctx) fail(404, "this table QR code is not valid");

  const { rows: categories } = await db.query(
    "select c.id,c.name from category c where c.branch_id=$1 and exists(select 1 from product p where p.category_id=c.id and p.branch_id=c.branch_id and p.archived_at is null) order by c.sort_order,c.name", [ctx.branch_id]);
  const { rows: products } = await db.query(
    `select p.id, p.name, p.description, p.price_sen, p.is_available, p.category_id, p.stock_qty, p.image_key
       from product p where p.branch_id=$1 and p.archived_at is null order by p.image_key is null, p.name`, [ctx.branch_id]);
  const { rows: groups } = await db.query(
    `select g.id, g.name, g.min_select, g.max_select, pmg.product_id
       from modifier_group g
       join product_modifier_group pmg on pmg.group_id = g.id
      where g.branch_id=$1`, [ctx.branch_id]);
  const { rows: options } = await db.query(
    `select o.id, o.group_id, o.name, o.price_delta_sen, o.is_available
       from modifier_option o join modifier_group g on g.id=o.group_id
      where g.branch_id=$1 order by o.name`, [ctx.branch_id]);

  const optByGroup = new Map();
  for (const o of options) {
    if (!optByGroup.has(o.group_id)) optByGroup.set(o.group_id, []);
    optByGroup.get(o.group_id).push({ id: o.id, name: o.name, priceDelta: o.price_delta_sen, available: o.is_available });
  }
  const groupsByProduct = new Map();
  for (const g of groups) {
    if (!groupsByProduct.has(g.product_id)) groupsByProduct.set(g.product_id, []);
    groupsByProduct.get(g.product_id).push({
      id: g.id, name: g.name, min: g.min_select, max: g.max_select,
      options: optByGroup.get(g.id) || [],
    });
  }

  res.json({
    table: { id: ctx.table_id, label: ctx.table_label, token },
    branch: { id: ctx.branch_id, name: ctx.branch_name },
    tenant: { id: ctx.tenant_id, name: ctx.tenant_name },
    charges: { serviceBp: ctx.service_charge_bp, taxBp: ctx.tax_bp, taxBase: ctx.tax_base, roundingSen: ctx.rounding_sen },
    categories: categories.map((c) => ({ id: c.id, name: c.name })),
    products: products.map((p) => ({
      id: p.id, name: p.name, description: p.description, priceSen: p.price_sen,
      available: p.is_available && p.stock_qty !== -1,
      categoryId: p.category_id,
      imageKey: p.image_key,
      modifierGroups: groupsByProduct.get(p.id) || [],
    })),
  });
}));

// live status for the customer tracker, keyed by order id (unguessable uuid)
app.get("/api/orders/:id", wrap(async (req, res) => {
  const { rows } = await db.query(
    `select o.id, o.order_number, o.status, o.created_at, o.subtotal_sen, o.kitchen_note,
            s.bill_requested_at, b.status as bill_status, b.bill_number, b.total_sen as bill_total
       from orders o join table_session s on s.id=o.session_id
       left join bill_order bo on bo.order_id=o.id left join bill b on b.id=bo.bill_id
      where o.id=$1`, [req.params.id]);
  const o = rows[0];
  if (!o) fail(404, "order not found");
  const { rows: items } = await db.query(
    "select product_name, quantity, unit_price_sen from order_item where order_id=$1", [o.id]);
  res.json({
    id: o.id, orderNumber: o.order_number, status: o.status,
    createdAt: o.created_at, subtotalSen: o.subtotal_sen, note: o.kitchen_note,
    billRequested: Boolean(o.bill_requested_at),
    bill: o.bill_number ? {status:o.bill_status, number:o.bill_number, totalSen:o.bill_total} : null,
    items: items.map((i) => ({ name: i.product_name, qty: i.quantity, unitPriceSen: i.unit_price_sen })),
  });
}));

/* ------------------------------------------ customer: submit order (atomic) */

app.post("/api/orders", wrap(async (req, res) => {
  const { tableToken, items, kitchenNote, requestId } = req.body || {};
  if (!tableToken) fail(400, "tableToken is required");
  if (!Array.isArray(items) || items.length === 0) fail(400, "at least one item is required");
  if (!requestId || String(requestId).length < 8) fail(400, "a requestId of at least 8 characters is required");
  if (kitchenNote && String(kitchenNote).length > 120) fail(400, "kitchen note must be 120 characters or fewer");
  if (items.length > 50) fail(400, "too many items in one order");

  const result = await db.transaction(async (tx) => {
    // idempotency: a retried request returns the original order instead of creating a second
    const { rows: prior } = await tx.query("select id, order_number from orders where request_id=$1", [requestId]);
    if (prior[0]) return { duplicate: true, order: prior[0] };

    const { rows: ctxRows } = await tx.query(
      `select t.id as table_id, b.id as branch_id, te.id as tenant_id
         from dining_table t join branch b on b.id=t.branch_id join tenant te on te.id=b.tenant_id
        where t.qr_token=$1 and t.is_active and b.is_active and te.is_active`, [tableToken]);
    const ctx = ctxRows[0];
    if (!ctx) fail(404, "this table QR code is not valid");

    // find or open the table session; a table can hold several orders at once
    let { rows: sess } = await tx.query(
      "select id from table_session where table_id=$1 and status='open' for update", [ctx.table_id]);
    if (!sess[0]) {
      ({ rows: sess } = await tx.query(
        "insert into table_session (branch_id, table_id) values ($1,$2) returning id", [ctx.branch_id, ctx.table_id]));
    }
    const sessionId = sess[0].id;

    let subtotal = 0;
    const lines = [];

    for (const item of items) {
      if (!item || !item.productId) fail(400, "every item needs a productId");
      const qty = Number(item.quantity);
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) fail(400, "quantity must be a whole number from 1 to 99");

      // price always comes from the database, never from the client
      const { rows: p } = await tx.query(
        `select id, name, price_sen, stock_qty, (is_available and archived_at is null) as is_available from product
          where id=$1 and branch_id=$2 for update`, [item.productId, ctx.branch_id]);
      const product = p[0];
      if (!product) fail(400, "a selected product is not on this branch menu");
      if (!product.is_available) fail(409, `${product.name} is not available right now`);
      if (product.stock_qty === -1) fail(409, `${product.name} is sold out`);

      let unit = product.price_sen;

      // validate modifiers against their group rules
      const chosen = Array.isArray(item.optionIds) ? item.optionIds : [];
      const { rows: groups } = await tx.query(
        `select g.id, g.name, g.min_select, g.max_select
           from modifier_group g join product_modifier_group pmg on pmg.group_id=g.id
          where pmg.product_id=$1`, [product.id]);
      const byGroup = new Map(groups.map((g) => [g.id, { ...g, picked: [] }]));

      for (const optionId of chosen) {
        const { rows: opt } = await tx.query(
          "select o.id, o.group_id, o.name, o.price_delta_sen, o.is_available from modifier_option o where o.id=$1",
          [optionId]);
        const o = opt[0];
        if (!o) fail(400, "a selected option does not exist");
        const g = byGroup.get(o.group_id);
        if (!g) fail(400, `option ${o.name} does not belong to this product`);
        if (!o.is_available) fail(409, `${o.name} is not available`);
        if (g.picked.length >= g.max_select) fail(400, `too many choices in ${g.name}`);
        g.picked.push({ id: o.id, name: o.name, groupName: g.name, delta: o.price_delta_sen });
        unit += o.price_delta_sen;
      }
      for (const g of byGroup.values()) {
        if (g.picked.length < g.min_select) fail(400, `${g.name} requires at least ${g.min_select} choice(s)`);
      }

      subtotal += unit * qty;
      lines.push({ productId: product.id, name: product.name, qty, unit, options: [...byGroup.values()].flatMap((g) => g.picked), stockQty: product.stock_qty });
    }

    const { rows: num } = await tx.query(
      "select coalesce(max(substring(order_number from 5)::int), 0) + 1 as next from orders where branch_id=$1",
      [ctx.branch_id]);
    const orderNumber = `ORD-${String(num[0].next).padStart(4, "0")}`;

    const { rows: created } = await tx.query(
      `insert into orders (session_id, branch_id, order_number, kitchen_note, subtotal_sen, request_id)
       values ($1,$2,$3,$4,$5,$6) returning id, order_number, status`,
      [sessionId, ctx.branch_id, orderNumber, kitchenNote || null, subtotal, requestId]);
    const order = created[0];

    for (const line of lines) {
      const { rows: itemRows } = await tx.query(
        `insert into order_item (order_id, product_id, product_name, quantity, unit_price_sen)
         values ($1,$2,$3,$4,$5) returning id`,
        [order.id, line.productId, line.name, line.qty, line.unit]);
      for (const opt of line.options) {
        await tx.query(
          `insert into order_item_modifier (item_id, option_id, group_name, option_name, price_delta_sen)
           values ($1,$2,$3,$4,$5)`, [itemRows[0].id, opt.id, opt.groupName, opt.name, opt.delta]);
      }
      // deduct stock only when the product is stock tracked (0 means unlimited)
      if (line.stockQty > 0) {
        const { rows: after } = await tx.query(
          "update product set stock_qty = stock_qty - $1 where id=$2 and stock_qty >= $1 returning stock_qty",
          [line.qty, line.productId]);
        if (!after[0]) fail(409, `${line.name} does not have enough stock left`);
        await tx.query(
          `insert into stock_movement (product_id, branch_id, delta, kind, source)
           values ($1,$2,$3,'sale',$4)`, [line.productId, ctx.branch_id, -line.qty, `order:${order.id}`]);
      }
    }

    await tx.query(
      `insert into audit_event (branch_id, action, entity, entity_id, detail)
       values ($1,'order.create','order',$2,$3::jsonb)`,
      [ctx.branch_id, order.id, JSON.stringify({ subtotalSen: subtotal, itemCount: lines.length })]);

    return { duplicate: false, order: { id: order.id, orderNumber: order.order_number, status: order.status }, subtotalSen: subtotal };
  });


  res.status(result.duplicate ? 200 : 201).json({
    duplicate: result.duplicate,
    id: result.order.id,
    orderNumber: result.order.orderNumber ?? result.order.order_number,
    status: result.order.status,
    subtotalSen: result.subtotalSen ?? null,
  });
}));

/* ------------------------------------------ customer: request bill per table */

app.post("/api/tables/:tableId/bill-request", wrap(async (req, res) => {
  const { rows } = await db.query(
    `select s.id from table_session s where s.table_id=$1 and s.status='open'`, [req.params.tableId]);
  const s = rows[0];
  if (!s) fail(404, "no open session for this table");
  await db.query("update table_session set bill_requested_at = coalesce(bill_requested_at, now()) where id=$1", [s.id]);
  res.json({ ok: true, sessionId: s.id });
}));

/* ------------------------------------------------------- staff: order board */

app.get("/api/staff/orders", requireUser, wrap(async (req, res) => {
  const branchId = requireBranch(req.scope, req.query.branch);
  const { rows } = await db.query(
    `select o.id, o.order_number, o.status, o.subtotal_sen, o.kitchen_note, o.created_at,
            t.label as table_label, s.id as session_id
       from orders o
       join table_session s on s.id=o.session_id
       join dining_table t on t.id=s.table_id
      where o.branch_id=$1 and o.status <> 'cancelled'
      order by o.created_at desc limit 100`, [branchId]);

  const ids = rows.map((r) => r.id);
  let itemsByOrder = new Map();
  if (ids.length) {
    const { rows: items } = await db.query(
      `select oi.order_id, oi.product_name, oi.quantity, oi.unit_price_sen,
              coalesce(string_agg(om.option_name, ', '), '') as options
         from order_item oi left join order_item_modifier om on om.item_id=oi.id
        where oi.order_id = any($1::uuid[])
        group by oi.id, oi.order_id, oi.product_name, oi.quantity, oi.unit_price_sen`,
      [ids]);
    for (const it of items) {
      if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
      itemsByOrder.get(it.order_id).push({
        name: it.product_name, qty: it.quantity, unitPriceSen: it.unit_price_sen,
        options: it.options ? it.options.split(", ") : [],
      });
    }
  }

  res.json(rows.map((r) => ({
    id: r.id, orderNumber: r.order_number, status: r.status, subtotalSen: r.subtotal_sen,
    note: r.kitchen_note, createdAt: r.created_at, table: r.table_label, sessionId: r.session_id,
    items: itemsByOrder.get(r.id) || [],
  })));
}));

// preparation only. payment is a separate action on /confirm-payment.
const PREP_FLOW = { new: ["preparing", "cancelled"], preparing: ["ready"], ready: ["served"], served: [], cancelled: [] };

app.patch("/api/orders/:id/status", requireUser, wrap(async (req, res) => {
  const { status } = req.body || {};
  const result = await db.transaction(async (tx) => {
    const { rows } = await tx.query(
      "select id, branch_id, status from orders where id=$1 for update", [req.params.id]);
    const o = rows[0];
    if (!o) fail(404, "order not found");
    requireBranch(req.scope, o.branch_id);
    if (!PREP_FLOW[o.status]) fail(400, "unknown current state");
    if (!PREP_FLOW[o.status].includes(status)) fail(409, `cannot move from ${o.status} to ${status}`);
    await tx.query("update orders set status=$1, updated_at=now() where id=$2", [status, o.id]);
    await tx.query(
      `insert into audit_event (branch_id, actor_id, action, entity, entity_id, detail)
       values ($1,$2,'order.status','order',$3,$4::jsonb)`,
      [o.branch_id, req.user.id, o.id, JSON.stringify({ from: o.status, to: status })]);
    return { id: o.id, status };
  });
  res.json(result);
}));

/* --------------------------------------------- staff: sessions, bills, pay */

app.get("/api/staff/tables", requireUser, wrap(async (req, res) => {
  const branchId = requireBranch(req.scope, req.query.branch);
  const { rows } = await db.query(
    `select t.id, t.label,
            s.id as session_id, s.status as session_status, s.bill_requested_at,
            s.opened_at as session_opened_at, s.closed_at as session_closed_at,
            coalesce(sum(o.subtotal_sen) filter (where o.status <> 'cancelled'), 0) as open_sen,
            count(o.id) filter (where o.status <> 'cancelled') as order_count,
            b.id as bill_id, b.status as bill_status, b.total_sen as bill_total_sen
       from dining_table t
       left join table_session s on s.table_id=t.id and s.status='open'
       left join orders o on o.session_id=s.id
       left join bill b on b.session_id=s.id and b.status='open'
      where t.branch_id=$1 and t.is_active
      group by t.id, t.label, s.id, s.status, s.bill_requested_at, s.opened_at, s.closed_at, b.id, b.status, b.total_sen
      order by t.label`, [branchId]);
  // The most recent closed session for each table gives the last close time.
  // A few old demo sessions have no close time, so the newest visit is chosen
  // by its open time, which every session has.
  const { rows: lastClosed } = await db.query(
    `select distinct on (s.table_id) s.table_id, s.closed_at
       from table_session s join dining_table t on t.id=s.table_id
      where t.branch_id=$1 and s.status='closed'
      order by s.table_id, s.opened_at desc`, [branchId]);
  const closedByTable = new Map(lastClosed.map((c) => [c.table_id, c]));
  res.json(rows.map((r) => ({
    id: r.id, label: r.label, sessionId: r.session_id, sessionOpen: r.session_status === "open",
    billRequested: Boolean(r.bill_requested_at), openSen: Number(r.open_sen),
    orderCount: Number(r.order_count), bill: r.bill_id ? { id: r.bill_id, status: r.bill_status, totalSen: r.bill_total_sen } : null,
    // An occupied table shows when this visit started. A free table shows when
    // its last visit ended, so the open time is not a leftover from that visit.
    openedAt: r.session_status === "open" ? r.session_opened_at : null,
    closedAt: r.session_status === "open" ? null : (closedByTable.get(r.id)?.closed_at || null),
  })));
}));

// A full receipt for one bill: the cafe and branch, the table, the times, every
// item and its chosen options, the charges and the payment.
app.get("/api/staff/bills/:id/receipt", requireUser, wrap(async (req, res) => {
  const { rows } = await db.query(
    `select b.id, b.bill_number, b.status, b.subtotal_sen, b.service_charge_sen, b.tax_sen,
            b.rounding_sen, b.total_sen, b.requested_at, b.settled_at, b.branch_id,
            te.name as cafe_name, br.name as branch_name, br.address, br.phone,
            t.label as table_label, s.opened_at, s.closed_at,
            p.method, p.amount_sen as paid_sen, p.tendered_sen, p.change_sen, p.created_at as paid_at
       from bill b
       join table_session s on s.id=b.session_id
       join dining_table t on t.id=s.table_id
       join branch br on br.id=b.branch_id
       join tenant te on te.id=br.tenant_id
       left join payment p on p.bill_id=b.id
      where b.id=$1`, [req.params.id]);
  const r = rows[0];
  if (!r) fail(404, "bill not found");
  requireBranch(req.scope, r.branch_id);
  const { rows: items } = await db.query(
    `select oi.product_name, oi.quantity, oi.unit_price_sen, o.order_number, o.created_at as ordered_at,
            coalesce(json_agg(json_build_object('group', m.group_name, 'option', m.option_name)
                             order by m.group_name, m.option_name) filter (where m.id is not null), '[]') as options
       from bill_order bo
       join orders o on o.id=bo.order_id
       join order_item oi on oi.order_id=o.id
       left join order_item_modifier m on m.item_id=oi.id
      where bo.bill_id=$1
      group by oi.id, o.order_number, o.created_at
      order by o.created_at, oi.product_name`, [req.params.id]);
  res.set('Cache-Control', 'no-store').json({
    id: r.id, billNumber: r.bill_number, status: r.status,
    cafe: { name: r.cafe_name, branch: r.branch_name, address: r.address, phone: r.phone },
    table: r.table_label,
    openedAt: r.opened_at, requestedAt: r.requested_at, settledAt: r.settled_at, closedAt: r.closed_at,
    subtotalSen: r.subtotal_sen, serviceChargeSen: r.service_charge_sen, taxSen: r.tax_sen,
    roundingSen: r.rounding_sen, totalSen: r.total_sen,
    payment: r.method ? { method: r.method, paidSen: r.paid_sen, tenderedSen: r.tendered_sen, changeSen: r.change_sen, paidAt: r.paid_at } : null,
    items: items.map((i) => ({
      name: i.product_name, qty: Number(i.quantity), unitPriceSen: i.unit_price_sen,
      lineSen: i.quantity * i.unit_price_sen, orderNumber: i.order_number, orderedAt: i.ordered_at,
      options: i.options,
    })),
  });
}));

// generate the bill for a whole table session, using the tenant's approved charges
app.post("/api/staff/bills", requireUser, wrap(async (req, res) => {
  const { sessionId } = req.body || {};
  if (!sessionId) fail(400, "sessionId is required");
  const bill = await db.transaction(async (tx) => {
    const { rows: exist } = await tx.query(
      "select id, branch_id, status, bill_number, subtotal_sen, service_charge_sen, tax_sen, rounding_sen, total_sen from bill where session_id=$1 and status='open' for update", [sessionId]);
    if (exist[0]) requireBranch(req.scope, exist[0].branch_id);
    if (exist[0]) return { id: exist[0].id, status: exist[0].status, billNumber: exist[0].bill_number,
      subtotal_sen: exist[0].subtotal_sen, service_charge_sen: exist[0].service_charge_sen,
      tax_sen: exist[0].tax_sen, rounding_sen: exist[0].rounding_sen, total_sen: exist[0].total_sen,
      existing: true };

    const { rows: s } = await tx.query(
      `select s.id, s.branch_id, te.service_charge_bp, te.tax_bp, te.tax_base, te.rounding_sen, t.label
         from table_session s
         join branch b on b.id=s.branch_id
         join tenant te on te.id=b.tenant_id
         join dining_table t on t.id=s.table_id
        where s.id=$1 and s.status='open'`, [sessionId]);
    const sess = s[0];
    if (!sess) fail(404, "open table session not found");
    requireBranch(req.scope, sess.branch_id);

    const { rows: orders } = await tx.query(
      `select o.id, o.subtotal_sen, b.status as bill_status from orders o
       left join bill_order bo on bo.order_id=o.id left join bill b on b.id=bo.bill_id
       where o.session_id=$1 and o.status <> 'cancelled'`, [sessionId]);
    const {ids:coveredIds, subtotal:sub} = tableBill(orders);
    if (sub <= 0) fail(409, "there is nothing to bill for this table");

    const parts = moneyParts(sub, {
      service_charge_bp: sess.service_charge_bp, tax_bp: sess.tax_bp,
      tax_base: sess.tax_base, rounding_sen: sess.rounding_sen,
    });
    const { rows: num } = await tx.query(
      "select coalesce(max(substring(bill_number from 5)::int),0)+1 as next from bill where branch_id=$1", [sess.branch_id]);
    const billNumber = `BIL-${String(num[0].next).padStart(4, "0")}`;

    const { rows: created } = await tx.query(
      `insert into bill (session_id, branch_id, bill_number, subtotal_sen, service_charge_sen, tax_sen, rounding_sen, total_sen)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning id, bill_number`,
      [sessionId, sess.branch_id, billNumber, parts.subtotal_sen, parts.service_charge_sen,
       parts.tax_sen, parts.rounding_sen, parts.total_sen]);

    await tx.query(
      `insert into audit_event (branch_id, actor_id, action, entity, entity_id, detail)
       values ($1,$2,'bill.create','bill',$3,$4::jsonb)`,
      [sess.branch_id, req.user.id, created[0].id, JSON.stringify(parts)]);

    for (const orderId of coveredIds) {
      await tx.query("insert into bill_order (bill_id, order_id) values ($1,$2)", [created[0].id, orderId]);
    }

    return { id: created[0].id, billNumber, ...parts, orderCount: coveredIds.length };
  });
  const shaped = {
    id: bill.id,
    billNumber: bill.billNumber,
    subtotalSen: bill.subtotal_sen,
    serviceChargeSen: bill.service_charge_sen,
    taxSen: bill.tax_sen,
    roundingSen: bill.rounding_sen,
    totalSen: bill.total_sen,
    orderCount: bill.orderCount ?? null,
    existing: Boolean(bill.existing),
  };
  res.status(bill.existing ? 200 : 201).json(shaped);
}));

app.get("/api/staff/bills", requireUser, wrap(async (req, res) => {
  const branchId = requireBranch(req.scope, req.query.branch);
  const { rows } = await db.query(
    `select b.id, b.bill_number, b.status, b.subtotal_sen, b.service_charge_sen, b.tax_sen,
            b.rounding_sen, b.total_sen, b.requested_at, b.settled_at, t.label as table_label,
            s.opened_at as table_opened_at
       from bill b join table_session s on s.id=b.session_id join dining_table t on t.id=s.table_id
      where b.branch_id=$1 order by b.requested_at desc limit 50`, [branchId]);
  res.json(rows.map((r) => ({
    id: r.id, billNumber: r.bill_number, status: r.status, table: r.table_label,
    subtotalSen: r.subtotal_sen, serviceChargeSen: r.service_charge_sen, taxSen: r.tax_sen,
    roundingSen: r.rounding_sen, totalSen: r.total_sen, requestedAt: r.requested_at, settledAt: r.settled_at,
    tableOpenedAt: r.table_opened_at,
  })));
}));

// the only place money is recorded as received. never triggered by a customer action.
app.post("/api/orders/:id/confirm-payment", requireUser, wrap(async (req, res) => {
  const { billId, method, tenderedSen, idempotencyKey } = req.body || {};
  if (!billId) fail(400, "billId is required");
  if (!["cash", "qr"].includes(method)) fail(400, "method must be cash or qr");
  if (!idempotencyKey || String(idempotencyKey).length < 8) fail(400, "idempotencyKey is required");

  const out = await db.transaction(async (tx) => {
    const { rows: prior } = await tx.query(
      "select id, bill_id, amount_sen, change_sen from payment where idempotency_key=$1", [idempotencyKey]);


    const { rows: billRows } = await tx.query(
      "select id, branch_id, status, total_sen from bill where id=$1 for update", [billId]);
    const bill = billRows[0];
    if (!bill) fail(404, "bill not found");
    requireBranch(req.scope, bill.branch_id);
    if (prior[0]) {
      if (prior[0].bill_id !== bill.id) fail(409,'Payment reference is already in use.');
      return {duplicate:true,payment:prior[0]};
    }
    if (bill.status === "settled") fail(409, "this bill is already settled");
    if (bill.status === "void") fail(409, "this bill was voided");

    let tendered = null, change = null;
    if (method === "cash") {
      tendered = sen(tenderedSen);
      if (!tendered) fail(400, "cash payments need the amount tendered");
      if (tendered < bill.total_sen) fail(400, `amount tendered is short by RM${((bill.total_sen - tendered) / 100).toFixed(2)}`);
      change = tendered - bill.total_sen;
    }

    const { rows: pay } = await tx.query(
      `insert into payment (bill_id, method, amount_sen, tendered_sen, change_sen, confirmed_by, idempotency_key)
       values ($1,$2,$3,$4,$5,$6,$7) returning id, amount_sen, change_sen`,
      [billId, method, bill.total_sen, tendered, change, req.user.id, idempotencyKey]);

    await tx.query("update bill set status='settled', settled_at=now() where id=$1", [billId]);

    // Close the table session only when every non-cancelled order on it is on a settled bill.
    // An order placed after the bill was generated stays open instead of being silently lost.
    const { rows: openOrders } = await tx.query(
      `select count(*)::int as n from orders o
        where o.session_id = (select session_id from bill where id=$1)
          and o.status <> 'cancelled'
          and not exists (
            select 1 from bill_order bo join bill b2 on b2.id = bo.bill_id
             where bo.order_id = o.id and b2.status = 'settled')`, [billId]);
    if (openOrders[0].n === 0) {
      await tx.query(
        `update table_session set status='closed', closed_at=now()
          where id=(select session_id from bill where id=$1)`, [billId]);
    }

    await tx.query(
      `insert into audit_event (branch_id, actor_id, action, entity, entity_id, detail)
       values ($1,$2,'payment.confirm','payment',$3,$4::jsonb)`,
      [bill.branch_id, req.user.id, pay[0].id, JSON.stringify({ method, amountSen: bill.total_sen, changeSen: change })]);

    return { payment: { ...pay[0], method, totalSen: bill.total_sen }, duplicate: false };
  });

  res.status(out.duplicate ? 200 : 201).json(out);
}));

/* ------------------------------------------------------ shifts and drawer */

app.get("/api/staff/shift", requireUser, wrap(async (req, res) => {
  const branchId = requireBranch(req.scope, req.query.branch);
  const { rows } = await db.query(
    "select id, opening_float_sen, status, opened_at from shift where branch_id=$1 and status='open'", [branchId]);
  const s = rows[0];
  if (!s) return res.json({ open: false });
  const cash = await cashOnHand(branchId, s.id, s.opening_float_sen);
  res.json({ open: true, id: s.id, openingFloatSen: s.opening_float_sen, openedAt: s.opened_at, ...cash });
}));

async function cashOnHand(branchId, shiftId, floatSen) {
  const { rows } = await db.query(
    `select coalesce(sum(p.amount_sen),0) as cash_in
       from payment p join bill b on b.id=p.bill_id
      where b.branch_id=$1 and p.method='cash' and p.created_at >= (select opened_at from shift where id=$2)`,
    [branchId, shiftId]);
  const { rows: mv } = await db.query(
    `select coalesce(sum(case when kind='pay_in' then amount_sen else -amount_sen end),0) as net
       from cash_movement where shift_id=$1`, [shiftId]);
  const cashReceipts = Number(rows[0].cash_in);
  const net = Number(mv[0].net);
  return { cashReceiptsSen: cashReceipts, movementsSen: net, expectedCashSen: Number(floatSen) + cashReceipts + net };
}

app.post("/api/staff/shift/open", requireUser, wrap(async (req, res) => {
  const branchId = requireBranch(req.scope, req.body?.branch);
  const floatSen = sen(req.body?.openingFloatSen);
  if (floatSen < 0) fail(400, "opening float cannot be negative");
  const { rows } = await db.query(
    "insert into shift (branch_id, user_id, opening_float_sen) values ($1,$2,$3) returning id, opened_at",
    [branchId, req.user.id, floatSen]);
  res.status(201).json({ id: rows[0].id, openedAt: rows[0].opened_at });
}));

app.post("/api/staff/shift/close", requireUser, wrap(async (req, res) => {
  const branchId = requireBranch(req.scope, req.body?.branch);
  const counted = sen(req.body?.countedCashSen);
  if (!Number.isFinite(counted) || counted < 0) fail(400, "counted cash must be a non-negative amount");

  const { rows: s } = await db.query(
    "select id, opening_float_sen from shift where branch_id=$1 and status='open'", [branchId]);
  const open = s[0];
  if (!open) fail(409, "there is no open shift for this branch");

  const expected = await cashOnHand(branchId, open.id, open.opening_float_sen);
  const variance = counted - expected.expectedCashSen;
  await db.query(
    `update shift set status='closed', counted_cash_sen=$1, expected_cash_sen=$2, variance_sen=$3, closed_at=now()
      where id=$4`, [counted, expected.expectedCashSen, variance, open.id]);
  await db.query(
    `insert into audit_event (branch_id, actor_id, action, entity, entity_id, detail)
     values ($1,$2,'shift.close','shift',$3,$4::jsonb)`,
    [branchId, req.user.id, open.id, JSON.stringify({ counted, expected: expected.expectedCashSen, variance })]);
  res.json({ id: open.id, countedCashSen: counted, ...expected, varianceSen: variance });
}));

app.post("/api/staff/cash-movement", requireUser, wrap(async (req, res) => {
  const branchId = requireBranch(req.scope, req.body?.branch);
  const { kind, amountSen, reason } = req.body || {};
  if (!["pay_in", "pay_out"].includes(kind)) fail(400, "kind must be pay_in or pay_out");
  const amt = sen(amountSen);
  if (!amt || amt <= 0) fail(400, "amount must be greater than zero");
  if (!reason || String(reason).trim().length < 3) fail(400, "a reason is required");
  const { rows } = await db.query(
    "select id from shift where branch_id=$1 and status='open'", [branchId]);
  if (!rows[0]) fail(409, "open a shift before recording cash movements");
  const { rows: mv } = await db.query(
    `insert into cash_movement (shift_id, kind, amount_sen, reason, created_by) values ($1,$2,$3,$4,$5) returning id`,
    [rows[0].id, kind, amt, String(reason).trim(), req.user.id]);
  res.status(201).json({ id: mv[0].id });
}));

/* ------------------------------------------------- admin: products and stock */

app.get("/api/admin/products", requireUser, wrap(async (req, res) => {
  requireAdmin(req.user);
  const branchId = requireBranch(req.scope, req.query.branch);
  const { rows } = await db.query(
    `select p.id, p.name, p.price_sen, p.stock_qty, p.is_available, c.name as category
       from product p join category c on c.id=p.category_id
      where p.branch_id=$1 order by c.name, p.name`, [branchId]);
  res.json(rows);
}));

app.patch("/api/admin/products/:id", requireUser, wrap(async (req, res) => {
  requireAdmin(req.user);
  const { priceSen, isAvailable } = req.body || {};
  const { rows } = await db.query("select id, branch_id from product where id=$1", [req.params.id]);
  const p = rows[0];
  if (!p) fail(404, "product not found");
  requireBranch(req.scope, p.branch_id);
  const sets = [];
  const vals = [];
  let i = 1;
  if (priceSen !== undefined) { sets.push(`price_sen=$${i++}`); vals.push(sen(priceSen)); }
  if (isAvailable !== undefined) { sets.push(`is_available=$${i++}`); vals.push(Boolean(isAvailable)); }
  if (!sets.length) fail(400, "nothing to update");
  vals.push(p.id);
  await db.query(`update product set ${sets.join(", ")} where id=$${i}`, vals);
  await db.query(
    `insert into audit_event (branch_id, actor_id, action, entity, entity_id, detail)
     values ($1,$2,'product.update','product',$3,$4::jsonb)`,
    [p.branch_id, req.user.id, p.id, JSON.stringify({ priceSen, isAvailable })]);
  res.json({ ok: true });
}));

app.post("/api/admin/stock/movement", requireUser, wrap(async (req, res) => {
  requireAdmin(req.user);
  const { productId, delta, kind, note } = req.body || {};
  if (!productId) fail(400, "productId is required");
  const d = Number(delta);
  if (!Number.isInteger(d) || d === 0) fail(400, "delta must be a non-zero whole number");
  if (!["restock", "adjust", "waste"].includes(kind)) fail(400, "kind must be restock, adjust or waste");
  const out = await db.transaction(async (tx) => {
    const { rows } = await tx.query("select id, branch_id, stock_qty from product where id=$1 for update", [productId]);
    const p = rows[0];
    if (!p) fail(404, "product not found");
    requireBranch(req.scope, p.branch_id);
    if (p.stock_qty !== 0 && p.stock_qty + d < 0) fail(409, "stock cannot go below zero");
    const next = await tx.query(
      "update product set stock_qty=$1 where id=$2 returning stock_qty", [p.stock_qty === 0 ? 0 : p.stock_qty + d, p.id]);
    await tx.query(
      `insert into stock_movement (product_id, branch_id, delta, kind, source, created_by)
       values ($1,$2,$3,$4,$5,$6)`,
      [p.id, p.branch_id, d, kind, note || kind, req.user.id]);
    return { stockQty: Number(next.rows[0].stock_qty) };
  });
  res.json(out);
}));

/* --------------------------------------------------------------- reporting */

app.get("/api/admin/reports", requireUser, wrap(async (req, res) => {
  requireAdmin(req.user);
  const branchId = requireBranch(req.scope, req.query.branch);
  const from = req.query.from || "1970-01-01";
  const to = req.query.to || "2100-01-01";

  const { rows: pay } = await db.query(
    `select p.method, count(*)::int as count, coalesce(sum(p.amount_sen),0) as amount
       from payment p join bill b on b.id=p.bill_id
      where b.branch_id=$1 and p.created_at >= $2::date and p.created_at < ($3::date + interval '1 day')
      group by p.method`, [branchId, from, to]);
  const { rows: charges } = await db.query(
    `select coalesce(sum(b.subtotal_sen),0) as sub, coalesce(sum(b.service_charge_sen),0) as svc,
            coalesce(sum(b.tax_sen),0) as tax, coalesce(sum(b.total_sen),0) as total, count(*)::int as bills
       from bill b where b.branch_id=$1 and b.status='settled'
         and b.settled_at >= $2::date and b.settled_at < ($3::date + interval '1 day')`, [branchId, from, to]);
  const { rows: top } = await db.query(
    `select oi.product_name, sum(oi.quantity)::int as qty, sum(oi.quantity*oi.unit_price_sen) as revenue
       from order_item oi join orders o on o.id=oi.order_id
      where o.branch_id=$1 and o.status <> 'cancelled'
        and o.created_at >= $2::date and o.created_at < ($3::date + interval '1 day')
      group by oi.product_name order by revenue desc limit 10`, [branchId, from, to]);

  const sales = Number(charges[0].sub);
  res.json({
    period: { from, to },
    settledBills: charges[0].bills,
    salesSen: sales,
    serviceChargeSen: Number(charges[0].svc),
    taxSen: Number(charges[0].tax),
    collectedSen: Number(charges[0].total),
    byMethod: pay.map((p) => ({ method: p.method, count: p.count, amountSen: Number(p.amount) })),
    topProducts: top.map((t) => ({ name: t.product_name, qty: t.qty, revenueSen: Number(t.revenue) })),
    // sales is not profit: no expense or cost model exists yet, so profit is deliberately absent
    profitAvailable: false,
  });
}));

/* ------------------------------------------------------ charts for reports */

// Day, month and year buckets for the report charts. The bucket is chosen by the
// caller, and the SQL is fixed per grain, so the grouping is never built from
// anything a request sends.
const GRAIN_SQL = {
  day: { unit: "day", fmt: "YYYY-MM-DD" },
  month: { unit: "month", fmt: "YYYY-MM" },
  year: { unit: "year", fmt: "YYYY" },
};

app.get("/api/admin/charts", requireUser, wrap(async (req, res) => {
  requireAdmin(req.user);
  const branchId = requireBranch(req.scope, req.query.branch);
  const grain = String(req.query.grain || "day");
  if (!Object.hasOwn(GRAIN_SQL, grain)) fail(400, "grain must be day, month or year");
  // both parts come from the fixed table above, never from the request
  const { unit, fmt } = GRAIN_SQL[grain];

  const from = req.query.from || "1970-01-01";
  const to = req.query.to || "2100-01-01";

  // money, by the moment it was confirmed
  const { rows: bucket } = await db.query(
    `select to_char(date_trunc('${unit}', p.created_at), '${fmt}') as bucket,
            count(*)::int as payments,
            coalesce(sum(p.amount_sen), 0)::int as collected,
            coalesce(sum(p.amount_sen) filter (where p.method = 'cash'), 0)::int as cash,
            coalesce(sum(p.amount_sen) filter (where p.method = 'qr'), 0)::int as qr
       from payment p join bill b on b.id = p.bill_id
      where b.branch_id = $1
        and p.created_at >= $2::date and p.created_at < ($3::date + interval '1 day')
      group by 1 order by 1`, [branchId, from, to]);

  // order value, by the moment the order was placed
  const { rows: sales } = await db.query(
    `select to_char(date_trunc('${unit}', o.created_at), '${fmt}') as bucket,
            coalesce(sum(o.subtotal_sen), 0)::int as sales,
            count(*)::int as orders
       from orders o
      where o.branch_id = $1 and o.status <> 'cancelled'
        and o.created_at >= $2::date and o.created_at < ($3::date + interval '1 day')
      group by 1 order by 1`, [branchId, from, to]);

  const salesByBucket = new Map(sales.map((r) => [r.bucket, r]));
  const paidBuckets = new Set(bucket.map((r) => r.bucket));

  const points = bucket.map((row) => ({
    bucket: row.bucket,
    collectedSen: Number(row.collected),
    cashSen: Number(row.cash),
    qrSen: Number(row.qr),
    payments: Number(row.payments),
    salesSen: Number(salesByBucket.get(row.bucket)?.sales || 0),
    orders: Number(salesByBucket.get(row.bucket)?.orders || 0),
  }));

  // a bucket with orders but no confirmed payment still belongs on the chart
  for (const row of sales) {
    if (paidBuckets.has(row.bucket)) continue;
    points.push({
      bucket: row.bucket,
      collectedSen: 0, cashSen: 0, qrSen: 0, payments: 0,
      salesSen: Number(row.sales), orders: Number(row.orders),
    });
  }
  points.sort((a, b) => a.bucket.localeCompare(b.bucket));

  // A line chart over dates must not silently close a gap: if the cafe closed on
  // the 7th, the 6th and 8th would otherwise sit next to each other. Fill every
  // bucket in the range with a zero point, at day or month grain only (a year
  // grain range is never more than a few points anyway).
  if (grain !== "year" && from !== "1970-01-01" && to !== "2100-01-01") {
    const seen = new Set(points.map((p) => p.bucket));
    // build the key from local date parts: toISOString would shift a local
    // midnight back to the previous day in a +08 timezone
    const pad = (n) => String(n).padStart(2, "0");
    const keyOf = (d) => (grain === "day"
      ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      : `${d.getFullYear()}-${pad(d.getMonth() + 1)}`);

    const cursor = new Date(from + "T00:00:00");
    const end = new Date(to + "T00:00:00");
    // guard against a huge custom range producing thousands of points
    let guard = 0;
    while (cursor <= end && guard++ < 800) {
      const key = keyOf(cursor);
      if (!seen.has(key)) {
        points.push({
          bucket: key, collectedSen: 0, cashSen: 0, qrSen: 0, payments: 0,
          salesSen: 0, orders: 0, closed: true,
        });
      }
      if (grain === "day") cursor.setDate(cursor.getDate() + 1);
      else cursor.setMonth(cursor.getMonth() + 1);
    }
    points.sort((a, b) => a.bucket.localeCompare(b.bucket));
  }

  res.json({ grain, period: { from, to }, points });
}));

app.post("/api/admin/demo/history", requireUser, wrap(async (req, res) => {
  requireAdmin(req.user);
  const branchId = requireBranch(req.scope, req.query.branch || req.body?.branch);
  const days = Math.min(500, Math.max(1, Number(req.body?.days) || 400));
  const out = await db.transaction((tx) => fillDemoHistory(tx, branchId, days));
  res.json(out);
}));

app.delete("/api/admin/demo/history", requireUser, wrap(async (req, res) => {
  requireAdmin(req.user);
  const branchId = requireBranch(req.scope, req.query.branch);
  const out = await db.transaction((tx) => clearDemoHistory(tx, branchId));
  res.json(out);
}));

app.get("/api/admin/staff", requireUser, wrap(async (req, res) => {
  requireAdmin(req.user);
  const { rows } = await db.query(
    `select u.id, u.display_name, u.email, u.role, u.is_active,
            coalesce(array_agg(b.name) filter (where b.name is not null), '{}') as branches
       from app_user u
       left join user_branch ub on ub.user_id=u.id
       left join branch b on b.id=ub.branch_id
      where u.tenant_id=$1 group by u.id order by u.role, u.display_name`, [req.user.tenant_id]);
  res.json(rows);
}));

app.post("/api/admin/staff", requireUser, wrap(async (req, res) => {
  requireAdmin(req.user);
  const { name, email, password, role, branchIds } = req.body || {};
  if (!name || !email || !password) fail(400, "name, email and password are required");
  if (String(password).length < 8) fail(400, "password must be at least 8 characters");
  if (!["staff", "admin"].includes(role)) fail(400, "role must be staff or admin");
  if (!Array.isArray(branchIds) || !branchIds.length) fail(400, "at least one branch is required");
  for (const b of branchIds) requireBranch(req.scope, b);
  const out = await db.transaction(async (tx) => {
    const { rows: dup } = await tx.query("select id from app_user where lower(email)=lower($1)", [email]);
    if (dup[0]) fail(409, "that email is already registered");
    const { rows } = await tx.query(
      `insert into app_user (tenant_id, email, password_hash, display_name, role)
       values ($1,$2,$3,$4,$5) returning id`, [req.user.tenant_id, email, hash(password), name, role]);
    for (const b of branchIds) await tx.query("insert into user_branch (user_id, branch_id) values ($1,$2)", [rows[0].id, b]);
    return rows[0].id;
  });
  res.status(201).json({ id: out });
}));

/* ------------------------------------------------ platform owner: tenants */

app.get("/api/platform/tenants", requireUser, wrap(async (req, res) => {
  requirePlatformOwner(req.user);
  const { rows } = await db.query(
    `select t.id, t.name, t.slug, t.is_active, t.created_at,
            (select count(*) from branch b where b.tenant_id=t.id)::int as branches
       from tenant t order by t.created_at`);
  res.json(rows);
}));

app.patch("/api/platform/tenants/:id", requireUser, wrap(async (req, res) => {
  requirePlatformOwner(req.user);
  const { isActive } = req.body || {};
  if (typeof isActive !== "boolean") fail(400, "isActive must be true or false");
  const { rows } = await db.query("update tenant set is_active=$1 where id=$2 returning id", [isActive, req.params.id]);
  if (!rows[0]) fail(404, "tenant not found");
  res.json({ ok: true });
}));

app.post("/api/platform/tenants", requireUser, wrap(async (req, res) => {
  requirePlatformOwner(req.user);
  const { name, slug } = req.body || {};
  if (!name || !slug) fail(400, "name and slug are required");
  const { rows } = await db.query("insert into tenant (name, slug) values ($1,$2) returning id", [name, slug]);
  res.status(201).json({ id: rows[0].id });
}));

/* ------------------------------------------------------------------ static */

const { createCatalog } = await import('./landing-catalog.mjs');
const readLandingCatalog = createCatalog();
app.get('/api/landing/menu', async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    if (guided) {
      const { rows:items } = await db.query(`select p.name, c.name as category, p.price_sen, coalesce(p.description,'') as description
        from product p join category c on c.id=p.category_id join branch b on b.id=p.branch_id join tenant t on t.id=b.tenant_id
        where t.slug='kuali' and b.name='Shah Alam' and p.is_available and p.stock_qty<>-1
        order by c.sort_order,p.name limit 6`);
      return res.json({source:'workspace',items});
    }
    res.json(await readLandingCatalog());
  }
  catch { res.status(503).json({error:'Menu preview is temporarily unavailable.'}); }
});
app.get(['/app', '/demo', '/order', '/staff', '/admin', '/platform', '/docs'], (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.use(express.static(path.join(__dirname, "public"), {index:false}));
app.get("/health", (_req, res) => res.json({ ok: true, driver, edition: guided?'foodle-redesign':'standard' }));
mountCatalog(app,{db:{query:(...args)=>db.query(...args),transaction:fn=>db.transaction(fn)},requireUser,wrap,requireBranch,fail});
mountStaffTools(app,{db:{query:(...args)=>db.query(...args),transaction:fn=>db.transaction(fn)},wrap,fail,requireUser,requireBranch});
mountLanding(app,{db:{query:(...args)=>db.query(...args),transaction:fn=>db.transaction(fn)},wrap,fail,hash,verify,requireUser,root:__dirname});


app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || "something went wrong", detail: err.detail });
});

/* ------------------------------------------------------------------- start */

const port = PORT;
await connect();
await migrate();
if (guided || process.env.FOODLE_TEST_CATALOG === '1' && driver === 'pglite') await expandDemoMenu(db);
// fill in any dish photo that is still missing, on any database
await backfillMenuPhotos(db);

app.listen(port, bindHost, () => {
  console.log(`Foodle prototype on http://${bindHost}:${port}  (db: ${driver})`);
});

export { app, db };
