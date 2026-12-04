// One off: add believable trading history to an existing database so the
// reports and charts have something to draw. Safe to run twice.
//
//   node db/fill-history.mjs                 the launcher database (data-guided)
//   FOODLE_DATA=... node db/fill-history.mjs a different database
//   node db/fill-history.mjs --clear         remove the generated history
import { PGlite } from "@electric-sql/pglite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { acquire } from "./lock.mjs";
import { fillDemoHistory, clearDemoHistory } from "./demo-history.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.FOODLE_DATA || path.join(__dirname, "..", "data-guided");
const clear = process.argv.includes("--clear");

if (!acquire(dataDir, "fill-history")) process.exit(1);

const db = new PGlite(dataDir);

const { rows: branches } = await db.query(
  "select b.id, b.name, t.name as tenant from branch b join tenant t on t.id = b.tenant_id order by t.name, b.name"
);

if (!branches.length) {
  console.log("No branches in " + dataDir + ". Seed the database first: node db/seed.mjs");
  await db.close();
  process.exit(1);
}

for (const branch of branches) {
  if (clear) {
    const out = await db.transaction((tx) => clearDemoHistory(tx, branch.id));
    console.log(`cleared  ${branch.tenant} / ${branch.name}: ${out.sessions} sessions`);
  } else {
    // a per branch seed keeps each cafe's history different
    const seed = [...branch.id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 2147483647, 7);
    const out = await db.transaction((tx) => fillDemoHistory(tx, branch.id, 400, { seed }));
    if (out.skipped) console.log(`skipped  ${branch.tenant} / ${branch.name}: ${out.reason}`);
    else console.log(`filled   ${branch.tenant} / ${branch.name}: ${out.orders} orders, ${out.items} items, ${out.bills} bills, ${out.payments} payments across ${out.days} days`);
  }
}

const { rows: totals } = await db.query(
  `select count(*)::int as payments, coalesce(sum(amount_sen),0)::int as sen,
          min(created_at)::date as first_day, max(created_at)::date as last_day
     from payment`
);
console.log(`\ntotal payments: ${totals[0].payments}, RM${(totals[0].sen / 100).toFixed(2)} from ${totals[0].first_day} to ${totals[0].last_day}`);

await db.close();
