// Staff terminal: kitchen board, tables, table QR cards, bills, cash drawer,
// menu items and stock. Each tab is its own component with its own fetch.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmt } from './lib.js';
import { BillLines, Empty, Message, Modal, Stat, SurfaceTitle, Tabs } from './ui.jsx';
import CatalogEditor from './CatalogEditor.jsx';
import { SkeletonPanel, SkeletonStats } from './Skeleton.jsx';
import { Receipt, shortTime } from './Receipt.jsx';

const TABS = [
  { key: 'live', label: 'Live Orders' },
  { key: 'tables', label: 'Table List' },
  { key: 'qr', label: 'Table QR' },
  { key: 'bills', label: 'Unpaid Bills' },
  { key: 'shift', label: 'Cash Drawer' },
  { key: 'products', label: 'Menu Items' },
  { key: 'stock', label: 'Stock' },
];

// the shell needs the list to decide which sidebar item is active
export const STAFF_TABS = TABS;

const KEY_BY_LABEL = new Map(TABS.map((t) => [t.label, t.key]));

export default function StaffApp({ session, branches, branch, tab: activeTab = 'Live Orders', onTab }) {
  const tab = KEY_BY_LABEL.get(activeTab) || 'live';
  const setTab = (key) => {
    const match = TABS.find((t) => t.key === key);
    if (match) onTab?.(match.label);
  };

  const tabNode = useMemo(() => {
    const common = { session, branch };
    if (tab === 'live') return <KitchenBoard {...common} />;
    if (tab === 'tables') return <TableList {...common} />;
    if (tab === 'qr') return <TableCards session={session} branch={branch} branches={branches} />;
    if (tab === 'bills') return <UnpaidBills {...common} />;
    if (tab === 'shift') return <CashDrawer {...common} />;
    if (tab === 'products') return <CatalogEditor session={session} branch={branch} />;
    if (tab === 'stock') return <Stock {...common} />;
    return null;
  }, [tab, session, branch, branches]);

  return (
    <>
      {tabNode}
    </>
  );
}

function useFetch(load, deps) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const run = useCallback(load, deps); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const result = await run();
      if (result !== undefined) setData(result);
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }, [run]);

  useEffect(() => { refresh(); }, [refresh]);
  return { data, error, busy, refresh, setData, setError };
}

