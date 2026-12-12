// The customer receipt: a printable view of one bill, plus PDF and Excel
// downloads. The receipt comes from the server, which is the only place that
// knows the bill, so the amounts can never be edited on this side.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, fmt } from './lib.js';
import { Message, Modal } from './ui.jsx';

// "2:15 PM" style time. Dates are shown on the receipt itself.
export function shortTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function money(sen) {
  return ((Number(sen) || 0) / 100).toFixed(2);
}

function itemName(item) {
  const options = item.options?.length ? ` (${item.options.map((o) => o.option).join(', ')})` : '';
  return `${item.name}${options}`;
}

function fileName(receipt, ext) {
  const safe = String(receipt.billNumber || 'receipt').replace(/[^\w-]+/g, '_');
  return `${safe}.${ext}`;
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}

// Loads public/pdf-lib.js, a separate file made by the build. It is fetched
// only when someone presses Download PDF. The main bundle is a plain script,
// so a dynamic import() would not work here. A real script tag does.
let pdfLibPromise = null;
function loadPdfLib() {
  if (!pdfLibPromise) {
    pdfLibPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/pdf-lib.js';
      script.async = true;
      script.onload = () => (window.pdfLib ? resolve(window.pdfLib) : reject(new Error('The PDF tool did not load.')));
      script.onerror = () => reject(new Error('The PDF tool could not be loaded. Check your connection and try again.'));
      document.head.appendChild(script);
    }).catch((e) => { pdfLibPromise = null; throw e; });
  }
  return pdfLibPromise;
}

// Printing uses the browser's own print window, which also offers "Save as PDF".
function printReceipt() {
  window.print();
}

// A real PDF built in the browser. The PDF library is large, so it is loaded
// only when someone presses Download PDF. It is fetched as its own file, which
// the build step produces next to app.js.
async function pdfReceipt(receipt) {
  const { PDFDocument, StandardFonts } = await loadPdfLib();
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([297.64, 841.89]); // A4 portrait, in points
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const width = 297.64;
  const left = 36;
  const right = width - 36;
  let y = 841.89 - 36;
  const line = (text, size = 11, useBold = false) => {
    page.drawText(String(text), { x: left, y, size, font: useBold ? bold : font });
    y -= size + 5;
  };
  const rightLine = (text, size = 11, useBold = false) => {
    const f = useBold ? bold : font;
    const t = String(text);
    page.drawText(t, { x: right - f.widthOfTextAtSize(t, size), y, size, font: f });
  };

  line(receipt.cafe.name, 16, true);
  if (receipt.cafe.branch) line(receipt.cafe.branch);
  if (receipt.cafe.address) line(receipt.cafe.address);
  if (receipt.cafe.phone) line(receipt.cafe.phone);
  y -= 8;
  line(`Receipt  ${receipt.billNumber}`, 13, true);
  line(`Table ${receipt.table}`);
  line(`Printed ${new Date().toLocaleString()}`);
  if (receipt.openedAt) line(`Table opened ${shortTime(receipt.openedAt)}`);
  if (receipt.requestedAt) line(`Bill requested ${shortTime(receipt.requestedAt)}`);
  if (receipt.closedAt) line(`Table closed ${shortTime(receipt.closedAt)}`);
  y -= 10;

  // line() moves the pen down after drawing, so the amount must be drawn
  // first, on the same line as its label.
  rightLine('Amount', 11, true);
  line('Qty  Item', 11, true);
  y -= 2;
  for (const item of receipt.items) {
    rightLine(money(item.lineSen));
    line(`${item.qty}  ${itemName(item)}`);
    y -= 2;
  }
  y -= 8;
  for (const [label, value] of [['Subtotal', receipt.subtotalSen], ['Service charge', receipt.serviceChargeSen], ['SST', receipt.taxSen], ['Rounding', receipt.roundingSen]]) {
    rightLine(money(value));
    line(label);
  }
  y -= 4;
  rightLine(`RM ${money(receipt.totalSen)}`, 13, true);
  line('Total', 13, true);
  if (receipt.payment) {
    y -= 6;
    const method = receipt.payment.method === 'cash' ? 'cash' : 'QR';
    line(`Paid by ${method}${receipt.payment.paidAt ? ` at ${shortTime(receipt.payment.paidAt)}` : ''}`);
    if (receipt.payment.method === 'cash') {
      line(`Cash tendered RM ${money(receipt.payment.tenderedSen)}`);
      line(`Change RM ${money(receipt.payment.changeSen)}`);
    }
  } else {
    line('Not paid yet');
  }
  y -= 10;
  line('Thank you for your visit.');

  const bytes = await pdf.save();
  download(new Blob([bytes], { type: 'application/pdf' }), fileName(receipt, 'pdf'));
}

