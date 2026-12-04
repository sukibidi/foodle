import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { resolveBindHost } from '../presentation.mjs';
const read = p => readFileSync(new URL('../'+p,import.meta.url),'utf8');
// the React sources are several files; join them so a marker can live in any of them
const source = () => readdirSync(new URL('../src',import.meta.url))
  .filter(name => /\.jsx?$/.test(name))
  .map(name => read('src/' + name)).join('\n');
test('presentation layout uses one working column beside the sidebar',()=>{
  // the help column is gone on every screen, so the work area is a single column
  assert.match(read('src/App.jsx'),/className="workspace-shell pos-shell"/);
  assert.match(read('public/pos.css'),/\.pos-shell\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\);/);
  // and the shell no longer renders it
  assert.doesNotMatch(read('src/App.jsx'),/<Rail/);
});
test('network binding is opt-in and HTTP checkout does not require randomUUID',()=>{
  assert.match(read('server.js'),/resolveBindHost\(/);
  const all=source();
  assert.doesNotMatch(all,/crypto\.randomUUID\(/);
  assert.match(all,/crypto\.getRandomValues\(/);
});
test('presentation only accepts an assigned private address with the demo database',()=>{
  const wifi={wifi:[{address:'192.168.1.15',internal:false},{address:'8.8.8.8',internal:false}]};
  assert.equal(resolveBindHost(undefined,false,wifi),'127.0.0.1');
  assert.equal(resolveBindHost('192.168.1.15',true,wifi),'192.168.1.15');
  for(const [host,demo] of [['0.0.0.0',true],['8.8.8.8',true],['192.168.1.16',true],['192.168.1.15',false]]) assert.throws(()=>resolveBindHost(host,demo,wifi));
});
