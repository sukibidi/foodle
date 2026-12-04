import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const source = () => readdirSync(new URL('../src', import.meta.url))
  .filter((name) => /\.jsx?$/.test(name))
  .map((name) => read('src/' + name)).join('\n');
// The shell is a left sidebar with the working area beside it. Staff and Admin
// must both come through that one shell, so they never drift apart again.
test('every operator screen renders through the shared sidebar shell', () => {
  const app = read('src/App.jsx');
  assert.match(app, /<SideNav/);
  assert.match(app, /<StaffApp/);
  assert.match(app, /<AdminApp/);
});

test('the sidebar lists the screens and the tasks for the current page', () => {
  const nav = read('src/SideNav.jsx');
  for (const page of ['/order', '/staff', '/admin', '/platform']) {
    assert.ok(nav.includes(`href: '${page}'`), `sidebar is missing ${page}`);
  }
  for (const tab of ['Live Orders', 'Table QR', 'Unpaid Bills', 'Menu Items', 'Stock']) {
    assert.ok(nav.includes(`tab: '${tab}'`), `sidebar is missing the ${tab} tab`);
  }
  assert.match(nav, /aria-current/);
});

// The tab has to live above the page, or the sidebar cannot move it.
test('the active tab is held by the shell, not by each page', () => {
  const app = read('src/App.jsx');
  assert.match(app, /const \[staffTab, setStaffTab\]/);
  assert.match(app, /const \[adminTab, setAdminTab\]/);
  for (const file of ['src/StaffApp.jsx', 'src/AdminApp.jsx']) {
    assert.match(read(file), /tab: activeTab/, `${file} must accept the tab from the shell`);
  }
});
test('reports lead with collected payments rather than treating all metrics equally',()=>{
  const reports=read('src/AdminApp.jsx');
  assert.match(reports, /primary caption="Confirmed payments only"/);
  assert.ok(reports.indexOf('Collected (settled bills)') < reports.indexOf('Sales (before charges)'));
});
