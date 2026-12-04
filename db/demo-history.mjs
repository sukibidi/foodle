// Demo trading history. The seeded database is empty of sales, so the charts
// would be a flat line; this generator writes believable past orders, bills and
// payments into the same tables the real screens read. Every row it writes is
// marked so it can be removed again, and nothing here is a real sale.
import crypto from "node:crypto";

// The demo trades from 08:00 to 21:00, busiest at lunch and again at tea.
const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const HOUR_WEIGHT = { 8: 2, 9: 3, 10: 3, 11: 5, 12: 10, 13: 9, 14: 4, 15: 3, 16: 4, 17: 5, 18: 7, 19: 7, 20: 4 };

// A gentle weekly rhythm: Monday quiet, Friday and the weekend busy.
const DAY_WEIGHT = [0.72, 0.82, 0.92, 1.0, 1.18, 1.32, 1.24]; // Sun..Sat

const MARKER = "demo-history";

const round5 = (sen) => Math.round(sen / 5) * 5;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted(rand, weights) {
  const total = weights.reduce((sum, w) => sum + w, 0);
  let roll = rand() * total;
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return i;
  }
  return weights.length - 1;
}

const iso = (date) => date.toISOString();

/**
 * Write demo trading history for one branch.
 *
 * @param tx        a PGlite connection or transaction (must expose query)
 * @param branchId  the branch to write for
 * @param days      how many days back to fill
 * @param options   { ordersPerDayMin, ordersPerDayMax, seed }
 * @returns         counts of what was written
 */
