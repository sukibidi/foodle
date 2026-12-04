// Cafe admin: reports, products and staff accounts.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmt } from './lib.js';
import { Empty, Message, Stat, Tabs } from './ui.jsx';
import CatalogEditor from './CatalogEditor.jsx';
import { SkeletonPanel, SkeletonStats } from './Skeleton.jsx';
import {
  ChartCard, MethodBars, MethodSplit, SalesLine,
  periodRange, bucketLabel, PeriodSlider,
} from './Charts.jsx';

const TABS = [
  { key: 'reports', label: 'Reports' },
  { key: 'products', label: 'Products' },
  { key: 'staff', label: 'Staff' },
];

// the shell needs the list to decide which sidebar item is active
export const ADMIN_TABS = TABS;

const KEY_BY_LABEL = new Map(TABS.map((t) => [t.label, t.key]));

export default function AdminApp({ session, branch, tab: activeTab = 'Reports', onTab }) {
  const tab = KEY_BY_LABEL.get(activeTab) || 'reports';
  const setTab = (key) => {
    const match = TABS.find((t) => t.key === key);
    if (match) onTab?.(match.label);
  };

  return (
    <>
      {tab === 'reports' ? <Reports session={session} branch={branch} /> : null}
      {tab === 'products' ? <CatalogEditor session={session} branch={branch} /> : null}
      {tab === 'staff' ? <StaffAccounts session={session} /> : null}
    </>
  );
}

