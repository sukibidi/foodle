// Menu editor, shared by the staff Menu Items tab and the admin Products tab.
// Items can be filtered by text, category and status, and shown either as a
// table (list view) or as photo cards (picture view).
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { api, fmt } from './lib.js';
import { Empty, Message } from './ui.jsx';
import { SkeletonPanel } from './Skeleton.jsx';
import PdfImport from './PdfImport.jsx';

const BLANK = { name: '', categoryId: '', price: '', imageKey: '', description: '', isAvailable: true };

// the photo library keys are plain names, so a thumbnail is a URL
const photoUrl = (key) => (key ? `/menu-photos/${key}.jpg` : null);

const STATUS_FILTERS = [
  { key: 'all', label: 'All items' },
  { key: 'available', label: 'Available' },
  { key: 'soldout', label: 'Sold out' },
  { key: 'archived', label: 'Archived' },
];

const SORTS = [
  { key: 'name', label: 'Name A to Z' },
  { key: 'name-desc', label: 'Name Z to A' },
  { key: 'price-asc', label: 'Price low to high' },
  { key: 'price-desc', label: 'Price high to low' },
  { key: 'category', label: 'Category' },
];

// price bands, in sen, so a manager can ask "what is under five ringgit"
const PRICE_BANDS = [
  { key: 'any', label: 'Any price', phrase: null },
  { key: 'under5', label: 'Under RM5', test: (sen) => sen < 500, phrase: 'under RM5' },
  { key: '5to10', label: 'RM5 to RM10', test: (sen) => sen >= 500 && sen < 1000, phrase: 'from RM5 to RM10' },
  { key: '10to15', label: 'RM10 to RM15', test: (sen) => sen >= 1000 && sen < 1500, phrase: 'from RM10 to RM15' },
  { key: 'over15', label: 'RM15 and up', test: (sen) => sen >= 1500, phrase: 'at RM15 and above' },
];

const PHOTO_FILTERS = [
  { key: 'any', label: 'Photos or not' },
  { key: 'has', label: 'Has a photo' },
  { key: 'none', label: 'No photo' },
];

const VIEWS = [
  { key: 'list', label: 'List' },
  { key: 'grid', label: 'Pictures' },
];

const STATE_LABEL = { available: 'Available', soldout: 'Sold out', archived: 'Archived' };

// Two letters from the item name, used when the library has no photo of it.
function initials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

// A category maps to one of four tints, keyed by a few words that appear in the
// seeded category names. Anything unmatched gets the neutral tint.
function catTint(categoryName) {
  const name = (categoryName || '').toLowerCase();
  if (name.includes('beverage') || name.includes('coffee') || name.includes('tea') || name.includes('drink')) return 'drink';
  if (name.includes('dessert') || name.includes('kuih') || name.includes('cake')) return 'sweet';
  if (name.includes('roti') || name.includes('bread')) return 'bread';
  return 'food';
}

function statusOf(product) {
  if (product.archived_at) return 'archived';
  if (product.is_available === false) return 'soldout';
  return 'available';
}

function CatalogDialog({ title, onCancel, pending, children }) {
  const ref = useRef(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} className="catalog-dialog" aria-labelledby={titleId} onCancel={event => {
      event.preventDefault();
      if (!pending) onCancel();
    }}>
      <h3 id={titleId}>{title}</h3>
      {children}
    </dialog>
  );
}

export default function CatalogEditor(props) {
  return <BranchCatalog key={props.branch} {...props} />;
}

