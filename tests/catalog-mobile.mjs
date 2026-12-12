// Run from the repo root with playwright-core on NODE_PATH and BROWSER_EXE
// pointing to Chromium/Edge. Scratch-only PGlite; never accepts a live BASE.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
const { chromium } = createRequire(import.meta.url)('playwright-core');
const bundle = await build({ entryPoints:['src/main.jsx'], bundle:true, write:false, jsx:'automatic', loader:{'.js':'jsx'}, minify:true });
const socket = createServer(); socket.listen(0, '127.0.0.1'); await once(socket, 'listening');
const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
const base = `http://127.0.0.1:${port}`;
const data = await mkdtemp(join(process.env.FOODLE_QA_TMP || tmpdir(), 'catalog-mobile-'));
const env = {...process.env, FOODLE_DATA:data, DATABASE_URL:'', FOODLE_GUIDED:'', FOODLE_TEST_CATALOG:'1', FOODLE_PRESENTATION_HOST:'127.0.0.1', PORT:String(port)};
let server, browser;
try {
  const seed = execFileSync(process.execPath, ['db/seed.mjs'], {env,encoding:'utf8'});
  const table = seed.match(/^\s*T01\s+(\S+)/m)[1];
  server = spawn(process.execPath,['server.js'],{env,stdio:['ignore','pipe','inherit']});
  await new Promise((resolve,reject) => {
    const timeout = setTimeout(() => reject(Error('Isolated server did not start')), 30000);
    server.stdout.on('data', d => { if (String(d).includes(`:${port}  (db: pglite)`)) {clearTimeout(timeout); resolve();} });
    server.once('exit', () => {clearTimeout(timeout); reject(Error('Isolated server exited'));});
  });
  const guest = async () => (await (await fetch(`${base}/api/menu?table=${encodeURIComponent(table)}`)).json());
  const {branch} = await guest();
  browser = await chromium.launch({executablePath:process.env.BROWSER_EXE});
  const failures = [];
  for (const [role,width,view] of [['staff',320,'List'],['staff',390,'Pictures'],['admin',390,'List'],['admin',320,'Pictures'],['admin',1280,'List']]) {
    const page = await browser.newPage({viewport:{width,height:740},hasTouch:true});
    page.setDefaultTimeout(5000);
    try {
      await page.route('**/app.js', route => route.fulfill({contentType:'application/javascript', body:bundle.outputFiles[0].text}));
      const login = await (await page.request.post(base+'/api/auth/login',{data:{email:`${role}@foodle.test`,password:'foodle123'}})).json();
      await page.addInitScript(({role,login,branch}) => {
        for(const [k,v] of Object.entries({token:login.token,user:JSON.stringify(login.user),branch:branch.id})) sessionStorage.setItem(`foodle.${role}.${k}`,v);
      },{role,login,branch});
      await page.goto(`${base}/${role}`);
      const button = name => page.getByRole('button',{name,exact:true});
      if(await page.locator('.pos-nav-toggle').isVisible()) await page.locator('.pos-nav-toggle').tap();
      await button(role==='staff'?'Menu Items':'Products').tap();
      if(view==='Pictures') await page.getByRole('button',{name:/Pictures/}).tap();
      const name = 'Teh Tarik';
      const row = page.locator(view==='List'?'tbody tr':'.item-tile').filter({has:page.getByText(name,{exact:true})});
      const action = label => row.getByRole('button',{name:label,exact:true});
      await row.waitFor();
      // Vertical scrolling is expected; do not let automation reveal clipped columns horizontally.
      await row.evaluate(e=>e.scrollIntoView({block:'center',inline:'nearest'}));
      assert.equal(await page.evaluate(()=>document.querySelector('.catalog-list')?.scrollLeft || window.scrollX),0);
      for(const label of ['Edit','Archive']) {
        const b = await action(label).boundingBox();
        assert.ok(b && b.x>=0 && b.x+b.width<=width, `${label} clipped at ${JSON.stringify(b)}, viewport ${width}`);
        assert.ok(b.height>=44 && b.width>=44, `${label} touch target ${JSON.stringify(b)}`);
        assert.ok(await action(label).evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),`${label} obscured`);
      }
      await action('Edit').tap();
      const edit = page.getByRole('dialog',{name:'Edit menu item'});
      await edit.waitFor();
      assert.ok(await edit.evaluate(el=>{const r=el.getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight && el.contains(document.activeElement);}));
      const price = Number(await edit.getByLabel('Price (RM)').inputValue())+0.1;
      await edit.getByLabel('Price (RM)').fill(price.toFixed(2));
      await button('Save item').press('Enter'); await edit.waitFor({state:'hidden'});
      const saved = (await guest()).products.find(p=>p.name===name);
      assert.equal(saved.priceSen,Math.round(price*100));
      await action('Archive').tap();
      const confirm = page.getByRole('dialog',{name:`Archive ${name}?`});
      await confirm.waitFor(); assert.ok(await confirm.getByRole('button',{name:'Cancel'}).evaluate(e=>e===document.activeElement));
      await page.keyboard.press('Escape'); await confirm.waitFor({state:'hidden'});
      assert.ok(await action('Archive').evaluate(e=>e===document.activeElement));
      assert.ok((await guest()).products.some(p=>p.id===saved.id));
      await action('Archive').press('Enter'); await confirm.getByRole('button',{name:'Archive',exact:true}).tap();
      await row.waitFor({state:'hidden'}); assert.ok(!(await guest()).products.some(p=>p.id===saved.id));
      await page.getByRole('button',{name:/^Archived /}).tap(); await action('Restore').tap();
      const restore = page.getByRole('dialog',{name:`Restore ${name}?`});
      await restore.getByRole('button',{name:'Cancel',exact:true}).tap();
      assert.ok(!(await guest()).products.some(p=>p.id===saved.id));
      await action('Restore').press('Enter');
      await restore.getByRole('button',{name:'Restore',exact:true}).press('Enter');
      await row.waitFor({state:'hidden'}); assert.ok((await guest()).products.some(p=>p.id===saved.id));
      console.log('PASS',role,width,view);
    } catch(e) { failures.push(`${role} ${width} ${view}: ${e.message}`); } finally { await page.close(); }
  }
  assert.deepEqual(failures,[]);
} finally {
  await browser?.close();
  if(server && server.exitCode===null) { const stopped=once(server,'exit'); server.kill(); await stopped; }
  await rm(data,{recursive:true,force:true,maxRetries:5});
}
