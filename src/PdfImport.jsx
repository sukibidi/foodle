// Import menu items from a PDF.
//
// The PDF reader and the OCR engine are both large, so they are loaded only when
// this dialog is actually opened. They are fetched as a real ES module script,
// not through the bundler: the OCR module resolves its own assets against
// import.meta.url, which only works when the browser loads it directly.
import { useEffect, useRef, useState } from 'react';
import { api, fmt } from './lib.js';
import { Message } from './ui.jsx';

let ocrModule = null;

function loadOcrModule() {
  if (ocrModule) return ocrModule;
  ocrModule = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = '/ocr/pdf-ocr.js';
    script.dataset.ocrModule = '1';
    script.onload = () => {
      if (window.__foodleOcr?.extractMenuFromPdf) resolve(window.__foodleOcr);
      else reject(new Error('The PDF reader loaded but did not register. Reload the page and try again.'));
    };
    script.onerror = () => reject(new Error('The PDF reader could not be loaded. Check that /ocr/pdf-ocr.js is served.'));
    document.head.appendChild(script);
  });
  return ocrModule;
}

const STAGE_LABEL = {
  read: 'Reading the pages',
  ocr: 'Reading the scanned pages',
  parse: 'Finding the dishes',
};

// A file the user picked but has not imported yet. `pick` is true when the OCR
// found a name but no price, so the field must be filled before importing.
const emptyRow = (item, index) => ({
  key: `${index}-${item.name}`,
  name: item.name,
  price: item.priceSen != null ? (item.priceSen / 100).toFixed(2) : '',
  confidence: item.confidence,
  include: item.priceSen != null,
});

