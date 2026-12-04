import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
const read = p => readFileSync(new URL('../'+p,import.meta.url),'utf8');
const source = () => readdirSync(new URL('../src',import.meta.url))
  .filter(name => /\.jsx?$/.test(name))
  .map(name => read('src/' + name)).join('\n');
test('the connected workspace includes separate menu, kitchen, floor and sales compositions',()=>{
 const html=source();
 for(const marker of ['customer-welcome','kitchen-board','floor-grid','sales-dashboard']) assert.ok(html.includes(marker),marker);
});
test('the root is the public landing page and /app is the operator workspace',()=>{
 const server=read('server.js');
 assert.match(server, /app\.get\(\['\/app', '\/demo', '\/order'/);
 assert.equal(server.includes("['/', '/app'"), false);
 assert.match(read('landing.mjs'), /app\.get\(\['\/', '\/landing'\]/);
 assert.match(read('public/landing.html'), /Register a business/);
});
