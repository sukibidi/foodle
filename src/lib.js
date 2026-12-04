// Shared client helpers for the React app. Kept framework free so every
// component talks to the server through one place.

export const operatorViews = ['staff', 'admin', 'platform', 'docs'];

export function entryFromPath() {
  const path = location.pathname.replace(/\/$/, '').slice(1);
  // keep older launcher links (/app#staff) working
  const legacy =
    (path === 'app' || path === '') && !new URLSearchParams(location.search).has('table')
      ? location.hash.slice(1)
      : '';
  return operatorViews.includes(path) ? path : operatorViews.includes(legacy) ? legacy : 'customer';
}

// Guests never carry a session; operators keep one per entry so signing in as
// staff does not knock out an admin session in the same browser.
export const isGuestEntry = (entry) => entry === 'customer';

export const authKey = (entry, field) => `foodle.${entry}.${field}`;

export function readSession(entry) {
  if (isGuestEntry(entry)) return { token: '', user: null, branch: '' };
  return {
    token: sessionStorage.getItem(authKey(entry, 'token')) || '',
    user: JSON.parse(sessionStorage.getItem(authKey(entry, 'user')) || 'null'),
    branch: sessionStorage.getItem(authKey(entry, 'branch')) || '',
  };
}

export function writeSession(entry, { token, user, branch }) {
  if (isGuestEntry(entry)) return;
  sessionStorage.setItem(authKey(entry, 'token'), token || '');
  sessionStorage.setItem(authKey(entry, 'user'), JSON.stringify(user || null));
  sessionStorage.setItem(authKey(entry, 'branch'), branch || '');
}

export function clearSession(entry) {
  if (isGuestEntry(entry)) return;
  sessionStorage.removeItem(authKey(entry, 'token'));
  sessionStorage.removeItem(authKey(entry, 'user'));
  sessionStorage.removeItem(authKey(entry, 'branch'));
}

export const tableStore = {
  get: () => localStorage.getItem('foodle.table') || '',
  set: (token) => localStorage.setItem('foodle.table', token || ''),
};

export async function api(path, { method = 'GET', body, token, guest = false, headers = {} } = {}) {
  const sent = { 'Content-Type': 'application/json', ...headers };
  if (!guest && token) sent.Authorization = 'Bearer ' + token;
  const res = await fetch(path, {
    method,
    signal: AbortSignal.timeout(10000),
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: sent,
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { error: text };
  }
  if (!res.ok) throw new Error(parsed?.error || `${res.status} ${res.statusText}`);
  return parsed;
}

export const fmt = (sen) => 'RM' + ((Number(sen) || 0) / 100).toFixed(2);

// A uuid v4 built from getRandomValues, because crypto.randomUUID needs a
// secure context and the demo is served over plain HTTP on a LAN address.
export function requestKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const clampQty = (n) => Math.max(1, Math.min(99, n));

export function lineTotal(line, product) {
  const delta = line.optionIds.reduce((sum, id) => {
    for (const group of product.modifierGroups) {
      const option = group.options.find((o) => o.id === id);
      if (option) return sum + option.priceDelta;
    }
    return sum;
  }, 0);
  return (product.priceSen + delta) * line.qty;
}

export function billTotals(subtotalSen, charges) {
  const service = Math.round((subtotalSen * charges.serviceBp) / 10000);
  const taxable = charges.taxBase === 'subtotal' ? subtotalSen : subtotalSen + service;
  const tax = Math.round((taxable * charges.taxBp) / 10000);
  const raw = subtotalSen + service + tax;
  const step = charges.roundingSen || 1;
  const total = Math.round(raw / step) * step;
  return { subtotalSen, service, tax, raw, total };
}