// Excel file: a CSV file that Excel opens directly. Amounts are written as
// plain numbers with two decimals, so Excel can add them up.
function excelReceipt(receipt) {
  const cell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const stamp = (value) => (value ? new Date(value).toLocaleString() : '');
  const rows = [
    ['Receipt', receipt.billNumber],
    ['Cafe', receipt.cafe.name],
    ['Branch', receipt.cafe.branch],
    ['Address', receipt.cafe.address],
    ['Phone', receipt.cafe.phone],
    ['Table', receipt.table],
    ['Table opened', stamp(receipt.openedAt)],
    ['Bill requested', stamp(receipt.requestedAt)],
    ['Table closed', stamp(receipt.closedAt)],
    [],
    ['Qty', 'Item', 'Unit price (RM)', 'Amount (RM)'],
  ];
  for (const item of receipt.items) {
    rows.push([item.qty, itemName(item), money(item.unitPriceSen), money(item.lineSen)]);
  }
  for (const [label, value] of [['Subtotal', receipt.subtotalSen], ['Service charge', receipt.serviceChargeSen], ['SST', receipt.taxSen], ['Rounding', receipt.roundingSen], ['Total', receipt.totalSen]]) {
    rows.push([label, '', '', money(value)]);
  }
  rows.push([]);
  if (receipt.payment) rows.push(['Payment', receipt.payment.method, '', money(receipt.payment.paidSen), stamp(receipt.payment.paidAt)]);
  else rows.push(['Payment', 'Not paid yet']);
  const csv = '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
  download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), fileName(receipt, 'csv'));
}

// The visible part. Everything inside "receipt-paper" is what gets printed.
export function Receipt({ token, billId, onClose }) {
  const [receipt, setReceipt] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setReceipt(null);
    setError('');
    api(`/api/staff/bills/${billId}/receipt`, { token })
      .then((r) => { if (alive) setReceipt(r); })
      .catch((e) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [billId, token]);

  // While the receipt is open, printing shows the receipt only.
  useEffect(() => {
    document.body.classList.add('receipt-printing');
    return () => document.body.classList.remove('receipt-printing');
  }, []);

  const run = async (work) => {
    if (!receipt || busy) return;
    setBusy(true);
    try { await work(); } catch (e) { setError(e.message || 'Could not make the file'); }
    finally { setBusy(false); }
  };

  return createPortal(
    <Modal
      title={receipt?.billNumber || 'Receipt'}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" type="button" onClick={onClose}>Close</button>
          <button className="btn ghost" type="button" disabled={!receipt || busy} onClick={() => run(printReceipt)}>Print</button>
          <button className="btn" type="button" disabled={!receipt || busy} onClick={() => run(() => pdfReceipt(receipt))}>Download PDF</button>
          <button className="btn" type="button" disabled={!receipt || busy} onClick={() => run(() => excelReceipt(receipt))}>Download Excel</button>
        </>
      }
    >
      <p className="sub receipt-note">Print opens your browser's print window. The downloads save a file to this device.</p>
      <Message text={error} />
      {receipt ? (
        <div className="receipt-paper">
          <div className="receipt-head">
            <strong>{receipt.cafe.name}</strong>
            {receipt.cafe.branch ? <span>{receipt.cafe.branch}</span> : null}
            {receipt.cafe.address ? <span>{receipt.cafe.address}</span> : null}
            {receipt.cafe.phone ? <span>{receipt.cafe.phone}</span> : null}
          </div>
          <div className="receipt-meta">
            <span>Receipt {receipt.billNumber}</span>
            <span>Table {receipt.table}</span>
          </div>
          <div className="receipt-times">
            {receipt.openedAt ? <span>Opened {shortTime(receipt.openedAt)}</span> : null}
            {receipt.requestedAt ? <span>Bill requested {shortTime(receipt.requestedAt)}</span> : null}
            {receipt.payment?.paidAt ? <span>Paid {shortTime(receipt.payment.paidAt)}</span> : null}
            {receipt.closedAt ? <span>Table closed {shortTime(receipt.closedAt)}</span> : null}
          </div>
          <table className="receipt-items">
            <thead>
              <tr><th className="qty">Qty</th><th>Item</th><th className="num">Amount</th></tr>
            </thead>
            <tbody>
              {receipt.items.map((item, index) => (
                <tr key={`${item.name}-${index}`}>
                  <td className="qty">{item.qty}</td>
                  <td>{itemName(item)}</td>
                  <td className="num">{fmt(item.lineSen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="totals">
            <div className="l"><span>Subtotal</span><span>{fmt(receipt.subtotalSen)}</span></div>
            <div className="l"><span>Service charge</span><span>{fmt(receipt.serviceChargeSen)}</span></div>
            <div className="l"><span>SST</span><span>{fmt(receipt.taxSen)}</span></div>
            <div className="l"><span>Rounding</span><span>{fmt(receipt.roundingSen)}</span></div>
            <div className="l grand"><span>Total</span><span>{fmt(receipt.totalSen)}</span></div>
          </div>
          <div className="receipt-pay">
            {receipt.payment ? (
              <>
                <span>Paid by {receipt.payment.method === 'cash' ? 'cash' : 'QR'}</span>
                {receipt.payment.method === 'cash' ? <span>Tendered {fmt(receipt.payment.tenderedSen)} · Change {fmt(receipt.payment.changeSen)}</span> : null}
              </>
            ) : <span>Not paid yet</span>}
          </div>
          <p className="receipt-thanks">Thank you for your visit.</p>
        </div>
      ) : null}
    </Modal>,
    // Rendered at the top level of the page, so the print styles can keep the
    // receipt while hiding the rest of the app.
    document.body
  );
}