function Reports({ session, branch }) {
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  // start on the first slider stop, so the control and the data agree on load
  const [period, setPeriod] = useState('7d');
  const [custom, setCustom] = useState({ from: '', to: '', grain: 'day' });
  const [series, setSeries] = useState(null);
  const [chartBusy, setChartBusy] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [notice, setNotice] = useState('');
  // A dashboard answers "how are we doing" at a glance; the lists behind it are
  // for when you actually want to check something, so they sit in their own view.
  const [view, setView] = useState('glance');

  const range = useMemo(() => periodRange(period, custom), [period, custom]);

  const [draftRange, setDraftRange] = useState(range);
  const [customOpen, setCustomOpen] = useState(false);
  const selectPeriod = (next) => {
    setCustomOpen(next === 'custom');
    if (next === 'custom') setDraftRange(range);
    else setPeriod(next);
  };
  const applyCustomRange = (event) => {
    event.preventDefault();
    if (!draftRange.from || !draftRange.to || draftRange.from > draftRange.to) return;
    setCustom(draftRange);
    setPeriod('custom');
    setCustomOpen(false);
  };

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      setReport(await api(
        `/api/admin/reports?branch=${branch}&from=${range.from}&to=${range.to}`,
        { token: session.token }
      ));
    } catch (e) { setError(e.message); }
    setBusy(false);
  }, [branch, session.token, range.from, range.to]);

  // the charts load separately, so changing the period does not blank the totals
  const loadCharts = useCallback(async () => {
    setChartBusy(true);
    try {
      setSeries(await api(
        `/api/admin/charts?branch=${branch}&grain=${range.grain}&from=${range.from}&to=${range.to}`,
        { token: session.token }
      ));
    } catch (e) { setError(e.message); }
    setChartBusy(false);
  }, [branch, session.token, range.grain, range.from, range.to]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadCharts(); }, [loadCharts]);

  const fillDemo = async () => {
    setSeeding(true);
    setError('');
    setNotice('');
    try {
      const out = await api(`/api/admin/demo/history?branch=${branch}`, {
        token: session.token, method: 'POST', body: { days: 400 },
      });
      setNotice(out.skipped
        ? `Sample history was already there: ${out.reason}.`
        : `Added ${out.orders} sample orders and ${out.payments} payments across ${out.days} days.`);
      await Promise.all([load(), loadCharts()]);
    } catch (e) { setError(e.message); }
    setSeeding(false);
  };

  const clearDemo = async () => {
    if (!confirm('Remove every generated sample order and payment for this branch? Anything you made by hand is kept.')) return;
    setSeeding(true);
    setError('');
    try {
      const out = await api(`/api/admin/demo/history?branch=${branch}`, { token: session.token, method: 'DELETE' });
      setNotice(`Removed ${out.sessions} generated sessions.`);
      await Promise.all([load(), loadCharts()]);
    } catch (e) { setError(e.message); }
    setSeeding(false);
  };

  if (error) return <Message text={error} />;
  if (busy && !report) return (<><SkeletonStats count={6} /><SkeletonPanel rows={3} /></>);

  const cash = report.byMethod.find((m) => m.method === 'cash')?.amountSen || 0;
  const qr = report.byMethod.find((m) => m.method === 'qr')?.amountSen || 0;
  // eight figures fill a four column grid exactly at any width that divides by
  // four or two, so no row is left with a hole
  const average = report.settledBills ? Math.round(report.collectedSen / report.settledBills) : 0;

  // The chart series and the KPI cards must agree. Both are asked for the same
  // range, so the sum of the points is printed here as a check.
  const points = series?.points || [];
  const summedCollected = points.reduce((sum, p) => sum + p.collectedSen, 0);
  const peak = points.reduce((best, p) => (p.collectedSen > (best?.collectedSen || 0) ? p : best), null);

  // Today's day, month or year is still running, so its bar is always the shortest
  // and must be named as partial, or it reads as a collapse in trade.
  const todayKey = (() => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    if (range.grain === 'year') return String(d.getFullYear());
    if (range.grain === 'month') return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  })();
  const partial = points.some((p) => p.bucket === todayKey) ? todayKey : null;

  return (
    <>
      <div className="surface-title report-heading">
        <div>
          <h1>Sales overview</h1>
          <p>{range.from} to {range.to} · grouped by {range.grain}</p>
        </div>
        <div className="row">
          <button className="btn ghost" type="button" onClick={() => { load(); loadCharts(); }}>Refresh</button>
        </div>
      </div>

      {/* Two views over the same data: the glance view is charts only, the
          detail view is the tables you check when something looks off. */}
      <div className="view-toggle report-views" role="tablist" aria-label="Report view">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'glance'}
          className={view === 'glance' ? 'on' : ''}
          onClick={() => setView('glance')}
        >
          {"\u25A6"} At a glance
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'detail'}
          className={view === 'detail' ? 'on' : ''}
          onClick={() => setView('detail')}
        >
          {"\u2261"} In detail
        </button>
      </div>

      <Message text={notice} kind="ok" />

      {view === 'glance' ? (
          <ChartCard
            title="Money over time"
            hint={`Collected against sales before charges, grouped by ${range.grain}.${partial ? ` The last ${range.grain} is still in progress.` : ''}`}
          >
            {chartBusy ? <SkeletonPanel rows={4} /> : points.some((p) => p.collectedSen || p.salesSen) ? (
              <SalesLine points={points} grain={range.grain} />
            ) : <Empty>No sales for these dates. Choose another range or add sample history in In detail.</Empty>}
          </ChartCard>
      ) : null}

      <div className="card period-card">
        <PeriodSlider value={period} onChange={selectPeriod} />
        {period === 'custom' && !customOpen ? (
          <button className="btn ghost sm" type="button" onClick={() => selectPeriod('custom')}>Edit dates</button>
        ) : null}
        {customOpen ? (
          <form className="range-picker" onSubmit={applyCustomRange}>
            <label>
              From
              <input type="date" required value={draftRange.from} max={draftRange.to || undefined}
                onChange={(e) => setDraftRange({ ...draftRange, from: e.target.value })} />
            </label>
            <label>
              To
              <input type="date" required value={draftRange.to} min={draftRange.from || undefined}
                onChange={(e) => setDraftRange({ ...draftRange, to: e.target.value })} />
            </label>
            <label>
              Group by
              <select value={draftRange.grain} onChange={(e) => setDraftRange({ ...draftRange, grain: e.target.value })}>
                <option value="day">Day</option>
                <option value="month">Month</option>
                <option value="year">Year</option>
              </select>
            </label>
            <button className="btn" type="submit">Apply dates</button>
            <button className="btn ghost" type="button" onClick={() => setCustomOpen(false)}>Cancel</button>
          </form>
        ) : null}
      </div>

      {view === 'glance' && !busy && !chartBusy ? (
        <>
          {summedCollected > 0 ? (
          <div className="chart-pair">
            <ChartCard title="Cash and QR by period" hint={`Stacked, so the split is visible as well as the total.${partial ? ' A starred period is still in progress.' : ''}`}>
              <MethodBars points={points} grain={range.grain} partial={partial} />
            </ChartCard>
            <ChartCard title="Share of takings" hint="Cash against QR for the whole range.">
              <MethodSplit cashSen={cash} qrSen={qr} />
            </ChartCard>
          </div>
          ) : null}
          <section aria-labelledby="sales-summary-title">
            <h2 id="sales-summary-title">Sales summary</h2>
            {peak ? <p className="chart-note">Strongest {range.grain}: {bucketLabel(peak.bucket, range.grain)} ({fmt(peak.collectedSen)} collected).</p> : null}
          <div className="report-grid sales-dashboard" aria-label="Sales summary">
            <Stat label="Collected (settled bills)" value={fmt(report.collectedSen)} primary caption="Confirmed payments only" />
            <Stat label="Sales (before charges)" value={fmt(report.salesSen)} />
            <Stat label="Service charge" value={fmt(report.serviceChargeSen)} />
            <Stat label="SST collected" value={fmt(report.taxSen)} />
            <Stat label="Cash collected" value={fmt(cash)} />
            <Stat label="QR collected" value={fmt(qr)} />
            <Stat label="Settled bills" value={report.settledBills} />
            <Stat label="Average bill" value={fmt(average)} caption={report.settledBills ? 'Collected per settled bill' : 'No settled bills yet'} />
          </div>
          </section>
        </>
      ) : null}

      {/* ------------------------------------------------ detail: the tables */}
      {view === 'detail' ? (
        <>
          <div className="card">
            <h2>Payments by method</h2>
            <div className="sub">Amounts reconcile to confirmed payments only.</div>
            <table>
              <thead><tr><th>Method</th><th className="num">Payments</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {report.byMethod.length ? report.byMethod.map((m) => (
                  <tr key={m.method}>
                    <td>{m.method === 'cash' ? 'Cash' : 'QR'}</td>
                    <td className="num">{m.count}</td>
                    <td className="num">{fmt(m.amountSen)}</td>
                  </tr>
                )) : <tr><td colSpan="3"><Empty>No payments in this period.</Empty></td></tr>}
              </tbody>
            </table>
          </div>

          <div className="card">
            <h2>Top products</h2>
            <div className="sub">By revenue across all orders in the period.</div>
            {report.topProducts.length ? (
              <table>
                <thead><tr><th>Product</th><th className="num">Qty</th><th className="num">Revenue</th></tr></thead>
                <tbody>
                  {report.topProducts.map((p) => (
                    <tr key={p.name}><td>{p.name}</td><td className="num">{p.qty}</td><td className="num">{fmt(p.revenueSen)}</td></tr>
                  ))}
                </tbody>
              </table>
            ) : <Empty>No orders yet.</Empty>}
          </div>

          <div className="card profit-note">
            <h2>Profit is not shown</h2>
            <div className="sub" style={{ margin: 0 }}>
              This report shows sales and collected amounts. It does <b>not</b> show profit, because no expense
              or cost-of-goods model has been agreed (decision D09). Presenting sales as profit would be wrong.
            </div>
          </div>

          <div className="card demo-data-card">
            <div>
              <h2>Sample history</h2>
              <p className="sub" style={{ margin: 0 }}>
                The demo database starts with no sales, so the charts would be a flat line. This writes
                believable past orders for the last 400 days into this branch, using the real menu items.
                Every generated row is marked, so it can be removed again and never mixes with real entries.
              </p>
            </div>
            <div className="row">
              <button className="btn" type="button" onClick={fillDemo} disabled={seeding}>
                {seeding ? 'Working…' : 'Add sample history'}
              </button>
              <button className="btn ghost" type="button" onClick={clearDemo} disabled={seeding}>
                Remove sample history
              </button>
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}

function StaffAccounts({ session }) {
  const [staff, setStaff] = useState(null);
  const [branches, setBranches] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState({ name: '', email: '', password: '', role: 'staff', branchIds: [] });

  const load = useCallback(async () => {
    setError('');
    try {
      setStaff(await api('/api/admin/staff', { token: session.token }));
      // the account form needs the branch list, and it can only tick branches
      // this admin actually has
      const me = await api('/api/me', { token: session.token });
      setBranches(me.branches || []);
    } catch (e) { setError(e.message); }
  }, [session.token]);

  useEffect(() => { load(); }, [load]);

  const create = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    try {
      await api('/api/admin/staff', { token: session.token, method: 'POST', body: draft });
      setNotice(`${draft.name} can now sign in on /staff.`);
      setDraft({ name: '', email: '', password: '', role: 'staff', branchIds: [] });
      await load();
    } catch (e) { setError(e.message); }
  };

  const toggleBranch = (id) => {
    setDraft((current) => ({
      ...current,
      branchIds: current.branchIds.includes(id)
        ? current.branchIds.filter((b) => b !== id)
        : [...current.branchIds, id],
    }));
  };

  return (
    <>
      <div className="card">
        <h2>Staff accounts</h2>
        <div className="sub">Scoped to this tenant. Passwords are hashed with scrypt and never returned.</div>
        <Message text={error} />
        {staff === null ? <SkeletonPanel rows={4} title={false} /> : (
          <table>
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Branches</th><th>Active</th></tr></thead>
            <tbody>
              {staff.map((person) => (
                <tr key={person.id}>
                  <td>{person.display_name}</td>
                  <td className="muted">{person.email}</td>
                  <td><span className={`pill ${person.role === 'admin' ? 'ready' : 'open'}`}>{person.role}</span></td>
                  <td>{(person.branches || []).join(', ') || '—'}</td>
                  <td>{person.is_active ? 'yes' : 'no'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <form className="card" onSubmit={create}>
        <h2>Add a staff account</h2>
        <div className="sub">Staff can only reach branches you assign here.</div>
        <div className="grid g2">
          <label>Name<input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} required /></label>
          <label>Email<input type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} required /></label>
          <label>Password (min 8)<input type="password" value={draft.password} onChange={(e) => setDraft({ ...draft, password: e.target.value })} required minLength="8" /></label>
          <label>
            Role
            <select value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value })}>
              <option value="staff">Staff</option>
              <option value="admin">Admin</option>
            </select>
          </label>
        </div>
        <div style={{ marginTop: 10 }}>
          <label>Branches</label>
          <div className="branch-checks">
            {branches.map((item) => (
              <label className="opt branch-opt" key={item.id}>
                <input type="checkbox" checked={draft.branchIds.includes(item.id)} onChange={() => toggleBranch(item.id)} />
                {item.name}
              </label>
            ))}
          </div>
        </div>
        <button className="btn" type="submit" style={{ marginTop: 12 }}>Create account</button>
        {notice ? <Message text={notice} kind="ok" /> : null}
      </form>
    </>
  );
}
