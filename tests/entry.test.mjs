import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('guest order and operator entry URLs are distinct',()=>{
 const server=read('server.js');
 for(const entry of ['/order','/staff','/admin']) assert.ok(server.includes(`'${entry}'`));
 const lib=read('src/lib.js');
 assert.match(lib,/export const isGuestEntry/);
 assert.match(lib,/entry === 'customer'/);
 // a guest request never carries an Authorization header
 assert.match(lib,/if \(!guest && token\) sent\.Authorization/);
 // operators keep a session per entry, guests keep none
 assert.match(lib,/sessionStorage\.getItem\(authKey\(entry, 'token'\)\)/);
 assert.match(lib,/if \(isGuestEntry\(entry\)\) return/);
});
test('the page ships a React bundle and no inline view code',()=>{
 const page=read('public/index.html');
 assert.match(page,/<div id="root"><\/div>/);
 assert.match(page,/<script src="\/app\.js" defer>/);
 assert.doesNotMatch(page,/state\.token\s*=\s*sessionStorage/);
 assert.match(read('src/main.jsx'),/createRoot\(document\.getElementById\('root'\)\)/);
});
test('the provided palette is available through shared design tokens',()=>{
 const css=read('public/service.css').toLowerCase();
 for(const color of ['#a14646','#da6556','#eb895b','#fdb773']) assert.ok(css.includes(color),color);
});