function BranchCatalog({ session, branch }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(true);
  const [form, setForm] = useState(null);
  const [editing, setEditing] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [pending, setPending] = useState(false);
  const feedbackRef = useRef(null);

  // filter and view state
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState('name');
  const [band, setBand] = useState('any');
  const [photo, setPhoto] = useState('any');
  const [view, setView] = useState('list');
  const [showArchived, setShowArchived] = useState(false);
  const [importing, setImporting] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      setData(await api(`/api/catalog?branch=${encodeURIComponent(branch)}`, { token: session.token }));
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  }, [branch, session.token]);

  useEffect(() => { load(); }, [load]);

  const startNew = () => {
    setError('');
    setEditing(null);
    setNotice('');
    setForm({ ...BLANK, categoryId: data?.categories?.[0]?.id || '' });
  };

  const startEdit = (product) => {
    setError('');
    setEditing(product);
    setNotice('');
    setForm({
      name: product.name,
      categoryId: product.category_id,
      price: (product.price_sen / 100).toFixed(2),
      imageKey: product.image_key || '',
      description: product.description || '',
      isAvailable: product.is_available !== false,
    });
  };

  const save = async (event) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError('');
    const body = {
      branchId: branch,
      name: form.name,
      categoryId: form.categoryId,
      priceSen: Math.round(Number(form.price) * 100),
      description: form.description,
      imageKey: form.imageKey || null,
      isAvailable: form.isAvailable,
    };
    try {
      await api('/api/catalog/products' + (editing ? '/' + editing.id : ''), {
        token: session.token,
        method: editing ? 'PATCH' : 'POST',
        body,
      });
      setForm(null);
      setEditing(null);
      setNotice(editing ? 'Item updated.' : 'Item added.');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setPending(false);
    }
  };

  const toggleArchive = async (product) => {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await api('/api/catalog/products/' + product.id, product.archived_at
        ? { token: session.token, method: 'PATCH', body: { archived: false } }
        : { token: session.token, method: 'DELETE' });
      setNotice(product.archived_at ? 'Item restored.' : 'Item archived.');
      setArchiveTarget(null);
      await load();
      feedbackRef.current?.focus();
    } catch (e) { setError(e.message); } finally { setPending(false); }
  };

  const categoryNames = useMemo(
    () => new Map((data?.categories || []).map((c) => [c.id, c.name])),
    [data]
  );

  const products = data?.products || [];

  // the chip counts make the filter states visible before clicking them
  const counts = useMemo(() => {
    const base = { all: products.length, available: 0, soldout: 0, archived: 0 };
    for (const p of products) base[statusOf(p)] += 1;
    return base;
  }, [products]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const bandTest = PRICE_BANDS.find((b) => b.key === band)?.test;
    const list = products.filter((product) => {
      const state = statusOf(product);
      // archived items stay hidden from All unless the toggle is on, so the
      // default list is the live menu
      if (status === 'all' && state === 'archived' && !showArchived) return false;
      if (status !== 'all' && state !== status) return false;
      if (category && product.category_id !== category) return false;
      if (bandTest && !bandTest(product.price_sen)) return false;
      if (photo === 'has' && !product.image_key) return false;
      if (photo === 'none' && product.image_key) return false;
      if (!needle) return true;
      const haystack = [
        product.name,
        product.description || '',
        categoryNames.get(product.category_id) || '',
      ].join(' ').toLowerCase();
      return haystack.includes(needle);
    });

    return list.sort((a, b) => {
      if (sort === 'price-asc') return a.price_sen - b.price_sen;
      if (sort === 'price-desc') return b.price_sen - a.price_sen;
      if (sort === 'name-desc') return b.name.localeCompare(a.name);
      if (sort === 'category') {
        const ca = categoryNames.get(a.category_id) || '';
        const cb = categoryNames.get(b.category_id) || '';
        return ca.localeCompare(cb) || a.name.localeCompare(b.name);
      }
      return a.name.localeCompare(b.name);
    });
  }, [products, query, category, status, sort, band, photo, showArchived, categoryNames]);

  // category counts for the active filters, so a dropdown shows where the items are
  const categoryCounts = useMemo(() => {
    const map = new Map();
    for (const p of products) {
      if (p.archived_at && !showArchived && status === 'all') continue;
      map.set(p.category_id, (map.get(p.category_id) || 0) + 1);
    }
    return map;
  }, [products, showArchived, status]);

  // how many items each price band would show, given the other filters
  const bandCounts = useMemo(() => {
    const out = {};
    for (const b of PRICE_BANDS) {
      if (!b.test) { out[b.key] = products.length; continue; }
      out[b.key] = products.filter((p) => {
        const state = statusOf(p);
        if (status === 'all' && state === 'archived' && !showArchived) return false;
        if (status !== 'all' && state !== status) return false;
        if (category && p.category_id !== category) return false;
        return b.test(p.price_sen);
      }).length;
    }
    return out;
  }, [products, status, category, showArchived]);

  const filtersOn = Boolean(query || category || status !== 'all' || showArchived || band !== 'any' || photo !== 'any');

  const clearFilters = () => {
    setQuery('');
    setCategory('');
    setStatus('all');
    setShowArchived(false);
    setBand('any');
    setPhoto('any');
  };

  const rowActions = (product) => (
    <>
      <button className="btn ghost sm" type="button" onClick={() => startEdit(product)}>Edit</button>{' '}
      <button className="btn ghost sm" type="button" onClick={() => { setError(''); setNotice(''); setArchiveTarget(product); }}>
        {product.archived_at ? 'Restore' : 'Archive'}
      </button>
    </>
  );

  return (
    <>
      <div className="card catalog-editor">
        <div className="surface-title">
          <div>
            <h2>Menu items</h2>
            <p>Add, edit, or archive items for this branch.</p>
          </div>
          <div className="row">
            <button className="btn ghost" type="button" onClick={() => setImporting(true)}>
              Import from PDF
            </button>
            <button className="btn" type="button" onClick={startNew}>Add menu item</button>
          </div>
        </div>
        <div ref={feedbackRef} tabIndex={-1} role="status"><Message text={notice} kind="ok" /></div>
        {!form && !archiveTarget && <Message text={error} />}

        {archiveTarget && (
          <CatalogDialog title={`${archiveTarget.archived_at ? 'Restore' : 'Archive'} ${archiveTarget.name}?`} pending={pending} onCancel={() => setArchiveTarget(null)}>
            <p>{archiveTarget.archived_at ? 'Return this item to the active catalog.' : 'This item will be removed from the customer menu. You can restore it from Archived.'}</p>
            <Message text={error} />
            <div className="row">
              <button className="btn ghost" type="button" autoFocus disabled={pending} onClick={() => setArchiveTarget(null)}>Cancel</button>
              <button className="btn" type="button" disabled={pending} onClick={() => toggleArchive(archiveTarget)}>{pending ? 'Saving…' : archiveTarget.archived_at ? 'Restore' : 'Archive'}</button>
            </div>
          </CatalogDialog>
        )}

        {form ? (
          <CatalogDialog title={editing ? 'Edit menu item' : 'New menu item'} pending={pending} onCancel={() => setForm(null)}>
          <form className="catalog-form" onSubmit={save}>
            <Message text={error} />
            <div className="grid g2">
              <label>
                Name
                <input required maxLength="100" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <label>
                Category
                <select required value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                  {(data?.categories || []).map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                </select>
              </label>
              <label>
                Price (RM)
                <input required type="number" step="0.01" min="0" max="10000" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
              </label>
              <label>
                Reference photo
                <select value={form.imageKey} onChange={(e) => setForm({ ...form, imageKey: e.target.value })}>
                  <option value="">No photo</option>
                  {Object.entries(data?.photos || {}).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                </select>
              </label>
            </div>
            <label>
              Description
              <textarea maxLength="500" rows="2" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </label>
            <label className="opt">
              <input type="checkbox" checked={form.isAvailable} onChange={(e) => setForm({ ...form, isAvailable: e.target.checked })} />
              Available to order
            </label>
            <div className="row">
              <button className="btn" type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save item'}</button>
              <button className="btn ghost" type="button" disabled={pending} onClick={() => setForm(null)}>Cancel</button>
            </div>
          </form>
          </CatalogDialog>
        ) : null}

        {/* --------------------------------------------------- filter bar ---- */}
        {data ? (
          <div className="filter-bar" role="search" aria-label="Filter menu items">
            <div className="filter-row">
              <label className="filter-search">
                <span className="sr-only">Search items</span>
                <input
                  type="search"
                  value={query}
                  placeholder="Search by name or description"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              <label className="filter-field">
                <span className="sr-only">Category</span>
                <select value={category} onChange={(event) => setCategory(event.target.value)}>
                  <option value="">All categories</option>
                  {(data.categories || []).map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name} ({categoryCounts.get(cat.id) || 0})
                    </option>
                  ))}
                </select>
              </label>
              <label className="filter-field">
                <span className="sr-only">Price</span>
                <select value={band} onChange={(event) => setBand(event.target.value)}>
                  {PRICE_BANDS.map((b) => (
                    <option key={b.key} value={b.key}>{b.label} ({bandCounts[b.key]})</option>
                  ))}
                </select>
              </label>
              <label className="filter-field">
                <span className="sr-only">Photo</span>
                <select value={photo} onChange={(event) => setPhoto(event.target.value)}>
                  {PHOTO_FILTERS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                </select>
              </label>
              <label className="filter-field">
                <span className="sr-only">Sort</span>
                <select value={sort} onChange={(event) => setSort(event.target.value)}>
                  {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </label>
              <div className="view-toggle" role="group" aria-label="View style">
                {VIEWS.map((v) => (
                  <button
                    key={v.key}
                    type="button"
                    aria-pressed={view === v.key}
                    onClick={() => setView(v.key)}
                  >
                    {v.key === 'list' ? '☰ ' : '▦ '}{v.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="filter-row filter-chips">
              {STATUS_FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  aria-pressed={status === f.key}
                  onClick={() => setStatus(f.key)}
                >
                  {f.label} <span className="chip-count">{counts[f.key]}</span>
                </button>
              ))}
              <label className="opt filter-archived">
                <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
                Show archived in All
              </label>
              {filtersOn ? (
                <button className="btn ghost sm filter-clear" type="button" onClick={clearFilters}>Clear filters</button>
              ) : null}
            </div>
            <p className="filter-summary" role="status">
              Showing {visible.length} of {products.length} items
              {query ? ` matching "${query}"` : ''}
              {category ? ` in ${categoryNames.get(category)}` : ''}
              {band !== 'any' ? ` ${PRICE_BANDS.find((b) => b.key === band).phrase}` : ''}
              {photo === 'has' ? ' with a photo' : ''}
              {photo === 'none' ? ' without a photo' : ''}
              {status !== 'all' ? ` marked ${STATUS_FILTERS.find((f) => f.key === status).label.toLowerCase()}` : ''}.
              {filtersOn ? (
                <button className="btn ghost sm filter-clear inline" type="button" onClick={clearFilters}>
                  Clear filters
                </button>
              ) : null}
            </p>
          </div>
        ) : null}

        {/* ------------------------------------------------------ contents ---- */}
        {busy && !data ? (
          <SkeletonPanel rows={6} title={false} />
        ) : visible.length === 0 ? (
          <Empty>
            {filtersOn
              ? 'No items match this filter. Clear the filter to see every item.'
              : 'No menu items yet. Add the first item to start the menu.'}
          </Empty>
        ) : view === 'grid' ? (
          <ul className="item-grid" aria-label="Menu items, picture view">
            {visible.map((product) => {
              const state = statusOf(product);
              const thumb = photoUrl(product.image_key);
              return (
                <li className="item-tile" key={product.id} data-state={state}>
                  <div className="item-photo">
                    {thumb ? (
                      <img src={thumb} alt="" loading="lazy" width="320" height="200" />
                    ) : (
                      // No stock photo exists for every dish, so the tile shows the
                      // item's initials on a tinted panel instead of borrowing
                      // another dish's picture. The tint follows the category, so
                      // the grid reads as one designed set.
                      <span className="item-photo-empty" aria-hidden="true" data-cat={catTint(categoryNames.get(product.category_id))}>
                        <b>{initials(product.name)}</b>
                        <em>{categoryNames.get(product.category_id)}</em>
                      </span>
                    )}
                    <span className={`pill ${state}`}>{STATE_LABEL[state]}</span>
                  </div>
                  <div className="item-body">
                    <div className="item-top">
                      <strong>{product.name}</strong>
                      <span className="num">{fmt(product.price_sen)}</span>
                    </div>
                    <p className="item-cat">{categoryNames.get(product.category_id)}</p>
                    {product.description ? <p className="item-desc">{product.description}</p> : null}
                    <div className="item-actions">{rowActions(product)}</div>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="table-wrap catalog-list">
            <table>
              <thead>
                <tr><th>Item</th><th>Category</th><th className="num">Price</th><th>Status</th><th>Actions</th></tr>
              </thead>
              <tbody>
                {visible.map((product) => {
                  const state = statusOf(product);
                  const thumb = photoUrl(product.image_key);
                  return (
                    <tr key={product.id}>
                      <td>
                        <span className="row-thumb">
                          {thumb
                            ? <img src={thumb} alt="" loading="lazy" width="34" height="34" />
                            : <span className="row-thumb-empty" aria-hidden="true" />}
                          <b>{product.name}</b>
                        </span>
                      </td>
                      <td>{categoryNames.get(product.category_id)}</td>
                      <td className="num">{fmt(product.price_sen)}</td>
                      <td><span className={`pill ${state}`}>{STATE_LABEL[state]}</span></td>
                      <td><div className="item-actions">{rowActions(product)}</div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {importing ? (
        <PdfImport
          session={session}
          branch={branch}
          categories={data?.categories || []}
          existingNames={(data?.products || []).filter((p) => !p.archived_at).map((p) => p.name)}
          onClose={() => setImporting(false)}
          onImported={async (count) => {
            setImporting(false);
            setNotice(`${count} item${count === 1 ? '' : 's'} imported from the PDF.`);
            await load();
          }}
        />
      ) : null}
    </>
  );
}
