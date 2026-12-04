// Platform owner and the prototype notes page. Both are small and read only
// apart from the tenant switch.
import { useCallback, useEffect, useState } from 'react';
import { api } from './lib.js';
import { Empty, Message } from './ui.jsx';
import { SkeletonPanel } from './Skeleton.jsx';

export function PlatformApp({ session }) {
  const [tenants, setTenants] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setTenants(await api('/api/platform/tenants', { token: session.token }));
    } catch (e) { setError(e.message); }
  }, [session.token]);

  useEffect(() => { load(); }, [load]);

  const toggle = async (tenant) => {
    setError('');
    try {
      await api('/api/platform/tenants/' + tenant.id, {
        token: session.token,
        method: 'PATCH',
        body: { isActive: !tenant.is_active },
      });
      await load();
    } catch (e) { setError(e.message); }
  };

  return (
    <div className="card">
      <h2>Cafe tenants</h2>
      <div className="sub">The platform owner manages tenants and their active status. This role has no access to cafe money or orders.</div>
      <Message text={error} />
      {tenants === null ? <SkeletonPanel rows={4} title={false} /> : (
        <table>
          <thead><tr><th>Tenant</th><th>Slug</th><th className="num">Branches</th><th>Status</th><th /></tr></thead>
          <tbody>
            {tenants.map((tenant) => (
              <tr key={tenant.id}>
                <td><b>{tenant.name}</b></td>
                <td className="muted">{tenant.slug}</td>
                <td className="num">{tenant.branches}</td>
                <td><span className={`pill ${tenant.is_active ? 'settled' : 'cancelled'}`}>{tenant.is_active ? 'active' : 'disabled'}</span></td>
                <td>
                  <button className={`btn sm ${tenant.is_active ? 'ghost' : ''}`} type="button" onClick={() => toggle(tenant)}>
                    {tenant.is_active ? 'Disable' : 'Enable'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const RULES = [
  ['Prices and totals always come from the database, never the client', 'POST /api/orders'],
  ['A retried order with the same requestId never creates a second ticket', 'orders.request_id unique'],
  ['A repeat payment with the same idempotency key records money once', 'payment.idempotency_key unique'],
  ['Staff cannot read or act on another branch', 'requireBranch on every route'],
  ["Tenants cannot see each other's records", 'tenant scoping plus tests'],
  ['Requesting a bill never marks it paid', 'separate bill and payment rows'],
  ['Stock cannot go negative on a tracked product', 'conditional update inside a transaction'],
  ['An invalid preparation jump is rejected', 'PREP_FLOW transition map'],
  ['Passwords are hashed with scrypt and never returned by any endpoint', 'app_user.password_hash'],
];

const ACCOUNTS = [
  ['admin@foodle.test', 'foodle123', 'cafe admin, two branches'],
  ['staff@foodle.test', 'foodle123', 'staff, Shah Alam'],
  ['staff2@foodle.test', 'foodle123', 'staff, Puncak Perdana'],
  ['admin@rezeki.test', 'foodle123', 'admin of a different tenant, for isolation testing'],
  ['owner@foodle.test', 'foodle123', 'platform owner'],
];

export function DocsApp() {
  return (
    <>
      <div className="card">
        <h2>What this prototype demonstrates</h2>
        <div className="sub">Built from the Foodle design documents. Everything below runs against a real Postgres database.</div>
        <div className="grid g2">
          <div>
            <h3 className="small-head">Decisions taken to unblock the build</h3>
            <ul className="rule-list">
              <li><b>D01</b> — a bill covers a whole table session, not one order</li>
              <li><b>D02</b> — Node 22+, Express, React, Postgres</li>
              <li><b>D03</b> — polling every 2.5s, no SSE or WebSockets</li>
              <li><b>D05</b> — one route family, /api/...</li>
              <li><b>D06</b> — 10% service charge, 6% SST, integer sen, 5-sen rounding</li>
              <li><b>D07</b> — preparation and settlement are separate</li>
            </ul>
          </div>
          <div>
            <h3 className="small-head">Deliberately not shown</h3>
            <ul className="rule-list">
              <li>Profit figures — no agreed expense model (D09)</li>
              <li>Automatic payment gateways — manual confirmation only</li>
              <li>Kitchen printers, delivery operations, OCR import</li>
              <li>Card payments, tips, split or merged bills</li>
              <li>Two-factor authentication</li>
            </ul>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>Security and correctness rules enforced</h2>
        <div className="sub">Not decorative. Each one has a failing-request test.</div>
        <table>
          <thead><tr><th>Rule</th><th>Where</th></tr></thead>
          <tbody>
            {RULES.map(([rule, where]) => <tr key={rule}><td>{rule}</td><td>{where}</td></tr>)}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h2>Demo accounts</h2>
        <div className="sub">Synthetic data only. These are not real people or real sales.</div>
        <table>
          <thead><tr><th>Email</th><th>Password</th><th>Role</th></tr></thead>
          <tbody>
            {ACCOUNTS.map(([email, password, role]) => (
              <tr key={email}><td>{email}</td><td>{password}</td><td>{role}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="sub" style={{ marginTop: 12 }}>
          Amounts on every screen are integer sen shown as ringgit. The sample database starts with no sales,
          so a total of RM0.00 means nothing has been collected yet, not that the screen is broken.
        </p>
      </div>
    </>
  );
}
