// Skeleton placeholders. A skeleton is shown while a page's first fetch is in
// flight, so a slow laptop on a LAN never shows an empty white card.
import React from 'react';

export function SkeletonLine({ width = '80%' }) {
  return <div className="sk sk-line" style={{ width }} />;
}

export function SkeletonTitle() {
  return (
    <>
      <div className="sk sk-title" />
      <div className="sk sk-sub" />
    </>
  );
}

export function SkeletonRows({ rows = 5 }) {
  return (
    <div>
      {Array.from({ length: rows }).map((_, i) => (
        <div className="sk-row" key={i}>
          <div className="sk sk-line" style={{ width: `${60 + ((i * 13) % 30)}%` }} />
          <div className="sk sk-line" style={{ width: `${40 + ((i * 7) % 25)}%` }} />
          <div className="sk sk-line" style={{ width: '50%' }} />
          <div className="sk sk-line" style={{ width: '38%' }} />
        </div>
      ))}
    </div>
  );
}

export function SkeletonTiles({ count = 6 }) {
  return (
    <div className="sk-grid">
      {Array.from({ length: count }).map((_, i) => (
        <div className="sk-tile" key={i}>
          <div className="sk sk-line w-60" style={{ marginBottom: 10 }} />
          <div className="sk sk-block" style={{ marginBottom: 9 }} />
          <div className="sk sk-line w-40" />
        </div>
      ))}
    </div>
  );
}

// The default panel: a card with a title and rows, which fits tables and lists.
export function SkeletonPanel({ rows = 5, tiles = 0, title = true }) {
  return (
    <div className="sk-card" role="status" aria-live="polite" aria-label="Loading">
      {title ? <SkeletonTitle /> : null}
      {tiles ? <SkeletonTiles count={tiles} /> : <SkeletonRows rows={rows} />}
      <span className="sr-only">Loading…</span>
    </div>
  );
}

export function SkeletonStats({ count = 3 }) {
  return (
    <div className="grid g3" aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div className="sk-card" key={i}>
          <div className="sk sk-line w-40" style={{ marginBottom: 10 }} />
          <div className="sk sk-line" style={{ width: '55%', height: 22 }} />
        </div>
      ))}
    </div>
  );
}

export { React };
