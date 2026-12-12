// Foodle prototype seed — synthetic demo data only. Not real sales figures.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { acquire } from "./lock.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.FOODLE_DATA || path.join(__dirname, "..", "data");

if (!acquire(dataDir, "seed")) process.exit(1);

const db = new PGlite(dataDir);
await db.exec(fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8"));

const hash = (pw, salt = crypto.randomBytes(16).toString("hex")) =>
  `${salt}:${crypto.scryptSync(pw, salt, 32).toString("hex")}`;

const one = async (sql, params) => (await db.query(sql, params)).rows[0].id;

// wipe so re-seeding is repeatable
await db.exec(`
  truncate table demo_migration, audit_event, stock_movement, cash_movement, payment, bill, order_item_modifier,
    order_item, orders, table_session, platform_revenue, shift, product_modifier_group,
    modifier_option, modifier_group, product, category, dining_table, user_branch,
    auth_session, app_user, branch, tenant restart identity cascade;
`);

/* ------------------------------------------------------------- tenants */

const kuali = await one(
  "insert into tenant (name, slug) values ($1,$2) returning id",
  ["Kuali Kopitiam", "kuali"]);

const rezeki = await one(
  "insert into tenant (name, slug) values ($1,$2) returning id",
  ["Rezeki Nasi Campur", "rezeki"]);

const kualiShah = await one(
  "insert into branch (tenant_id, name, address, phone) values ($1,$2,$3,$4) returning id",
  [kuali, "Shah Alam", "Section 13, Shah Alam", "03-3123 4567"]);
const kualiPuncak = await one(
  "insert into branch (tenant_id, name, address, phone) values ($1,$2,$3,$4) returning id",
  [kuali, "Puncak Perdana", "Puncak Perdana, Shah Alam", "03-3366 8899"]);
const rezekiOnly = await one(
  "insert into branch (tenant_id, name, address, phone) values ($1,$2,$3,$4) returning id",
  [rezeki, "Klang", "Jalan Meru, Klang", "03-3344 5566"]);

/* --------------------------------------------------------------- users */

const mkUser = async (tenant, email, name, role, branches) => {
  const id = await one(
    `insert into app_user (tenant_id, email, password_hash, display_name, role)
     values ($1,$2,$3,$4,$5) returning id`,
    [tenant, email, hash("foodle123"), name, role]);
  for (const b of branches) await db.query("insert into user_branch (user_id, branch_id) values ($1,$2)", [id, b]);
  return id;
};

const adminId = await mkUser(kuali, "admin@foodle.test", "Nur Aisyah", "admin", [kualiShah, kualiPuncak]);
const staffId = await mkUser(kuali, "staff@foodle.test", "Hakim Roslan", "staff", [kualiShah]);
const staff2Id = await mkUser(kuali, "staff2@foodle.test", "Adlina Yusof", "staff", [kualiPuncak]);
const rezekiAdmin = await mkUser(rezeki, "admin@rezeki.test", "Siti Mariam", "admin", [rezekiOnly]);
const ownerId = await mkUser(null, "owner@foodle.test", "Platform Owner", "platform_owner", []);

/* --------------------------------------------------------------- tables */

const mkTable = async (branch, label) => {
  const token = crypto.randomBytes(9).toString("base64url");
  const id = await one(
    "insert into dining_table (branch_id, label, qr_token) values ($1,$2,$3) returning id",
    [branch, label, token]);
  return { id, label, token };
};

const tables = [];
for (const label of ["T01", "T02", "T03", "T04", "T05"]) tables.push(await mkTable(kualiShah, label));
for (const label of ["P01", "P02", "P03"]) tables.push(await mkTable(kualiPuncak, label));
for (const label of ["K01", "K02"]) tables.push(await mkTable(rezekiOnly, label));

/* ---------------------------------------------------------------- menu */

const mkCategory = (branch, name, sort) =>
  one("insert into category (branch_id, name, sort_order) values ($1,$2,$3) returning id", [branch, name, sort]);

const mkProduct = (branch, cat, name, price, desc, stock = 0) =>
  one(
    `insert into product (branch_id, category_id, name, description, price_sen, stock_qty)
     values ($1,$2,$3,$4,$5,$6) returning id`,
    [branch, cat, name, desc, price, stock]);

const mkGroup = (branch, name, min, max) =>
  one("insert into modifier_group (branch_id, name, min_select, max_select) values ($1,$2,$3,$4) returning id",
    [branch, name, min, max]);

const mkOption = (group, name, delta = 0) =>
  one("insert into modifier_option (group_id, name, price_delta_sen) values ($1,$2,$3) returning id", [group, name, delta]);

async function menuFor(branch) {
  const coffee = await mkCategory(branch, "Coffee", 1);
  const tea = await mkCategory(branch, "Tea and Local", 2);
  const food = await mkCategory(branch, "Kitchen", 3);
  const dessert = await mkCategory(branch, "Dessert", 4);

  // shared modifier groups per branch
  const milk = await mkGroup(branch, "Milk choice", 1, 1);
  await mkOption(milk, "Fresh milk", 0);
  await mkOption(milk, "Oat milk", 150);
  await mkOption(milk, "No milk", 0);

  const sugar = await mkGroup(branch, "Sugar level", 1, 1);
  for (const s of ["0%", "25%", "50%", "100%"]) await mkOption(sugar, s, 0);

  const extras = await mkGroup(branch, "Food add-ons", 0, 2);
  await mkOption(extras, "Extra cheese", 150);
  await mkOption(extras, "Add egg", 120);

  const drinkExtras = await mkGroup(branch, "Drink add-ons", 0, 2);
  await mkOption(drinkExtras, "Extra shot", 200);

  const spice = await mkGroup(branch, "Spice level", 1, 1);
  for (const s of ["Mild", "Medium", "Hot"]) await mkOption(spice, s, 0);

  const attach = async (productId, groups) => {
    for (const g of groups) await db.query(
      "insert into product_modifier_group (product_id, group_id) values ($1,$2)", [productId, g]);
  };

  const latte = await mkProduct(branch, coffee, "Cafe Latte", 900, "Double shot with steamed milk");
  const americano = await mkProduct(branch, coffee, "Long Black", 750, "Espresso and hot water");
  const mocha = await mkProduct(branch, coffee, "Cafe Mocha", 1050, "Chocolate and espresso");
  await attach(latte, [milk, sugar, drinkExtras]);
  await attach(americano, [sugar, drinkExtras]);
  await attach(mocha, [milk, sugar, drinkExtras]);

  const teh = await mkProduct(branch, tea, "Teh Tarik", 450, "Pulled milk tea");
  const limau = await mkProduct(branch, tea, "Limau Ais", 500, "Iced lime, no milk");
  await attach(teh, [sugar]);
  await attach(limau, [sugar]);

  const nasi = await mkProduct(branch, food, "Nasi Lemak Ayam", 1250, "Coconut rice, fried chicken, sambal", 40);
  const mee = await mkProduct(branch, food, "Mee Goreng", 1000, "Fried noodles with prawn", 30);
  const roti = await mkProduct(branch, food, "Roti Bakar", 550, "Toast with kaya and butter", 50);
  await attach(nasi, [spice, extras]);
  await attach(mee, [spice, extras]);
  await attach(roti, [extras]);

  const kek = await mkProduct(branch, dessert, "Pandan Cake Slice", 700, "Soft pandan sponge", 20);
  const kuih = await mkProduct(branch, dessert, "Kuih Seri Muka", 350, "Glutinous rice and pandan custard", 25);
  await attach(kek, []);
  await attach(kuih, []);

  return { latte, nasi, teh, mee };
}

const shahMenu = await menuFor(kualiShah);
await menuFor(kualiPuncak);
await menuFor(rezekiOnly);

/* --------------------------------------------------- a finished demo day */

// one settled session so the reports screen has real rows to reconcile
const sess = await one(
  "insert into table_session (branch_id, table_id, status) values ($1,$2,'closed') returning id",
  [kualiShah, tables[0].id]);

const order1 = await one(
  `insert into orders (session_id, branch_id, order_number, status, subtotal_sen, request_id, created_at)
   values ($1,$2,'ORD-0001','served',2150,'seed-req-0001', now() - interval '3 hours') returning id`,
  [sess, kualiShah]);
await db.query(
  `insert into order_item (order_id, product_id, product_name, quantity, unit_price_sen)
   values ($1,$2,'Cafe Latte',1,900), ($1,$3,'Nasi Lemak Ayam',1,1250)`,
  [order1, shahMenu.latte, shahMenu.nasi]);

const billSub = 2150;
const svc = Math.round(billSub * 0.10);
const tax = Math.round((billSub + svc) * 0.06);
const raw = billSub + svc + tax;
const total = Math.round(raw / 5) * 5;
const billId = await one(
  `insert into bill (session_id, branch_id, bill_number, status, subtotal_sen, service_charge_sen,
                     tax_sen, rounding_sen, total_sen, requested_at, settled_at)
   values ($1,$2,'BIL-0001','settled',$3,$4,$5,$6,$7, now() - interval '3 hours', now() - interval '2 hours')
   returning id`,
  [sess, kualiShah, billSub, svc, tax, total - raw, total]);
await db.query(
  `insert into payment (bill_id, method, amount_sen, tendered_sen, change_sen, confirmed_by, idempotency_key, created_at)
   values ($1,'cash',$2,$3,$4,$5,'seed-pay-0001', now() - interval '2 hours')`,
  [billId, total, total + 200, 200, staffId]);

// second settled session paid by QR
const sess2 = await one(
  "insert into table_session (branch_id, table_id, status) values ($1,$2,'closed') returning id",
  [kualiShah, tables[1].id]);
const order2 = await one(
  `insert into orders (session_id, branch_id, order_number, status, subtotal_sen, request_id, created_at)
   values ($1,$2,'ORD-0002','served',1800,'seed-req-0002', now() - interval '90 minutes') returning id`,
  [sess2, kualiShah]);
await db.query(
  `insert into order_item (order_id, product_id, product_name, quantity, unit_price_sen)
   values ($1,$2,'Cafe Latte',2,900)`, [order2, shahMenu.latte]);
const b2svc = 180, b2tax = Math.round(1980 * 0.06), b2raw = 1800 + 180 + b2tax, b2total = Math.round(b2raw / 5) * 5;
const bill2 = await one(
  `insert into bill (session_id, branch_id, bill_number, status, subtotal_sen, service_charge_sen,
                     tax_sen, rounding_sen, total_sen, requested_at, settled_at)
   values ($1,$2,'BIL-0002','settled',1800,$3,$4,$5,$6, now() - interval '80 minutes', now() - interval '70 minutes')
   returning id`,
  [sess2, kualiShah, b2svc, b2tax, b2total - b2raw, b2total]);
await db.query(
  `insert into payment (bill_id, method, amount_sen, confirmed_by, idempotency_key, created_at)
   values ($1,'qr',$2,$3,'seed-pay-0002', now() - interval '70 minutes')`,
  [bill2, b2total, staffId]);

// a live unpaid table so the staff board is not empty on first load
const liveSess = await one(
  "insert into table_session (branch_id, table_id, status, bill_requested_at) values ($1,$2,'open', now() - interval '5 minutes') returning id",
  [kualiShah, tables[2].id]);
const liveOrder = await one(
  `insert into orders (session_id, branch_id, order_number, status, subtotal_sen, kitchen_note, request_id)
   values ($1,$2,'ORD-0003','preparing',1250,'No sambal please, allergy','seed-req-0003') returning id`,
  [liveSess, kualiShah]);
await db.query(
  `insert into order_item (order_id, product_id, product_name, quantity, unit_price_sen)
   values ($1,$2,'Nasi Lemak Ayam',1,1250)`, [liveOrder, shahMenu.nasi]);

await db.query(
  `insert into shift (branch_id, user_id, opening_float_sen, status, opened_at)
   values ($1,$2,20000,'open', now() - interval '5 hours')`, [kualiShah, staffId]);

/* ---------------------------------------------------------------- stdout */

console.log("Seeded Foodle demo data");
console.log("  tenants: Kuali Kopitiam (2 branches), Rezeki Nasi Campur (1 branch)");
console.log("");
console.log("  admin@foodle.test   / foodle123   cafe admin, Kuali Shah Alam + Puncak Perdana");
console.log("  staff@foodle.test   / foodle123   staff, Kuali Shah Alam");
console.log("  staff2@foodle.test  / foodle123   staff, Kuali Puncak Perdana");
console.log("  admin@rezeki.test   / foodle123   admin, other tenant (isolation testing)");
console.log("  owner@foodle.test   / foodle123   platform owner");
console.log("");
console.log("  table QR tokens (paste into the customer tab):");
for (const t of tables) console.log(`    ${t.label.padEnd(4)} ${t.token}`);