export default function PdfImport({ session, branch, categories, existingNames, onClose, onImported }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [rows, setRows] = useState([]);
  const [meta, setMeta] = useState(null);
  const [categoryId, setCategoryId] = useState(categories[0]?.id || '');
  const [saving, setSaving] = useState(false);
  const inputRef = useRef(null);

  // names already in this branch, lowercased, so a duplicate is caught before
  // the user presses import instead of failing row by row afterwards
  const taken = new Set((existingNames || []).map((n) => n.trim().toLowerCase()));

  // a fresh dialog should not scroll the page behind it
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const scan = async (picked) => {
    if (!picked) return;
    setBusy(true);
    setError('');
    setNotice('');
    setRows([]);
    setMeta(null);
    setStage({ stage: 'read', pct: 0 });
    try {
      const ocr = await loadOcrModule();
      const result = await ocr.extractMenuFromPdf(picked, {
        onProgress: (p) => setStage(p),
      });
      if (!result.items.length) {
        setError('No dish names with prices were found. The file may be a photo of a page rather than a menu, or the text may be too faint.');
        setMeta(result);
      } else {
        // a name already on the menu would be rejected by the server, so mark it
        // now and leave it unticked; editing the name clears the mark
        const prepared = result.items.map((item, index) => {
          const row = emptyRow(item, index);
          const dupe = taken.has(row.name.trim().toLowerCase());
          return dupe ? { ...row, duplicate: true, include: false } : row;
        });
        const dupes = prepared.filter((r) => r.duplicate).length;
        setRows(prepared);
        setMeta(result);
        setNotice(
          `${result.items.length} item${result.items.length === 1 ? '' : 's'} found in ${result.pages} page${result.pages === 1 ? '' : 's'}` +
          `${result.usedOcr ? ' using scanned text' : ''}. ` +
          (dupes ? `${dupes} already on this menu and left unticked. ` : '') +
          'Check each line before importing.'
        );
      }
    } catch (e) {
      setError(e.message || 'The PDF could not be read.');
    }
    setStage(null);
    setBusy(false);
  };

  const setRow = (key, patch) => {
    setRows((list) => list.map((row) => {
      if (row.key !== key) return row;
      const next = { ...row, ...patch };
      // renaming clears a duplicate mark, so a fixed name can be imported
      if (patch.name !== undefined) next.duplicate = taken.has(next.name.trim().toLowerCase());
      return next;
    }));
  };

  const chosen = rows.filter((row) => row.include && row.name.trim() && Number(row.price) > 0);

  const importRows = async () => {
    setSaving(true);
    setError('');
    let added = 0;
    const failures = [];
    for (const row of chosen) {
      try {
        await api('/api/catalog/products', {
          token: session.token,
          method: 'POST',
          body: {
            branchId: branch,
            name: row.name.trim().slice(0, 100),
            categoryId,
            priceSen: Math.round(Number(row.price) * 100),
            description: '',
            imageKey: null,
            isAvailable: true,
          },
        });
        added += 1;
      } catch (e) {
        // a duplicate name is the common case and worth naming exactly
        failures.push(`${row.name}: ${e.message}`);
      }
    }
    setSaving(false);
    if (failures.length) {
      setError(`${added} imported, ${failures.length} skipped. ${failures.slice(0, 3).join(' · ')}`);
      setRows((list) => list.filter((row) => !chosen.some((c) => c.key === row.key)));
    } else {
      onImported(added);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal-box ocr-box" role="dialog" aria-modal="true" aria-labelledby="ocr-title">
        <div className="modal-head">
          <h2 id="ocr-title">Import a menu from a PDF</h2>
          <button className="btn ghost sm" type="button" onClick={onClose} disabled={busy}>Close</button>
        </div>

        <div className="modal-body ocr-body">
          <p className="sub">
            Choose a PDF menu. Text inside the PDF is read directly; pages that are a photograph
            are read by recognising the letters, which takes about a second a page. Nothing is
            uploaded anywhere: the file is read in this browser tab.
          </p>

          <div className="ocr-pick">
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,.pdf"
              onChange={(event) => {
                const picked = event.target.files?.[0] || null;
                setFile(picked);
                setRows([]);
                setNotice('');
                setError('');
                setMeta(null);
                scan(picked);
              }}
              disabled={busy}
            />
          </div>

          {busy ? (
            <div className="ocr-progress" role="status" aria-live="polite">
              <div className="ocr-bar"><span style={{ width: `${stage?.pct || 0}%` }} /></div>
              <p className="small">
                {STAGE_LABEL[stage?.stage] || 'Working'}
                {stage?.pages ? ` · page ${stage.page} of ${stage.pages}` : ''}
                {typeof stage?.pct === 'number' ? ` · ${stage.pct}%` : ''}
              </p>
            </div>
          ) : null}

          <Message text={error} />
          <Message text={notice} kind="ok" />

          {meta && meta.warnings?.length ? (
            <ul className="ocr-warnings">
              {meta.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          ) : null}

          {rows.length ? (
            <>
              <div className="ocr-toolbar">
                <label>
                  Add to category
                  <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                    {categories.map((cat) => <option key={cat.id} value={cat.id}>{cat.name}</option>)}
                  </select>
                </label>
                <div className="ocr-bulk">
                  <button className="btn ghost sm" type="button"
                    onClick={() => setRows((l) => l.map((r) => ({ ...r, include: true })))}>Select all</button>
                  <button className="btn ghost sm" type="button"
                    onClick={() => setRows((l) => l.map((r) => ({ ...r, include: false })))}>Select none</button>
                </div>
              </div>

              <div className="ocr-table-wrap">
                <table className="ocr-table">
                  <thead>
                    <tr>
                      <th scope="col"><span className="sr-only">Include</span></th>
                      <th scope="col">Dish name</th>
                      <th scope="col" className="num">Price (RM)</th>
                      <th scope="col">Status</th>
                      <th scope="col" className="num">Read with</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.key} data-skip={!row.include || undefined} data-dupe={row.duplicate || undefined}>
                        <td>
                          <input
                            type="checkbox"
                            checked={row.include}
                            aria-label={`Import ${row.name}`}
                            onChange={(e) => setRow(row.key, { include: e.target.checked })}
                          />
                        </td>
                        <td>
                          <input
                            value={row.name}
                            aria-label="Dish name"
                            maxLength={100}
                            onChange={(e) => setRow(row.key, { name: e.target.value })}
                          />
                        </td>
                        <td>
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="10000"
                            value={row.price}
                            aria-label={`Price for ${row.name}`}
                            placeholder="0.00"
                            onChange={(e) => setRow(row.key, { price: e.target.value })}
                          />
                        </td>
                        <td>
                          {row.duplicate
                            ? <span className="pill bill-due">Already listed</span>
                            : !row.price
                              ? <span className="pill cancelled">No price</span>
                              : <span className="pill available">Ready</span>}
                        </td>
                        <td className="num">
                          <span className={`ocr-conf ${row.confidence >= 0.85 ? 'high' : row.confidence >= 0.7 ? 'mid' : 'low'}`}>
                            {Math.round((row.confidence || 0) * 100)}%
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </div>

        <div className="modal-foot">
          <span className="small">
            {rows.length
              ? `${chosen.length} of ${rows.length} selected${chosen.length ? ` · ${fmt(chosen.reduce((s, r) => s + Math.round(Number(r.price) * 100), 0))} total` : ''}`
              : ''}
          </span>
          <div className="row">
            <button className="btn ghost" type="button" onClick={onClose} disabled={busy || saving}>Cancel</button>
            <button className="btn" type="button" onClick={importRows} disabled={busy || saving || !chosen.length}>
              {saving ? 'Importing…' : `Import ${chosen.length || ''} item${chosen.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
