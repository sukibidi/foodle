import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';

export function resolveBindHost(host, guided, interfaces = networkInterfaces()) {
  if (!host || host === '127.0.0.1') return '127.0.0.1';
  const [a,b] = host.split('.').map(Number);
  const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  const isLocal = Object.values(interfaces).flat().some(entry => entry && !entry.internal && entry.address === host);
  if (!guided || !isIPv4(host) || !isPrivate || !isLocal) {
    throw new Error('Presentation mode requires a private IPv4 address on this PC and the synthetic demo database.');
  }
  return host;
}
