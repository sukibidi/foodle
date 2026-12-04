// Reporting charts. Chart.js is bundled by esbuild, so there is no CDN call and
// the charts work on a laptop with no internet. The chart is drawn on a canvas
// and the numbers behind it are also printed as a table, so the data is readable
// without relying on colour alone.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Chart,
  LineController,
  BarController,
  DoughnutController,
  LineElement,
  PointElement,
  BarElement,
  ArcElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { fmt } from './lib.js';

Chart.register(
  LineController, BarController, DoughnutController,
  LineElement, PointElement, BarElement, ArcElement,
  CategoryScale, LinearScale, Tooltip, Legend, Filler
);

// the palette, read once so every chart matches the POS theme
const PALETTE = {
  accent: '#b8432f',
  accentSoft: 'rgba(184, 67, 47, .14)',
  brand2: '#3b6ea5',
  brand2Soft: 'rgba(59, 110, 165, .12)',
  gold: '#b7791f',
  ink: '#15181d',
  muted: '#667085',
  line: '#e2e6ee',
  grid: 'rgba(21, 24, 29, .07)',
};

const FONT = {
  family: '-apple-system, "Segoe UI", system-ui, Roboto, sans-serif',
  size: 11.5,
};

// Chart.js draws text with canvas, so it cannot read CSS variables or a dark
// theme by itself; these options pin the look to the light POS theme.
const BASE = {
  responsive: true,
  maintainAspectRatio: false,
  animation: { duration: 320 },
  interaction: { mode: 'index', intersect: false },
  plugins: {
    legend: {
      display: true,
      position: 'bottom',
      labels: {
        boxWidth: 9,
        boxHeight: 9,
        usePointStyle: true,
        pointStyle: 'circle',
        padding: 14,
        font: FONT,
        color: PALETTE.muted,
      },
    },
    tooltip: {
      backgroundColor: PALETTE.ink,
      titleFont: FONT,
      bodyFont: FONT,
      padding: 10,
      cornerRadius: 7,
      displayColors: true,
      boxWidth: 8,
      boxHeight: 8,
      usePointStyle: true,
    },
  },
};

const axis = (extra = {}) => ({
  grid: { color: PALETTE.grid, drawTicks: false },
  border: { display: false },
  ticks: { color: PALETTE.muted, font: FONT, maxRotation: 0, autoSkipPadding: 14 },
  ...extra,
});

const moneyAxis = () => axis({
  ticks: {
    color: PALETTE.muted,
    font: FONT,
    maxRotation: 0,
    autoSkipPadding: 14,
    callback: (value) => (value >= 1000 ? 'RM' + Math.round(value / 1000) + 'k' : 'RM' + value),
  },
});

function useChart(config) {
  const canvas = useRef(null);
  const chart = useRef(null);

  useEffect(() => {
    if (!canvas.current) return undefined;
    chart.current = new Chart(canvas.current, config);
    return () => {
      chart.current?.destroy();
      chart.current = null;
    };
    // the config object is rebuilt whenever the data changes, which is exactly
    // when the chart should be redrawn
  }, [config]);

  return canvas;
}

/* ---------------------------------------------------------------- labels ---- */

// '2026-11-20' -> '20 Nov', '2026-11' -> 'Nov 26', '2026' -> '2026'
export function bucketLabel(bucket, grain) {
  if (grain === 'year') return bucket;
  const parts = bucket.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (grain === 'month') return `${months[Number(parts[1]) - 1]} ${parts[0].slice(2)}`;
  return `${Number(parts[2])} ${months[Number(parts[1]) - 1]}`;
}

/* ------------------------------------------------------------- line chart ---- */

