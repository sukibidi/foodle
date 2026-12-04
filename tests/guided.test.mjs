import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {tableBill} from '../guided-flow.mjs';
test('the unified workspace offers sample table access without a QR code', async()=>{
 const page=await readFile(new URL('../src/CustomerApp.jsx',import.meta.url),'utf8');
 const all=(await Promise.all((await readdir(new URL('../src',import.meta.url))).filter(n=>/\.jsx?$/.test(n)).map(n=>readFile(new URL('../src/'+n,import.meta.url),'utf8')))).join('\n');
 assert.match(all,/id="demo-table"/);
 assert.match(all,/api\/demo\/table/);
 assert.ok(page.includes('Open sample table'));
});
test('payment stays separate from preparation and later orders are not charged twice',()=>{
 const items=[{id:'a',subtotal_sen:900,bill_status:'settled'},{id:'b',subtotal_sen:1250,bill_status:null}];
 assert.deepEqual(tableBill(items),{ids:['b'],subtotal:1250});
});
