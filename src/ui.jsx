// Small shared UI pieces. Everything is a plain component so pages stay short.
import { useEffect, useRef } from 'react';
import { fmt } from './lib.js';
import { originFor } from './motion.js';

export function Message({ text, kind = 'err' }) {
  if (!text) return null;
  return <div className={`msg ${kind}`} role="status">{text}</div>;
}

export function Kicker({ children }) {
  return <p className="workspace-kicker">{children}</p>;
}

export function SurfaceTitle({ kicker, title, blurb, children }) {
  return (
    <div className="surface-title">
      <div>
        {kicker ? <Kicker>{kicker}</Kicker> : null}
        <h1>{title}</h1>
        {blurb ? <p>{blurb}</p> : null}
      </div>
      {children}
    </div>
  );
}

export function Tabs({ tabs, value, onChange, id }) {
  return (
    <div className="tabs" id={id} role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          role="tab"
          aria-selected={value === tab.key}
          className={value === tab.key ? 'on' : ''}
          onClick={() => onChange(tab.key)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, primary, caption }) {
  return (
    <div className={`stat${primary ? ' report-primary' : ''}`}>
      <div className="k">{label}</div>
      <div className="v">{value}</div>
      {caption ? <div className="report-caption">{caption}</div> : null}
    </div>
  );
}

export function Modal({ title, children, onClose, footer }) {
  const box = useRef(null);
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    // The pop-up grows out of the element that opened it (tip 2). It has no
    // layout on the frame it mounts, so measure it on the next frame.
    const frame = requestAnimationFrame(() => {
      if (box.current) box.current.style.setProperty('--fd-origin', originFor(box.current));
    });
    box.current?.focus();
    return () => { cancelAnimationFrame(frame); document.removeEventListener('keydown', onKey); };
  }, [onClose]);
  return (
    <div
      className="modal-backdrop"
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="modal-box" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={box}>
        <div className="modal-head"><h2>{title}</h2></div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

export function BillLines({ bill }) {
  return (
    <div className="totals" style={{ borderTop: 0, marginTop: 8, paddingTop: 0 }}>
      <div className="l"><span>Subtotal</span><span>{fmt(bill.subtotalSen)}</span></div>
      <div className="l"><span>Service charge</span><span>{fmt(bill.serviceChargeSen)}</span></div>
      <div className="l"><span>SST</span><span>{fmt(bill.taxSen)}</span></div>
      <div className="l">
        <span>Rounding</span>
        <span>{bill.roundingSen === 0 ? fmt(0) : (bill.roundingSen > 0 ? '+' : '−') + fmt(Math.abs(bill.roundingSen))}</span>
      </div>
      <div className="l grand"><span>Total</span><span>{fmt(bill.totalSen)}</span></div>
    </div>
  );
}
