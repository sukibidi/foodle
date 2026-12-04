import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const fixture = {name:'Cafe Latte',category:'Coffee',price_sen:900,description:'Espresso and milk'};
const config = {SUPABASE_URL:'https://foodle-demo.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};

test('landing catalog reads Supabase using the publishable key and labels the source', async () => {
  const { createCatalog } = await import('../landing-catalog.mjs');
  const load = createCatalog({env:config, fetchImpl:async (url, options) => {
    assert.equal(url.pathname,'/rest/v1/foodle_landing_menu');
    assert.equal(options.headers.apikey,config.SUPABASE_PUBLISHABLE_KEY);
    assert.equal(options.headers.Authorization,undefined);
    return new Response(JSON.stringify([fixture]));
  }});
  assert.deepEqual(await load(),{source:'supabase',items:[fixture]});
});

test('configured remote failures never silently switch to demo data', async () => {
  const { createCatalog } = await import('../landing-catalog.mjs');
  const load = createCatalog({env:config,fetchImpl:async () => new Response('',{status:503})});
  await assert.rejects(load);
  assert.throws(() => createCatalog({env:{SUPABASE_URL:config.SUPABASE_URL}}));
});

test('migration makes only published catalog items readable without write access', async () => {
  const { createCatalog } = await import('../landing-catalog.mjs');
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated;');
    await db.exec(await readFile(new URL('../supabase/migrations/20261119000100_foodle_landing_menu.sql',import.meta.url),'utf8'));
    await db.exec("update public.foodle_landing_menu set published=false where name='Cafe Latte'; set role anon;");
    const load = createCatalog({env:{}, db});
    const data = await load();
    assert.equal(data.source,'demo');
    assert.ok(data.items.length >= 3);
    assert.ok(!data.items.some(row => row.name === 'Cafe Latte'));
    const {rows} = await db.query("select has_table_privilege(current_user, 'public.foodle_landing_menu', 'INSERT') as writable");
    assert.equal(rows[0].writable,false);
  } finally { await db.close(); }
});
