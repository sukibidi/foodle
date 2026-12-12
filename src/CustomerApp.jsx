// Customer page: table code entry, menu, cart, order tracker.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, billTotals, clampQty, fmt, lineTotal, requestKey } from './lib.js';
import { Empty, Kicker, Modal, Message } from './ui.jsx';
import { SkeletonPanel, SkeletonTiles } from './Skeleton.jsx';

export default function CustomerApp({ token, onTableChange }) {
  const [code, setCode] = useState(token);
  const [menu, setMenu] = useState(null);
  const [cart, setCart] = useState([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [customize, setCustomize] = useState(null);
  const [tracker, setTracker] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const cartRail = useRef(null);
  const [cartInView, setCartInView] = useState(true);

  useEffect(() => {
    if (!menu || !cartRail.current) return;
    const observer = new IntersectionObserver(([entry]) => setCartInView(entry.isIntersecting));
    observer.observe(cartRail.current);
    return () => observer.disconnect();
  }, [menu]);

  const leaveTable = () => {
    if (cart.length && !window.confirm('Leave this table and discard your cart?')) return;
    onTableChange('');
    // Drop the QR query and start a fresh guest view; never log out an operator.
    location.replace('/order');
  };

  const open = async (value) => {
    const wanted = (value || '').trim();
    if (!wanted) return setError('Enter the code from your table card first.');
    if (wanted !== token) {
      setCart([]);
      setCategory('');
      setSearch('');
    }
    setBusy(true);
    setLoadingMenu(true);
    setError('');
    try {
      const next = await api('/api/menu?table=' + encodeURIComponent(wanted), { guest: true });
      setMenu(next);
      setCode(wanted);
      onTableChange(wanted);
    } catch (e) {
      setError(e.message);
      setMenu(null);
    }
    setLoadingMenu(false);
    setBusy(false);
  };

  // a QR code or a saved table opens the menu without any typing
  useEffect(() => {
    const fromLink = new URLSearchParams(location.search).get('table');
    const start = fromLink || token;
    if (start && start !== menu?.table?.token) open(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const byCategory = useMemo(() => {
    const map = new Map();
    for (const product of menu?.products || []) {
      if (!map.has(product.categoryId)) map.set(product.categoryId, []);
      map.get(product.categoryId).push(product);
    }
    return map;
  }, [menu]);

  const visible = (product) => {
    if (category && product.categoryId !== category) return false;
    if (search && !(`${product.name} ${product.description || ''}`).toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  };

  const subtotal = cart.reduce((sum, line) => {
    const product = menu?.products.find((p) => p.id === line.productId);
    return product ? sum + lineTotal(line, product) : sum;
  }, 0);
  const totals = menu ? billTotals(subtotal, menu.charges) : null;

  const addToCart = (product, optionIds) => {
    setCart((current) => {
      const same = current.find((line) =>
        line.productId === product.id &&
        line.optionIds.length === optionIds.length &&
        line.optionIds.every((id) => optionIds.includes(id)));
      if (same) return current.map((line) => line === same ? { ...line, qty: clampQty(line.qty + 1) } : line);
      return [...current, { productId: product.id, qty: 1, optionIds }];
    });
  };

  const submit = async () => {
    if (!menu) return;
    setBusy(true);
    setError('');
    try {
      const created = await api('/api/orders', {
        guest: true,
        method: 'POST',
        body: {
          tableToken: menu.table.token || token,
          requestId: requestKey(),
          kitchenNote: note || null,
          items: cart.map((line) => ({ productId: line.productId, quantity: line.qty, optionIds: line.optionIds })),
        },
      });
      setTracker({ order: created, total: totals.total });
      setCart([]);
      setNote('');
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };

  // once a table is open the marketing hero has done its job, so it shrinks to
  // a single strip and the menu moves up
  const hero = menu ? (
    <div className="card hero-strip">
      <div className="hero-strip-who">
        <Kicker>Ordering as a guest at</Kicker>
        <strong>{menu.tenant.name} · {menu.branch.name}</strong>
      </div>
      <span className="table-badge">Dine-in · Table {menu.table.label}</span>
      <button className="btn ghost sm guest-leave" type="button" disabled={busy} onClick={leaveTable}>
        Leave table
      </button>
    </div>
  ) : (
    <div className="card branch-panel customer-welcome">
      <Kicker>Foodle / dine-in service</Kicker>
      <h1 className="section-title">Good food. Your table.</h1>
      <div className="sub">Browse the branch menu, make your order your own, and follow it from the kitchen to your table.</div>
      <p className="sub" style={{ marginTop: 10 }}>
        <a href="/">New here? Read about Foodle</a> · <a href="/manual">How it works</a>
      </p>
      <form
        className="row"
        onSubmit={(event) => { event.preventDefault(); open(code); }}
      >
        <div style={{ flex: 1, minWidth: 200 }}>
          <label htmlFor="table-code">Table code</label>
          <input
            id="table-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="paste the code from your table card"
          />
        </div>
        <button className="btn" type="submit" disabled={busy}>Open table</button>
        <button
          className="btn"
          type="button"
          id="demo-table"
          onClick={async () => {
            try {
              const demo = await api('/api/demo/table', { guest: true });
              setCode(demo.tableToken);
              await open(demo.tableToken);
            } catch (e) { setError(e.message); }
          }}
        >
          Open sample table →
        </button>
      </form>
      <Message text={error} />
    </div>
  );

  return (
    <>
      {hero}

      {loadingMenu && !menu ? <SkeletonPanel tiles={6} title={false} /> : null}

      {menu ? (
        <div className="phone">
          <div className="body">
            <section aria-label="Menu catalog">
              <label htmlFor="menu-search">Search the menu</label>
              <input
                id="menu-search"
                type="search"
                placeholder="Search coffee, meals, and more"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <nav className="menu-cats" aria-label="Filter menu categories">
                <button type="button" aria-pressed={category === ''} onClick={() => setCategory('')}>All</button>
                {menu.categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={category === cat.id}
                    onClick={() => setCategory(cat.id)}
                  >
                    {cat.name}
                  </button>
                ))}
              </nav>
              <a className="photo-credits" href="/menu-photos/credits.html" target="_blank" rel="noopener">
                Photo credits · serving suggestions
              </a>

              {menu.categories.map((cat) => {
                const items = (byCategory.get(cat.id) || []).filter(visible);
                if (!items.length) return null;
                return (
                  <section className="menu-section" key={cat.id} id={`category-${cat.id}`} style={{ marginBottom: 12 }}>
                    <div className="menu-cat-title">{cat.name}</div>
                    <div className="menu-products">
                      {items.map((product) => (
                        <div className="prod" key={product.id}>
                          {product.imageKey && /^[a-z-]+$/.test(product.imageKey) ? (
                            <img className="food-photo" loading="lazy" src={`/menu-photos/${product.imageKey}.jpg`} alt={`${product.name} reference photo`} />
                          ) : null}
                          <div>
                            <div className="n">{product.name}</div>
                            <div className="d">{product.description || ''}</div>
                            {product.modifierGroups.length ? (
                              <div className="d choice-note">
                                {product.modifierGroups.length} choice group{product.modifierGroups.length > 1 ? 's' : ''}
                              </div>
                            ) : null}
                          </div>
                          <div className="prod-buy">
                            <div className="p">{fmt(product.priceSen)}</div>
                            <button
                              className="btn sm"
                              type="button"
                              disabled={!product.available}
                              onClick={() => {
                                if (product.modifierGroups.length) setCustomize(product);
                                else addToCart(product, []);
                              }}
                            >
                              {product.available ? 'Add' : 'Sold out'}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                );
              })}
              {!menu.products.some(visible) ? <Empty>No items match your search.</Empty> : null}
            </section>

            <aside id="cart-rail" className="cart-rail" aria-label="Your cart" ref={cartRail} tabIndex={-1}>
              {cart.length ? (
                <div className="totals">
                  <div className="cart-title">Your cart</div>
                  {cart.map((line, index) => {
                    const product = menu.products.find((p) => p.id === line.productId);
                    if (!product) return null;
                    const chosen = [];
                    for (const group of product.modifierGroups) {
                      for (const option of group.options) if (line.optionIds.includes(option.id)) chosen.push(option.name);
                    }
                    return (
                      <div className="cart-line" key={`${line.productId}-${index}`}>
                        <div>
                          <div>{line.qty} × {product.name}</div>
                          {chosen.length ? <div className="d">{chosen.join(', ')}</div> : null}
                          <div style={{ marginTop: 4 }}>
                            <button className="btn ghost sm" type="button" onClick={() => setCart((c) => c.map((l, i) => i === index ? { ...l, qty: clampQty(l.qty - 1) } : l))}>−</button>
                            <button className="btn ghost sm" type="button" onClick={() => setCart((c) => c.map((l, i) => i === index ? { ...l, qty: clampQty(l.qty + 1) } : l))}>+</button>
                            <button className="btn ghost sm" type="button" onClick={() => setCart((c) => c.filter((_, i) => i !== index))}>Remove</button>
                          </div>
                        </div>
                        <div className="num">{fmt(lineTotal(line, product))}</div>
                      </div>
                    );
                  })}
                  <div className="l"><span>Subtotal</span><span>{fmt(totals.subtotalSen)}</span></div>
                  <div className="l"><span>Service charge ({(menu.charges.serviceBp / 100).toFixed(1)}%)</span><span>{fmt(totals.service)}</span></div>
                  <div className="l"><span>SST ({(menu.charges.taxBp / 100).toFixed(1)}%)</span><span>{fmt(totals.tax)}</span></div>
                  <div className="l">
                    <span>Rounding</span>
                    <span>{(totals.total - totals.raw > 0 ? '+' : totals.total - totals.raw < 0 ? '−' : '') + fmt(Math.abs(totals.total - totals.raw))}</span>
                  </div>
                  <div className="l grand"><span>Total</span><span>{fmt(totals.total)}</span></div>
                  <div style={{ marginTop: 10 }}>
                    <label htmlFor="kitchen-note">Kitchen note (max 120 characters)</label>
                    <textarea id="kitchen-note" rows="2" maxLength="120" placeholder="optional" value={note} onChange={(event) => setNote(event.target.value)} />
                  </div>
                  <button className="btn" type="button" style={{ width: '100%', marginTop: 10 }} disabled={busy} onClick={submit}>
                    {busy ? 'Placing order…' : 'Place order'}
                  </button>
                </div>
              ) : <Empty>Your cart is empty. Choose an item from the menu.</Empty>}
            </aside>
          </div>
        </div>
      ) : (
        <div className="phone"><div className="body"><Empty>No table open yet.</Empty></div></div>
      )}

      {menu && cart.length && !cartInView && !customize && !tracker ? (
        <button
          type="button"
          className="bag-shortcut"
          aria-controls="cart-rail"
          onClick={() => {
            cartRail.current?.focus({ preventScroll: true });
            cartRail.current?.scrollIntoView({ block: 'start' });
          }}
        >
          View cart ({cart.reduce((count, line) => count + line.qty, 0)}) · {fmt(totals.total)}
        </button>
      ) : null}

      {customize ? (
        <Customizer
          product={customize}
          onClose={() => setCustomize(null)}
          onAdd={(optionIds) => { addToCart(customize, optionIds); setCustomize(null); }}
        />
      ) : null}

      {tracker ? (
        <Tracker
          order={tracker.order}
          total={tracker.total}
          tableId={menu?.table.id}
          onClose={() => setTracker(null)}
        />
      ) : null}
    </>
  );
}

function Customizer({ product, onClose, onAdd }) {
  const preset = product.modifierGroups
    .map((group) => (group.min > 0 && group.options[0] ? group.options[0].id : null))
    .filter(Boolean);
  const [picked, setPicked] = useState(() => new Set(preset));
  const [error, setError] = useState('');

  const toggle = (group, option) => {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(option.id)) {
        if (group.min === 0 || current.size > group.min) next.delete(option.id);
        return next;
      }
      if (group.max === 1) {
        for (const other of group.options) next.delete(other.id);
      }
      const inside = group.options.filter((o) => next.has(o.id)).length;
      if (inside >= group.max) return next;
      next.add(option.id);
      return next;
    });
  };

  const confirm = () => {
    for (const group of product.modifierGroups) {
      const count = group.options.filter((o) => picked.has(o.id)).length;
      if (count < group.min || count > group.max) {
        return setError(`${group.name} needs ${group.min === group.max ? group.min : `${group.min}–${group.max}`} choice(s).`);
      }
    }
    onAdd([...picked]);
  };

  return (
    <Modal
      title={product.name}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" type="button" onClick={onClose}>Cancel</button>
          <button className="btn" type="button" onClick={confirm}>Add to cart</button>
        </>
      }
    >
      <p className="modal-sub">{fmt(product.priceSen)} base price</p>
      {product.modifierGroups.map((group) => (
        <div className="mod" key={group.id}>
          <div className="g">{group.name} · {group.min === group.max ? `choose ${group.min}` : `choose ${group.min}–${group.max}`}</div>
          {group.options.map((option) => (
            <label className="opt" key={option.id}>
              <input
                type={group.max === 1 ? 'radio' : 'checkbox'}
                name={`g-${group.id}`}
                checked={picked.has(option.id)}
                disabled={!option.available}
                onChange={() => toggle(group, option)}
              />
              <span>
                {option.name}
                {option.priceDelta ? <span className="muted"> (+{fmt(option.priceDelta)})</span> : null}
              </span>
            </label>
          ))}
        </div>
      ))}
      <Message text={error} />
    </Modal>
  );
}

const STAGES = [
  ['new', 'Sent to kitchen'],
  ['preparing', 'Being prepared'],
  ['ready', 'Ready'],
  ['served', 'Served'],
];

function Tracker({ order, total, tableId, onClose }) {
  const [current, setCurrent] = useState(order);
  const [billNote, setBillNote] = useState('');
  const closed = useRef(false);

  useEffect(() => {
    let timer;
    const tick = async () => {
      try {
        const fresh = await api('/api/orders/' + order.id, { guest: true });
        if (!closed.current && fresh) setCurrent((old) => ({ ...old, ...fresh }));
        if (fresh?.status === 'served') clearInterval(timer);
      } catch { /* keep the last known state */ }
    };
    tick();
    timer = setInterval(tick, 2500);
    return () => { closed.current = true; clearInterval(timer); };
  }, [order.id]);

  const index = STAGES.findIndex(([key]) => key === current.status);
  const label = STAGES.find(([key]) => key === current.status)?.[1] || current.status;

  return (
    <Modal title={`Order ${current.orderNumber}`} onClose={onClose}
      footer={
        <>
          <button
            className="btn ghost"
            type="button"
            onClick={async () => {
              try {
                await api(`/api/tables/${tableId}/bill-request`, { guest: true, method: 'POST' });
                setBillNote('Bill requested. A staff member will come to your table.');
              } catch (e) { setBillNote(e.message); }
            }}
          >
            Request bill
          </button>
          <button className="btn" type="button" onClick={onClose}>Done</button>
        </>
      }
    >
      <div className="tracker-status">
        <div className="tracker-stage">{label}</div>
        <div className="muted">Total {fmt(total)}</div>
      </div>
      <div className="steps">
        {STAGES.map(([key], i) => (
          <div key={key} className={`step ${i < index ? 'done' : i === index ? 'now' : ''}`} />
        ))}
      </div>
      <p className="muted center">
        {current.status === 'served' ? 'Enjoy your meal.' : 'This page updates automatically when staff move the order.'}
      </p>
      <div className="tracker-items">
        {(current.items || []).length
          ? current.items.map((item) => (
            <div className="tracker-line" key={item.name}>
              <span>{item.qty} × {item.name}</span>
              <span className="num">{fmt(item.unitPriceSen * item.qty)}</span>
            </div>
          ))
          : <span className="muted">Loading items…</span>}
      </div>
      <Message text={billNote} kind={billNote.startsWith('Bill requested') ? 'ok' : 'err'} />
    </Modal>
  );
}
