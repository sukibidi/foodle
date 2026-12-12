// Generates seed SQL for the hosted Foodle database from the same demo data as
// db/seed.mjs. Deterministic UUIDs so the file can be re-run and audited.
import crypto from 'node:crypto';
import fs from 'node:fs';

const hash = (pw) => {
  const salt = crypto.createHash('sha256').update('foodle-demo-salt:' + pw).digest('hex').slice(0, 32);
  return `${salt}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
};
const PW = hash('foodle123');

let n = 0;
const uid = () => {
  n += 1;
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
};
const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

const out = [];
out.push('begin;');
out.push(`truncate table demo_migration, audit_event, stock_movement, cash_movement, payment, bill, order_item_modifier,
  order_item, orders, table_session, platform_revenue, shift, product_modifier_group,
  modifier_option, modifier_group, product, category, dining_table, user_branch,
  auth_session, app_user, branch, tenant restart identity cascade;`);

/* tenants + branches */
const kuali = uid();
const rezeki = uid();
out.push(`insert into tenant (id,name,slug) values
 (${q(kuali)},'Kuali Kopitiam','kuali'),
 (${q(rezeki)},'Rezeki Nasi Campur','rezeki');`);

const kualiShah = uid(), kualiPuncak = uid(), rezekiOnly = uid();
out.push(`insert into branch (id,tenant_id,name,address,phone) values
 (${q(kualiShah)},${q(kuali)},'Shah Alam','Section 13, Shah Alam','03-3123 4567'),
 (${q(kualiPuncak)},${q(kuali)},'Puncak Perdana','Puncak Perdana, Shah Alam','03-3366 8899'),
 (${q(rezekiOnly)},${q(rezeki)},'Klang','Jalan Meru, Klang','03-3344 5566');`);

/* users */
const users = [
  ['admin@foodle.test', 'Nur Aisyah', 'admin', kuali, [kualiShah, kualiPuncak]],
  ['staff@foodle.test', 'Hakim Roslan', 'staff', kuali, [kualiShah]],
  ['staff2@foodle.test', 'Adlina Yusof', 'staff', kuali, [kualiPuncak]],
  ['admin@rezeki.test', 'Siti Mariam', 'admin', rezeki, [rezekiOnly]],
  ['owner@foodle.test', 'Platform Owner', 'platform_owner', null, []],
];
const userIds = {};
const userRows = [], branchRows = [];
for (const [email, name, role, tenant, branches] of users) {
  const id = uid();
  userIds[email] = id;
  userRows.push(`(${q(id)},${tenant ? q(tenant) : 'null'},${q(email)},${q(PW)},${q(name)},${q(role)})`);
  for (const b of branches) branchRows.push(`(${q(id)},${q(b)})`);
}
out.push(`insert into app_user (id,tenant_id,email,password_hash,display_name,role) values\n ${userRows.join(',\n ')};`);
out.push(`insert into user_branch (user_id,branch_id) values\n ${branchRows.join(',\n ')};`);

/* tables */
const tables = [];
const tableRows = [];
const mkTable = (branch, label) => {
  const id = uid();
  const token = crypto.createHash('sha256').update('foodle-qr:' + label).digest('base64url').slice(0, 12);
  tables.push({ id, label, token });
  tableRows.push(`(${q(id)},${q(branch)},${q(label)},${q(token)})`);
};
for (const l of ['T01', 'T02', 'T03', 'T04', 'T05']) mkTable(kualiShah, l);
for (const l of ['P01', 'P02', 'P03']) mkTable(kualiPuncak, l);
for (const l of ['K01', 'K02']) mkTable(rezekiOnly, l);
out.push(`insert into dining_table (id,branch_id,label,qr_token) values\n ${tableRows.join(',\n ')};`);

/* menu */
const catRows = [], prodRows = [], grpRows = [], optRows = [], pmgRows = [];

const menuFor = (branch, tag) => {
  const cat = {};
  const mkCat = (name, sort) => { const id = uid(); cat[name] = id; catRows.push(`(${q(id)},${q(branch)},${q(name)},${sort})`); return id; };
  const coffee = mkCat('Coffee', 1), tea = mkCat('Tea and Local', 2), food = mkCat('Kitchen', 3), dessert = mkCat('Dessert', 4);

  const grp = (name, min, max) => { const id = uid(); grpRows.push(`(${q(id)},${q(branch)},${q(name)},${min},${max})`); return id; };
  const opt = (group, name, delta = 0) => { const id = uid(); optRows.push(`(${q(id)},${q(group)},${q(name)},${delta})`); return id; };

  const milk = grp('Milk choice', 1, 1);
  opt(milk, 'Fresh milk', 0); opt(milk, 'Oat milk', 150); opt(milk, 'No milk', 0);
  const sugar = grp('Sugar level', 1, 1);
  for (const s of ['0%', '25%', '50%', '100%']) opt(sugar, s, 0);
  const extras = grp('Food add-ons', 0, 2);
  opt(extras, 'Extra cheese', 150); opt(extras, 'Add egg', 120);
  const drinkExtras = grp('Drink add-ons', 0, 2);
  opt(drinkExtras, 'Extra shot', 200);
  const spice = grp('Spice level', 1, 1);
  for (const s of ['Mild', 'Medium', 'Hot']) opt(spice, s, 0);

  const prod = (c, name, price, desc, stock = 0) => {
    const id = uid();
    prodRows.push(`(${q(id)},${q(branch)},${q(c)},${q(name)},${q(desc)},${price},${stock})`);
    return id;
  };
  const attach = (pid, groups) => { for (const g of groups) pmgRows.push(`(${q(pid)},${q(g)})`); };

  const latte = prod(coffee, 'Cafe Latte', 900, 'Double shot with steamed milk');
  const americano = prod(coffee, 'Long Black', 750, 'Espresso and hot water');
  const mocha = prod(coffee, 'Cafe Mocha', 1050, 'Chocolate and espresso');
  attach(latte, [milk, sugar, drinkExtras]);
  attach(americano, [sugar, drinkExtras]);
  attach(mocha, [milk, sugar, drinkExtras]);

  const teh = prod(tea, 'Teh Tarik', 450, 'Pulled milk tea');
  const limau = prod(tea, 'Limau Ais', 500, 'Iced lime, no milk');
  attach(teh, [sugar]); attach(limau, [sugar]);

  const nasi = prod(food, 'Nasi Lemak Ayam', 1250, 'Coconut rice, fried chicken, sambal', 40);
  const mee = prod(food, 'Mee Goreng', 1000, 'Fried noodles with prawn', 30);
  const roti = prod(food, 'Roti Bakar', 550, 'Toast with kaya and butter', 50);
  attach(nasi, [spice, extras]); attach(mee, [spice, extras]); attach(roti, [extras]);

  const kek = prod(dessert, 'Pandan Cake Slice', 700, 'Soft pandan sponge', 20);
  const kuih = prod(dessert, 'Kuih Seri Muka', 350, 'Glutinous rice and pandan custard', 25);

  return { latte, nasi };
};

const shahMenu = menuFor(kualiShah, 'shah');
menuFor(kualiPuncak, 'puncak');
menuFor(rezekiOnly, 'klang');

out.push(`insert into category (id,branch_id,name,sort_order) values\n ${catRows.join(',\n ')};`);
out.push(`insert into product (id,branch_id,category_id,name,description,price_sen,stock_qty) values\n ${prodRows.join(',\n ')};`);
out.push(`insert into modifier_group (id,branch_id,name,min_select,max_select) values\n ${grpRows.join(',\n ')};`);
out.push(`insert into modifier_option (id,group_id,name,price_delta_sen) values\n ${optRows.join(',\n ')};`);
out.push(`insert into product_modifier_group (product_id,group_id) values\n ${pmgRows.join(',\n ')};`);

/* demo trading day */
const sess = uid();
out.push(`insert into table_session (id,branch_id,table_id,status,opened_at,closed_at)
 values (${q(sess)},${q(kualiShah)},${q(tables[0].id)},'closed', now() - interval '4 hours', now() - interval '2 hours');`);

const order1 = uid();
out.push(`insert into orders (id,session_id,branch_id,order_number,status,subtotal_sen,request_id,created_at)
 values (${q(order1)},${q(sess)},${q(kualiShah)},'ORD-0001','served',2150,'seed-req-0001', now() - interval '3 hours');`);
out.push(`insert into order_item (id,order_id,product_id,product_name,quantity,unit_price_sen) values
 (${q(uid())},${q(order1)},${q(shahMenu.latte)},'Cafe Latte',1,900),
 (${q(uid())},${q(order1)},${q(shahMenu.nasi)},'Nasi Lemak Ayam',1,1250);`);

const billSub = 2150, svc = Math.round(billSub * 0.10), tax = Math.round((billSub + svc) * 0.06);
const raw = billSub + svc + tax, total = Math.round(raw / 5) * 5;
const billId = uid();
out.push(`insert into bill (id,session_id,branch_id,bill_number,status,subtotal_sen,service_charge_sen,tax_sen,rounding_sen,total_sen,requested_at,settled_at)
 values (${q(billId)},${q(sess)},${q(kualiShah)},'BIL-0001','settled',${billSub},${svc},${tax},${total - raw},${total}, now() - interval '3 hours', now() - interval '2 hours');`);
out.push(`insert into bill_order (bill_id,order_id) values (${q(billId)},${q(order1)});`);
out.push(`insert into payment (id,bill_id,method,amount_sen,tendered_sen,change_sen,confirmed_by,idempotency_key,created_at)
 values (${q(uid())},${q(billId)},'cash',${total},${total + 200},200,${q(userIds['staff@foodle.test'])},'seed-pay-0001', now() - interval '2 hours');`);

const sess2 = uid(), order2 = uid();
out.push(`insert into table_session (id,branch_id,table_id,status,opened_at,closed_at)
 values (${q(sess2)},${q(kualiShah)},${q(tables[1].id)},'closed', now() - interval '110 minutes', now() - interval '60 minutes');`);
out.push(`insert into orders (id,session_id,branch_id,order_number,status,subtotal_sen,request_id,created_at)
 values (${q(order2)},${q(sess2)},${q(kualiShah)},'ORD-0002','served',1800,'seed-req-0002', now() - interval '90 minutes');`);
out.push(`insert into order_item (id,order_id,product_id,product_name,quantity,unit_price_sen)
 values (${q(uid())},${q(order2)},${q(shahMenu.latte)},'Cafe Latte',2,900);`);
const b2svc = 180, b2tax = Math.round(1980 * 0.06), b2raw = 1800 + 180 + b2tax, b2total = Math.round(b2raw / 5) * 5;
const bill2 = uid();
out.push(`insert into bill (id,session_id,branch_id,bill_number,status,subtotal_sen,service_charge_sen,tax_sen,rounding_sen,total_sen,requested_at,settled_at)
 values (${q(bill2)},${q(sess2)},${q(kualiShah)},'BIL-0002','settled',1800,${b2svc},${b2tax},${b2total - b2raw},${b2total}, now() - interval '80 minutes', now() - interval '70 minutes');`);
out.push(`insert into bill_order (bill_id,order_id) values (${q(bill2)},${q(order2)});`);
out.push(`insert into payment (id,bill_id,method,amount_sen,confirmed_by,idempotency_key,created_at)
 values (${q(uid())},${q(bill2)},'qr',${b2total},${q(userIds['staff@foodle.test'])},'seed-pay-0002', now() - interval '70 minutes');`);

const liveSess = uid(), liveOrder = uid();
out.push(`insert into table_session (id,branch_id,table_id,status,bill_requested_at,opened_at)
 values (${q(liveSess)},${q(kualiShah)},${q(tables[2].id)},'open', now() - interval '5 minutes', now() - interval '25 minutes');`);
out.push(`insert into orders (id,session_id,branch_id,order_number,status,subtotal_sen,kitchen_note,request_id)
 values (${q(liveOrder)},${q(liveSess)},${q(kualiShah)},'ORD-0003','preparing',1250,'No sambal please, allergy','seed-req-0003');`);
out.push(`insert into order_item (id,order_id,product_id,product_name,quantity,unit_price_sen)
 values (${q(uid())},${q(liveOrder)},${q(shahMenu.nasi)},'Nasi Lemak Ayam',1,1250);`);

out.push(`insert into shift (id,branch_id,user_id,opening_float_sen,status,opened_at)
 values (${q(uid())},${q(kualiShah)},${q(userIds['staff@foodle.test'])},20000,'open', now() - interval '5 hours');`);

out.push('commit;');

const file = 'supabase/migrations/20261118000200_foodle_seed.sql';
fs.writeFileSync(file, out.join('\n') + '\n', 'utf8');

console.log('Wrote ' + file);
console.log('QR tokens:');
for (const t of tables) console.log('  ' + t.label + '  ' + t.token);