function KitchenBoard({ session, branch }) {
  const { data, error, busy, refresh } = useFetch(
    () => api(`/api/staff/orders?branch=${branch}`, { token: session.token }),
    [branch, session.token]
  );
  const [actionError, setActionError] = useState('');
  const next = { new: 'preparing', preparing: 'ready', ready: 'served' };
  const label = { new: 'Start preparing', preparing: 'Mark ready', ready: 'Mark served' };
  const stages = [['new', 'Incoming'], ['preparing', 'Preparing'], ['ready', 'Ready to serve'], ['served', 'Served']];

  const advance = async (order, to) => {
    setActionError('');
    try {
      await api(`/api/orders/${order.id}/status`, { token: session.token, method: 'PATCH', body: { status: to } });
      await refresh();
    } catch (e) { setActionError(e.message); }
  };

  return (
    <>
      <SurfaceTitle
        kicker="Staff / service board"
        title="Kitchen orders"
        blurb="Move each ticket forward as the kitchen works. Settle bills in Unpaid Bills."
      >
        <button className="btn ghost" type="button" onClick={refresh}>Refresh orders</button>
      </SurfaceTitle>
      <Message text={error || actionError} />
      {busy && !data ? <SkeletonPanel tiles={4} title={false} /> : (
        <div className="kitchen-board">
          {stages.map(([status, title]) => {
            const tickets = (data || []).filter((order) => order.status === status);
            return (
              <section className="kitchen-lane" data-stage={status} key={status}>
                <h2>{title} <span>{tickets.length}</span></h2>
                {tickets.length ? tickets.map((order) => (
                  <article className="ticket" key={order.id}>
                    <div className="ticket-head"><strong>Table {order.table}</strong><span>{order.orderNumber}</span></div>
                    <div className="ticket-time">{new Date(order.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                    <ul>
                      {order.items.map((item) => (
                        <li key={item.name}>
                          <b>{item.qty}× {item.name}</b>
                          {item.options?.length ? <small>{item.options.join(', ')}</small> : null}
                        </li>
                      ))}
                    </ul>
                    {order.note ? <p className="ticket-note">{order.note}</p> : null}
                    <div className="ticket-foot">
                      <strong>{fmt(order.subtotalSen)}</strong>
                      {next[status] ? (
                        <button className="btn sm" type="button" onClick={() => advance(order, next[status])}>
                          {label[status]}
                        </button>
                      ) : null}
                    </div>
                  </article>
                )) : <p className="lane-empty">No tickets here.</p>}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

function TableList({ session, branch }) {
  const { data, error, busy, refresh } = useFetch(
    () => api(`/api/staff/tables?branch=${branch}`, { token: session.token }),
    [branch, session.token]
  );
  const [bill, setBill] = useState(null);
  const [receiptFor, setReceiptFor] = useState(null);
  const [actionError, setActionError] = useState('');

  const generate = async (table) => {
    setActionError('');
    try {
      const made = await api('/api/staff/bills', { token: session.token, method: 'POST', body: { sessionId: table.sessionId } });
      setBill(made);
      await refresh();
    } catch (e) { setActionError(e.message); }
  };

  return (
    <>
      <div className="card">
        <h2>Table list</h2>
        <div className="sub">A table can hold several orders. Generating a bill covers the whole open session.</div>
        <Message text={error || actionError} />
        {busy && !data ? <SkeletonPanel tiles={5} title={false} /> : (
          <div className="floor-grid">
            {(data || []).map((table) => (
              <article className="floor-tile" key={table.id}>
                <h3>Table {table.label}</h3>
                <span className={`pill ${table.billRequested ? 'bill-due' : table.sessionOpen ? 'open' : 'available'}`}>
                  {table.billRequested ? 'Bill requested' : table.sessionOpen ? 'Occupied' : 'Available'}
                </span>
                <p>{table.orderCount} orders · {fmt(table.openSen)}</p>
                {table.bill ? <small>Bill: {table.bill.status} · {fmt(table.bill.totalSen)}</small> : null}
                {table.bill ? (
                  <button className="btn ghost sm" type="button" onClick={() => setReceiptFor(table.bill.id)}>Receipt</button>
                ) : null}
                {/* Open and close times come from the table session, so a table
                    shows when guests sat down and when it last became free. */}
                <div className="floor-times">
                  {table.openedAt ? <span>Opened {shortTime(table.openedAt)}</span> : null}
                  {table.closedAt ? <span>Closed {shortTime(table.closedAt)}</span> : null}
                </div>
                {table.sessionOpen && table.orderCount > 0 && !table.bill ? (
                  <button className="btn sm" type="button" onClick={() => generate(table)}>Generate bill</button>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </div>
      {bill ? (
        <Modal title={bill.billNumber || 'Bill'} onClose={() => setBill(null)}
          footer={
            <>
              <button className="btn ghost" type="button" onClick={() => setBill(null)}>Close</button>
              <button className="btn" type="button" onClick={() => { setReceiptFor(bill.id); setBill(null); }}>Receipt</button>
            </>
          }>
          <BillLines bill={bill} />
        </Modal>
      ) : null}
      {receiptFor ? <Receipt token={session.token} billId={receiptFor} onClose={() => setReceiptFor(null)} /> : null}
    </>
  );
}

function TableCards({ session, branch, branches }) {
  const [tables, setTables] = useState([]);
  const [codes, setCodes] = useState({});
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(true);

  const branchName = branches.find((b) => b.id === branch)?.name || 'This branch';

  // Print one card. A small style rule is written for the chosen card, because
  // plain CSS cannot know which card was chosen. The rule is removed after.
  const printOne = (id) => {
    const style = document.createElement('style');
    // Keep the page path down to the sheet, then show only the chosen card.
    style.textContent = `
      @media print {
        body > * { display: none !important; }
        body > .pos-app, .pos-app > .pos-main, .pos-main > #app, #app > *, .qr-layout, .qr-layout > .card, #qr-sheet { display: block !important; padding: 0 !important; border: 0 !important; box-shadow: none !important; }
        .qr-sheet > * { display: none !important; }
        .qr-sheet > .qr-card[data-card="${id}"] { display: block !important; }
      }`;
    document.head.appendChild(style);
    const done = () => {
      style.remove();
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
    // Some browsers do not fire afterprint, so the rule is also removed later.
    setTimeout(done, 60000);
  };

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const list = await api(`/api/staff/tables?branch=${branch}`, { token: session.token });
      setTables(list);
      const entries = await Promise.all(list.map(async (table) => {
        try {
          return [table.id, await api(`/api/staff/tables/${table.id}/qr`, { token: session.token })];
        } catch (e) {
          return [table.id, { error: e.message, label: table.label }];
        }
      }));
      setCodes(Object.fromEntries(entries));
      if (!label) setLabel(nextLabel(list));
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }, [branch, session.token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);

  const create = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    try {
      const made = await api('/api/staff/tables', { token: session.token, method: 'POST', body: { branch, label: label.trim() } });
      setNotice(`Table ${made.label} is ready and printed on the sheet.`);
      setLabel('');
      await load();
    } catch (e) { setError(e.message); }
  };

  return (
    <>
      <SurfaceTitle
        kicker="Staff / table cards"
        title="Table QR codes"
        blurb="Make a card for each table, print the sheet, and tape one card to each table. The code never expires."
      >
        <button className="btn ghost no-print" type="button" onClick={() => window.print()}>Print sheet</button>
      </SurfaceTitle>
      <div className="qr-layout">
        <section className="card">
          <h2>{branchName}</h2>
          <div className="sub">{tables.length} table{tables.length === 1 ? '' : 's'}. Tap print, then choose the printer or save as PDF.</div>
          <Message text={error} />
          <div id="qr-sheet" className="qr-sheet" style={{ marginTop: 14 }}>
            {busy && !tables.length ? <SkeletonPanel tiles={6} title={false} /> : tables.length ? tables.map((table) => {
              const code = codes[table.id];
              return (
                <article className="qr-card" key={table.id} data-card={table.id}>
                  <div className="qr-cafe">{code?.cafeName || branchName}</div>
                  <div className="qr-branch">{code?.branchName || branchName}</div>
                  <div className="qr-table">Table {table.label}</div>
                  <button className="btn ghost sm qr-print-one no-print" type="button" onClick={() => printOne(table.id)}>Print this card</button>
                  {code?.svg && !code.error ? (
                    <>
                      <div className="qr-code" dangerouslySetInnerHTML={{ __html: code.svg }} />
                      <div className="qr-hint">Scan to see the menu and order from your seat.</div>
                      <div className="qr-url">{code.url}</div>
                    </>
                  ) : (
                    <div className="qr-hint">{code?.error || 'Code unavailable.'}</div>
                  )}
                </article>
              );
            }) : <Empty>No tables yet. Add the first one on the right.</Empty>}
          </div>
        </section>
        <form className="card no-print" onSubmit={create}>
          <h2>Add a table</h2>
          <div className="sub">A new table gets a fresh code and appears in the guest menu at once.</div>
          <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
            <div>
              <label htmlFor="qr-label">Table name</label>
              <input id="qr-label" maxLength="24" required value={label} placeholder="T06" onChange={(event) => setLabel(event.target.value)} />
            </div>
            <button className="btn" type="submit">Create table and code</button>
          </div>
          {notice ? <Message text={notice} kind="ok" /> : null}
          <p className="sub" style={{ marginTop: 14 }}>Deleting a table is not part of this demo, so a printed card keeps working during a service.</p>
        </form>
      </div>
    </>
  );
}

function nextLabel(tables) {
  const numbers = tables
    .map((table) => Number((table.label || '').replace(/\D/g, '')))
    .filter((n) => Number.isFinite(n) && n > 0);
  const next = numbers.length ? Math.max(...numbers) + 1 : 1;
  return 'T' + String(next).padStart(2, '0');
}

function UnpaidBills({ session, branch }) {
  const { data, error, busy, refresh } = useFetch(
    () => api(`/api/staff/bills?branch=${branch}`, { token: session.token }),
    [branch, session.token]
  );
  const [paying, setPaying] = useState(null);
  const [receiptFor, setReceiptFor] = useState(null);
  const open = (data || []).filter((bill) => bill.status === 'open');
  const paid = (data || []).filter((bill) => bill.status === 'settled');

  const table = (rows, withPay) => (
    <table className="staff-bills-table">
      <thead>
        <tr>
          <th>Bill</th><th>Table</th><th className="num">Total</th><th>Status</th>
          {withPay ? <th /> : <th>Settled</th>}
          <th className="no-print">Receipt</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((bill) => (
          <tr key={bill.id}>
            <td>{bill.billNumber}</td>
            <td><b>{bill.table}</b></td>
            <td className="num">{fmt(bill.totalSen)}</td>
            <td><span className={`pill ${bill.status}`}>{bill.status}</span></td>
            {withPay
              ? <td><button className="btn sm" type="button" onClick={() => setPaying(bill)}>Take payment</button></td>
              : <td className="muted small">{new Date(bill.settledAt).toLocaleTimeString()}</td>}
            <td className="no-print"><button className="btn ghost sm" type="button" onClick={() => setReceiptFor(bill.id)}>Receipt</button></td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <>
      <div className="card">
        <h2>Unpaid bills</h2>
        <div className="sub">Only a staff confirmation records payment. Requesting a bill never marks it paid.</div>
        <Message text={error} />
        {busy && !data ? <SkeletonPanel rows={4} title={false} /> : open.length ? table(open, true) : <Empty>No unpaid bills.</Empty>}
      </div>
      <div className="card">
        <h2>Settled today</h2>
        <div className="sub">{paid.length} payment{paid.length === 1 ? '' : 's'}</div>
        {paid.length ? table(paid, false) : <Empty>Nothing settled yet.</Empty>}
      </div>
      {paying ? (
        <PaymentDialog
          bill={paying}
          session={session}
          onClose={() => setPaying(null)}
          onPaid={async () => { setPaying(null); await refresh(); }}
        />
      ) : null}
      {receiptFor ? <Receipt token={session.token} billId={receiptFor} onClose={() => setReceiptFor(null)} /> : null}
    </>
  );
}

function PaymentDialog({ bill, session, onClose, onPaid }) {
  const [method, setMethod] = useState('cash');
  const [tender, setTender] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    setError('');
    const tenderedSen = method === 'cash' ? Math.round(Number(tender || 0) * 100) : null;
    if (method === 'cash' && !tenderedSen) return setError('Enter the amount the customer handed over.');
    setBusy(true);
    try {
      await api(`/api/orders/${bill.id}/confirm-payment`, {
        token: session.token,
        method: 'POST',
        body: { billId: bill.id, method, tenderedSen, idempotencyKey: requestKeySafe() },
      });
      await onPaid();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Take payment"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" type="button" onClick={onClose}>Cancel</button>
          <button className="btn" type="button" disabled={busy} onClick={confirm}>Confirm payment</button>
        </>
      }
    >
      <p className="muted">Amount due <b>{fmt(bill.totalSen)}</b></p>
      <label htmlFor="pay-method">Method</label>
      <select id="pay-method" value={method} onChange={(event) => setMethod(event.target.value)}>
        <option value="cash">Cash</option>
        <option value="qr">QR (DuitNow)</option>
      </select>
      {method === 'cash' ? (
        <div style={{ marginTop: 10 }}>
          <label htmlFor="pay-tender">Amount tendered (RM)</label>
          <input id="pay-tender" type="number" step="0.05" min="0" placeholder="0.00" value={tender} onChange={(event) => setTender(event.target.value)} />
        </div>
      ) : null}
      <Message text={error} />
    </Modal>
  );
}

function requestKeySafe() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function CashDrawer({ session, branch }) {
  const { data, error, busy, refresh } = useFetch(
    () => api(`/api/staff/shift?branch=${branch}`, { token: session.token }),
    [branch, session.token]
  );
  const [float, setFloat] = useState('200.00');
  const [movement, setMovement] = useState({ kind: 'pay_in', amount: '', reason: '' });
  const [count, setCount] = useState('');
  const [note, setNote] = useState('');
  const [actionError, setActionError] = useState('');

  const openShift = async () => {
    setActionError('');
    try {
      await api('/api/staff/shift/open', { token: session.token, method: 'POST', body: { branch, openingFloatSen: Math.round(Number(float) * 100) } });
      await refresh();
    } catch (e) { setActionError(e.message); }
  };

  const addMovement = async () => {
    setActionError('');
    try {
      await api('/api/staff/cash-movement', {
        token: session.token,
        method: 'POST',
        body: { branch, kind: movement.kind, amountSen: Math.round(Number(movement.amount) * 100), reason: movement.reason },
      });
      setMovement({ kind: 'pay_in', amount: '', reason: '' });
      await refresh();
    } catch (e) { setActionError(e.message); }
  };

  const closeShift = async () => {
    setActionError('');
    setNote('');
    try {
      const result = await api('/api/staff/shift/close', { token: session.token, method: 'POST', body: { branch, countedCashSen: Math.round(Number(count || 0) * 100) } });
      const diff = result.varianceSen;
      setNote(diff === 0 ? 'Shift closed. Drawer balanced exactly.'
        : `Shift closed. ${diff > 0 ? 'Over' : 'Short'} by ${fmt(Math.abs(diff))}.`);
      await refresh();
    } catch (e) { setActionError(e.message); }
  };

  if (busy && !data) return (<><SkeletonStats count={3} /><SkeletonPanel rows={3} /></>);
  if (error) return <Message text={error} />;

  if (!data?.open) {
    return (
      <div className="card">
        <h2>Open a shift</h2>
        <div className="sub">Record the opening float before taking cash.</div>
        <div className="row">
          <div style={{ minWidth: 200 }}>
            <label htmlFor="float">Opening float (RM)</label>
            <input id="float" type="number" step="0.05" value={float} onChange={(event) => setFloat(event.target.value)} />
          </div>
          <button className="btn" type="button" onClick={openShift}>Open shift</button>
        </div>
        <Message text={actionError} />
      </div>
    );
  }

  return (
    <>
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <Stat label="Opening float" value={fmt(data.openingFloatSen)} />
        <Stat label="Cash receipts" value={fmt(data.cashReceiptsSen)} />
        <Stat label="Expected in drawer" value={fmt(data.expectedCashSen)} />
      </div>
      <div className="card">
        <h2>Cash movements</h2>
        <div className="sub">Pay-ins and pay-outs, for example a float top-up or a supplier payment.</div>
        <div className="row">
          <div style={{ minWidth: 140 }}>
            <label htmlFor="mv-kind">Type</label>
            <select id="mv-kind" value={movement.kind} onChange={(event) => setMovement({ ...movement, kind: event.target.value })}>
              <option value="pay_in">Pay in</option>
              <option value="pay_out">Pay out</option>
            </select>
          </div>
          <div style={{ minWidth: 140 }}>
            <label htmlFor="mv-amount">Amount (RM)</label>
            <input id="mv-amount" type="number" step="0.05" value={movement.amount} onChange={(event) => setMovement({ ...movement, amount: event.target.value })} />
          </div>
          <div style={{ flex: 1, minWidth: 180 }}>
            <label htmlFor="mv-reason">Reason</label>
            <input id="mv-reason" placeholder="e.g. change top-up" value={movement.reason} onChange={(event) => setMovement({ ...movement, reason: event.target.value })} />
          </div>
          <button className="btn" type="button" onClick={addMovement}>Record</button>
        </div>
        <Message text={actionError} />
      </div>
      <div className="card">
        <h2>Close shift</h2>
        <div className="sub">Count the cash in the drawer and compare it with the expected figure.</div>
        <div className="row">
          <div style={{ minWidth: 200 }}>
            <label htmlFor="counted">Counted cash (RM)</label>
            <input id="counted" type="number" step="0.05" placeholder="0.00" value={count} onChange={(event) => setCount(event.target.value)} />
          </div>
          <button className="btn danger" type="button" onClick={closeShift}>Close shift</button>
        </div>
        {note ? <Message text={note} kind={note.includes('balanced') ? 'ok' : 'err'} /> : null}
      </div>
    </>
  );
}

function Stock({ session, branch }) {
  const { data, error, busy, refresh } = useFetch(
    () => api(`/api/staff/stock?branch=${branch}`, { token: session.token }),
    [branch, session.token]
  );
  const [drafts, setDrafts] = useState({});
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');

  const rows = data || [];
  const low = rows.filter((row) => row.low).length;
  const out = rows.filter((row) => row.soldOut).length;
  const untracked = rows.filter((row) => !row.tracked).length;

  const move = async (row) => {
    const draft = drafts[row.id] || { kind: 'restock', amount: '10' };
    const amount = Math.abs(Number(draft.amount || 0));
    setActionError('');
    setNotice('');
    if (!Number.isInteger(amount) || amount < 1) return setActionError('Enter a whole number of 1 or more.');
    const delta = draft.kind === 'restock' ? amount : -amount;
    try {
      await api('/api/staff/stock/movement', {
        token: session.token,
        method: 'POST',
        body: { branch, productId: row.id, delta, kind: draft.kind, note: draft.kind === 'restock' ? 'delivery' : draft.kind },
      });
      setNotice(`${row.name}: ${draft.kind} of ${amount} recorded.`);
      await refresh();
    } catch (e) { setActionError(e.message); }
  };

  return (
    <>
      <SurfaceTitle
        kicker="Staff / stock"
        title="Stock"
        blurb="Record a delivery when it arrives. Sold out items leave the guest menu on their own."
      >
        <button className="btn ghost" type="button" onClick={refresh}>Refresh</button>
      </SurfaceTitle>
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <Stat label="Low stock" value={low} />
        <Stat label="Sold out" value={out} />
        <Stat label="Not counted" value={untracked} />
      </div>
      <div className="card">
        <h2>Branch stock</h2>
        <div className="sub">A count of 0 means the item is not counted and never runs out. Use restock for a delivery, adjust to correct a count, and waste for spoilage.</div>
        <Message text={error || actionError} />
        {notice ? <Message text={notice} kind="ok" /> : null}
        {busy && !data ? <SkeletonPanel rows={7} title={false} /> : (
          <table className="stock-table">
            <thead>
              <tr><th>Item</th><th>Category</th><th className="num">On hand</th><th className="num">Alert at</th><th className="num">Change</th></tr>
            </thead>
            <tbody>
              {rows.length ? rows.map((row) => {
                const draft = drafts[row.id] || { kind: 'restock', amount: '10' };
                const cls = row.soldOut ? 'out' : row.low ? 'low' : !row.tracked ? 'untracked' : '';
                const shown = row.soldOut ? 'sold out' : row.tracked ? row.stockQty : 'not counted';
                return (
                  <tr key={row.id}>
                    <td>
                      <strong>{row.name}</strong>
                      {row.isAvailable ? null : <span className="pill"> hidden</span>}
                    </td>
                    <td className="muted">{row.category}</td>
                    <td className="num"><span className={`stock-count ${cls}`}>{shown}</span></td>
                    <td className="num muted">{row.alertLevel}</td>
                    <td>
                      <div className="stock-actions">
                        <select
                          aria-label={`Movement type for ${row.name}`}
                          value={draft.kind}
                          onChange={(event) => setDrafts({ ...drafts, [row.id]: { ...draft, kind: event.target.value } })}
                        >
                          <option value="restock">Restock</option>
                          <option value="adjust">Adjust</option>
                          <option value="waste">Waste</option>
                        </select>
                        <input
                          aria-label={`Amount for ${row.name}`}
                          type="number"
                          min="1"
                          step="1"
                          value={draft.amount}
                          onChange={(event) => setDrafts({ ...drafts, [row.id]: { ...draft, amount: event.target.value } })}
                        />
                        <button className="btn sm" type="button" onClick={() => move(row)}>Record</button>
                      </div>
                    </td>
                  </tr>
                );
              }) : <tr><td colSpan="5"><Empty>No items yet. Add products in Menu Items.</Empty></td></tr>}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