export function SalesLine({ points, grain, busy }) {
  const config = useMemo(() => ({
    type: 'line',
    data: {
      labels: points.map((p) => bucketLabel(p.bucket, grain)),
      datasets: [
        {
          label: 'Collected',
          data: points.map((p) => p.collectedSen / 100),
          borderColor: PALETTE.accent,
          backgroundColor: PALETTE.accentSoft,
          borderWidth: 2,
          pointRadius: 0,
          pointHoverRadius: 4,
          pointHoverBackgroundColor: PALETTE.accent,
          tension: 0.32,
          fill: true,
        },
        {
          label: 'Sales before charges',
          data: points.map((p) => p.salesSen / 100),
          borderColor: PALETTE.brand2,
          backgroundColor: 'transparent',
          borderWidth: 1.6,
          borderDash: [4, 3],
          pointRadius: 0,
          pointHoverRadius: 4,
          tension: 0.32,
        },
      ],
    },
    options: {
      ...BASE,
      scales: { x: axis(), y: moneyAxis() },
      plugins: {
        ...BASE.plugins,
        tooltip: {
          ...BASE.plugins.tooltip,
          callbacks: { label: (c) => `${c.dataset.label}: ${fmt(Math.round(c.parsed.y * 100))}` },
        },
      },
    },
  }), [points, grain]);

  const ref = useChart(config);
  return (
    <div className="chart-box" data-busy={busy || undefined}>
      <canvas ref={ref} aria-label="Money collected over time" role="img" />
    </div>
  );
}

/* -------------------------------------------------------------- bar chart ---- */

export function MethodBars({ points, grain, partial }) {
  const config = useMemo(() => ({
    type: 'bar',
    data: {
      labels: points.map((p) => (p.bucket === partial ? `${bucketLabel(p.bucket, grain)} *` : bucketLabel(p.bucket, grain))),
      datasets: [
        {
          label: 'Cash',
          data: points.map((p) => p.cashSen / 100),
          backgroundColor: points.map((p) => (p.bucket === partial ? 'rgba(183, 121, 31, .45)' : PALETTE.gold)),
          borderRadius: 3,
          maxBarThickness: 26,
          stack: 'money',
        },
        {
          label: 'QR',
          data: points.map((p) => p.qrSen / 100),
          backgroundColor: points.map((p) => (p.bucket === partial ? 'rgba(184, 67, 47, .45)' : PALETTE.accent)),
          borderRadius: 3,
          maxBarThickness: 26,
          stack: 'money',
        },
      ],
    },
    options: {
      ...BASE,
      scales: {
        x: axis({ stacked: true }),
        y: moneyAxis(),
      },
      plugins: {
        ...BASE.plugins,
        tooltip: {
          ...BASE.plugins.tooltip,
          callbacks: {
            label: (c) => `${c.dataset.label}: ${fmt(Math.round(c.parsed.y * 100))}`,
            afterTitle: (items) => (partial && points[items[0].dataIndex]?.bucket === partial
              ? 'This period is still in progress'
              : ''),
          },
        },
      },
    },
  }), [points, grain, partial]);

  const ref = useChart(config);
  return (
    <div className="chart-box">
      <canvas ref={ref} aria-label="Collected money by payment method" role="img" />
    </div>
  );
}

/* --------------------------------------------------------------- doughnut ---- */