export async function fillDemoHistory(tx, branchId, days = 400, options = {}) {
  const seed = options.seed ?? 20261120;
  const rand = mulberry32(seed);

  // only run once per branch, so pressing the button twice does not double the data
  const already = await tx.query(
    "select 1 from audit_event where branch_id=$1 and action=$2 limit 1",
    [branchId, MARKER]
  );
  if (already.rows.length) {
    return { skipped: true, reason: "demo history already present" };
  }

  const { rows: products } = await tx.query(
    `select p.id, p.name, p.price_sen, p.category_id, c.name as category
       from product p join category c on c.id = p.category_id
      where p.branch_id=$1 and p.archived_at is null`, [branchId]);
  if (!products.length) return { skipped: true, reason: "no products in this branch" };

  // beverages outsell food in a kopitiam, so weight the draw by category
  const weights = products.map((p) => {
    const cat = (p.category || "").toLowerCase();
    if (cat.includes("beverage") || cat.includes("drink") || cat.includes("minuman")) return 3.2;
    if (cat.includes("dessert") || cat.includes("kuih")) return 1.1;
    if (cat.includes("roti")) return 1.6;
    return 2.0;
  });

  const { rows: tables } = await tx.query(
    "select id, label from dining_table where branch_id=$1 order by label", [branchId]);
  const { rows: staffRow } = await tx.query(
    `select u.id from app_user u join user_branch ub on ub.user_id=u.id
      where ub.branch_id=$1 and u.role in ('staff','admin') and u.is_active order by u.role limit 1`,
    [branchId]);
  const staffId = staffRow[0]?.id;
  if (!staffId) return { skipped: true, reason: "no staff account for this branch" };

  const counters = { orders: 0, items: 0, bills: 0, payments: 0 };
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // order numbers must stay unique per branch, so they carry the day offset
  let orderSeq = 1000 + Math.floor(rand() * 400);
  let billSeq = 5000 + Math.floor(rand() * 400);

  for (let back = days; back >= 0; back--) {
    const day = new Date(today);
    day.setDate(day.getDate() - back);
    const dayWeight = DAY_WEIGHT[day.getDay()];

    // a closed cafe day here and there keeps the chart honest
    if (rand() < 0.03) continue;

    const base = options.ordersPerDayMin ?? 9;
    const span = (options.ordersPerDayMax ?? 26) - base;
    const orderCount = Math.max(3, Math.round((base + rand() * span) * dayWeight));

    for (let n = 0; n < orderCount; n++) {
      const hour = HOURS[pickWeighted(rand, HOURS.map((h) => HOUR_WEIGHT[h]))];
      const at = new Date(day);
      at.setHours(hour, Math.floor(rand() * 60), Math.floor(rand() * 60), 0);
      // never invent a future order for today
      if (at > new Date()) continue;

      const table = tables[Math.floor(rand() * tables.length)];
      if (!table) continue;

      /* ---- table session (one per order keeps the demo simple) ---- */
      const sessionId = (await tx.query(
        `insert into table_session (table_id, branch_id, status, opened_at, closed_at)
         values ($1,$2,'closed',$3,$4) returning id`,
        [table.id, branchId, iso(at), iso(new Date(at.getTime() + 45 * 60000))]
      )).rows[0].id;

      /* ---- pick lines ---- */
      const lineCount = 1 + Math.floor(rand() * rand() * 4.6);
      const chosen = new Map();
      for (let l = 0; l < lineCount; l++) {
        const idx = pickWeighted(rand, weights);
        const product = products[idx];
        const qty = 1 + (rand() < 0.22 ? 1 : 0);
        const prev = chosen.get(product.id);
        chosen.set(product.id, {
          product,
          qty: Math.min(9, (prev?.qty || 0) + qty),
        });
      }

      const subtotal = [...chosen.values()].reduce((sum, l) => sum + l.product.price_sen * l.qty, 0);
      orderSeq += 1;
      const orderId = (await tx.query(
        `insert into orders (session_id, branch_id, order_number, status, subtotal_sen, request_id, created_at, updated_at)
         values ($1,$2,$3,'served',$4,$5,$6,$6) returning id`,
        [sessionId, branchId, "D" + orderSeq, subtotal, "demo-" + crypto.randomUUID(), iso(at)]
      )).rows[0].id;
      counters.orders += 1;

      for (const line of chosen.values()) {
        await tx.query(
          `insert into order_item (order_id, product_id, product_name, quantity, unit_price_sen)
           values ($1,$2,$3,$4,$5)`,
          [orderId, line.product.id, line.product.name, line.qty, line.product.price_sen]
        );
        counters.items += 1;
      }

      /* ---- a bill for that session, settled minutes later ---- */
      // most customers settle straight away; a few only at the counter later
      if (rand() < 0.14) continue;

      const serviceCharge = round5(Math.round(subtotal * 0.10));
      const tax = round5(Math.round(subtotal * 0.06));
      const total = round5(subtotal + serviceCharge + tax);
      const rounding = total - (subtotal + serviceCharge + tax);
      const settledAt = new Date(at.getTime() + (10 + Math.floor(rand() * 50)) * 60000);

      billSeq += 1;
      const billId = (await tx.query(
        `insert into bill (session_id, branch_id, bill_number, status, subtotal_sen,
                           service_charge_sen, tax_sen, rounding_sen, total_sen, requested_at, settled_at)
         values ($1,$2,$3,'settled',$4,$5,$6,$7,$8,$9,$10) returning id`,
        [sessionId, branchId, "DB" + billSeq, subtotal, serviceCharge, tax, rounding, total, iso(at), iso(settledAt)]
      )).rows[0].id;
      counters.bills += 1;

      await tx.query("insert into bill_order (bill_id, order_id) values ($1,$2)", [billId, orderId]);

      const method = rand() < 0.46 ? "cash" : "qr";
      const tendered = method === "cash" ? total + 500 * Math.ceil(rand() * 4) : null;
      await tx.query(
        `insert into payment (bill_id, method, amount_sen, tendered_sen, change_sen,
                              confirmed_by, idempotency_key, created_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          billId,
          method,
          total,
          tendered,
          tendered ? tendered - total : null,
          staffId,
          "demo-" + crypto.randomUUID(),
          iso(settledAt),
        ]
      );
      counters.payments += 1;
    }
  }

  // the audit row is both the "already filled" marker and a visible record
  await tx.query(
    `insert into audit_event (branch_id, actor_id, action, entity, entity_id, detail)
     values ($1::uuid,$2::uuid,$3,'branch',$1::text,$4::jsonb)`,
    [branchId, staffId, MARKER, JSON.stringify({ days, ...counters, source: "demo generator" })]
  );

  return { skipped: false, days, ...counters };
}

export async function clearDemoHistory(tx, branchId) {
  // Delete in dependency order. bill_order restricts deletes on orders, so the
  // link rows go first, then the money, then the bills, then the sales.
  const sessions = `select session_id from orders where request_id like 'demo-%' and branch_id = $1`;

  await tx.query(
    `delete from bill_order where order_id in (select id from orders where request_id like 'demo-%' and branch_id = $1)`,
    [branchId]);
  await tx.query(
    `delete from payment where bill_id in (select id from bill where session_id in (${sessions}))`,
    [branchId]);
  await tx.query(
    `delete from bill where session_id in (${sessions})`, [branchId]);
  await tx.query(
    `delete from order_item where order_id in (select id from orders where request_id like 'demo-%' and branch_id = $1)`,
    [branchId]);
  await tx.query(
    `delete from orders where request_id like 'demo-%' and branch_id = $1`, [branchId]);
  const removed = await tx.query(
    `delete from table_session
      where branch_id = $1
        and opened_at < now() - interval '1 minute'
        and id not in (select session_id from orders)
      returning id`, [branchId]);
  await tx.query("delete from audit_event where branch_id=$1 and action=$2", [branchId, MARKER]);
  return { cleared: true, sessions: removed.rows.length };
}

export { MARKER as DEMO_HISTORY_MARKER };
