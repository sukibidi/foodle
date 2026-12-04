import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const fields = 'name,category,price_sen,description';
const migration = new URL('./supabase/migrations/20261119000100_foodle_landing_menu.sql', import.meta.url);

export function createCatalog({env=process.env, fetchImpl=fetch, db}={}) {
  const url = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (Boolean(url) !== Boolean(key)) throw new Error('Set both Supabase catalog settings or neither.');
  if (url) {
    const origin = new URL(url);
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/i.test(url) || !/^sb_publishable_[\w-]+$/.test(key)) {
      throw new Error('Use a Supabase project URL and publishable key.');
    }
    const endpoint = new URL('/rest/v1/foodle_landing_menu', origin);
    endpoint.search = new URLSearchParams({select:fields,published:'eq.true',order:'sort_order.asc,name.asc',limit:'24'});
    return async () => {
      const res = await fetchImpl(endpoint,{headers:{apikey:key,accept:'application/json'},signal:AbortSignal.timeout(5000),redirect:'error'});
      if (!res.ok) throw new Error(`Catalog request returned ${res.status}`);
      const items = await res.json();
      if (!Array.isArray(items) || !items.every(item => item && typeof item.name==='string' && typeof item.category==='string' && typeof item.description==='string' && Number.isSafeInteger(item.price_sen) && item.price_sen>=0)) throw new Error('Invalid catalog response');
      return {source:'supabase',items};
    };
  }
  let ready;
  return async () => {
    ready ??= db || (async () => {
      const local = new PGlite();
      try {
        await local.exec('create role anon; create role authenticated;');
        await local.exec(await readFile(migration,'utf8'));
        await local.exec('set role anon;');
        return local;
      } catch (error) { await local.close(); throw error; }
    })();
    const local = await ready;
    const {rows:items} = await local.query(`select ${fields} from public.foodle_landing_menu where published order by sort_order,name limit 24`);
    return {source:'demo',items};
  };
}