export function MethodSplit({ cashSen, qrSen }) {
  const empty = cashSen + qrSen === 0;
  const total = cashSen + qrSen;
  const pctQr = total ? Math.round((qrSen / total) * 100) : 0;
  const config = useMemo(() => ({
    type: 'doughnut',
    data: {
      labels: empty ? ['No payments yet'] : ['Cash', 'QR'],
      datasets: [
        {
          data: empty ? [1] : [cashSen / 100, qrSen / 100],
          backgroundColor: empty ? [PALETTE.line] : [PALETTE.gold, PALETTE.accent],
          borderWidth: 0,
          hoverOffset: empty ? 0 : 4,
        },
      ],
    },
    options: {
      ...BASE,
      cutout: '62%',
      plugins: {
        ...BASE.plugins,
        legend: { ...BASE.plugins.legend, display: !empty },
        tooltip: {
          ...BASE.plugins.tooltip,
          enabled: !empty,
          callbacks: { label: (c) => `${c.label}: ${fmt(Math.round(c.parsed * 100))}` },
        },
      },
    },
  }), [cashSen, qrSen, empty]);

  const ref = useChart(config);
  return (
    <div className="chart-box chart-box-doughnut chart-donut-wrap">
      <canvas ref={ref} aria-label="Share of cash and QR payments" role="img" />
      <div className="chart-donut-centre" aria-hidden="true">
        <b>{empty ? '—' : `${pctQr}%`}</b>
        <span>{empty ? 'no payments' : 'paid by QR'}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ chart shell ---- */

/**
 * A titled card around a chart, with a small printed summary underneath. The
 * summary means the numbers are still available if the canvas cannot render.
 */
export function ChartCard({ title, hint, children, summary }) {
  return (
    <section className="card chart-card">
      <div className="chart-head">
        <h2>{title}</h2>
        {hint ? <p className="sub">{hint}</p> : null}
      </div>
      {children}
      {summary ? <p className="chart-note">{summary}</p> : null}
    </section>
  );
}

/* ----------------------------------------------------------- period picker ---- */

// The reporting range as a slider rather than a dropdown: the whole range is
// visible at once, so you can see where you are on it and drag between stops.
export const SLIDER_STOPS = [
  { key: '7d', label: 'Last 7 days', short: '1 week', grain: 'day', days: 6 },
  { key: '1m', label: 'Last 1 month', short: '1 month', grain: 'day', months: 1 },
  { key: '14w', label: 'Last 14 weeks', short: '14 weeks', grain: 'day', days: 97 },
  { key: '6m', label: 'Last 6 months', short: '6 months', grain: 'month', months: 6 },
  { key: '1y', label: 'Last 1 year', short: '1 year', grain: 'month', months: 12 },
  { key: 'custom', label: 'Custom range', short: 'Custom', grain: null },
];

// Turn a chosen period into the from/to strings the API expects. All arithmetic
// is done on a local date, so a Malaysian evening never lands on tomorrow.
export function periodRange(period, custom) {
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  if (period === 'custom') {
    return { from: custom.from || ymd(today), to: custom.to || ymd(today), grain: custom.grain || 'day' };
  }

  const spec = SLIDER_STOPS.find((p) => p.key === period) || SLIDER_STOPS[0];
  const from = new Date(today);
  if (spec.days !== undefined) {
    from.setDate(from.getDate() - spec.days);
  } else {
    from.setDate(1);
    from.setMonth(from.getMonth() - spec.months);
    const lastDay = new Date(from.getFullYear(), from.getMonth() + 1, 0).getDate();
    from.setDate(Math.min(today.getDate(), lastDay));
  }
  return { from: ymd(from), to: ymd(today), grain: spec.grain };
}

// How many days a stop covers, used for the "N days" hint under the track.
export function periodDays(period) {
  const range = periodRange(period, {});
  const from = new Date(range.from + 'T00:00:00');
  const to = new Date(range.to + 'T00:00:00');
  return Math.round((to - from) / 86400000) + 1;
}

/* A range control with one stop per period. Uses a real <input type="range"> so
   it keeps keyboard support (arrows, Home, End) and the native feel on touch. */
export function PeriodSlider({ value, onChange }) {
  const index = Math.max(0, SLIDER_STOPS.findIndex((p) => p.key === value));
  const stop = SLIDER_STOPS[index];
  const days = stop.grain ? periodDays(stop.key) : null;

  return (
    <div className="period-slider">
      <div className="period-slider-head">
        <strong>{stop.label}</strong>
        {days ? <span className="period-slider-meta">{days} days · by {stop.grain}</span> : null}
      </div>

      <div className="period-slider-track">
        <input
          type="range"
          min={0}
          max={SLIDER_STOPS.length - 1}
          step={1}
          value={index}
          aria-label="Reporting period"
          aria-valuetext={stop.label}
          onChange={(event) => onChange(SLIDER_STOPS[Number(event.target.value)].key)}
          style={{ '--fill': `${(index / (SLIDER_STOPS.length - 1)) * 100}%` }}
        />
        <div className="period-slider-ticks" aria-hidden="true">
          {SLIDER_STOPS.map((p, i) => (
            <button
              key={p.key}
              type="button"
              className={`period-tick${i <= index ? ' done' : ''}${i === index ? ' on' : ''}`}
              tabIndex={-1}
              onClick={() => onChange(p.key)}
              style={{ left: `${(i / (SLIDER_STOPS.length - 1)) * 100}%` }}
            >
              <span className="period-tick-dot" />
              <span className="period-tick-label">{p.short}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export { PALETTE };
