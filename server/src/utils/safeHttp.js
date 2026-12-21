import dns from 'node:dns';
import net from 'node:net';
import axios from 'axios';

export const USER_AGENT =
  'FlowPilotBot/1.0 (+https://github.com/flowpilot-audit; website audit for site owners)';

// Address ranges a public crawler must never reach (SSRF guard).
const blocked = new net.BlockList();
[
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
].forEach(([ip, prefix]) => blocked.addSubnet(ip, prefix, 'ipv4'));
[
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
].forEach(([ip, prefix]) => blocked.addSubnet(ip, prefix, 'ipv6'));

export function isPrivateAddress(address) {
  const family = net.isIPv6(address) ? 'ipv6' : 'ipv4';
  // IPv4-mapped IPv6 (::ffff:10.0.0.1)
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return blocked.check(mapped[1], 'ipv4');
  return blocked.check(address, family);
}

export class UnsafeTargetError extends Error {
  constructor(message) {
    super(message);
    this.code = 'UNSAFE_TARGET';
  }
}

/**
 * DNS lookup used for every outgoing connection (including redirects): resolves the host and
 * refuses private/loopback/link-local targets. Because it runs at connect time it also defeats
 * DNS-rebinding (validate-then-resolve-again) tricks.
 */
export function safeLookup(hostname, options, cb) {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return cb(err);
    const list = Array.isArray(addresses) ? addresses : [addresses];
    const bad = list.find((a) => isPrivateAddress(a.address));
    if (bad) return cb(new UnsafeTargetError(`Refusing to connect to private address ${bad.address}`));
    if (options?.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

/** Thin axios wrapper with crawler-safe defaults. Never throws on HTTP status. */
export async function safeGet(url, { timeout = 10000, maxBytes = 5 * 1024 * 1024, maxRedirects = 3, responseType = 'text' } = {}) {
  const started = performance.now();
  const res = await axios.get(url, {
    timeout,
    maxRedirects,
    maxContentLength: maxBytes,
    responseType,
    lookup: safeLookup,
    validateStatus: () => true,
    decompress: true,
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    },
  });
  const elapsedMs = Math.round(performance.now() - started);
  const body = typeof res.data === 'string' ? res.data : '';
  // axios deletes content-encoding after decompressing; recover it from the raw headers.
  const raw = res.request?.res?.rawHeaders || [];
  const encIdx = raw.findIndex((h, i) => i % 2 === 0 && h.toLowerCase() === 'content-encoding');
  const headers = { ...res.headers };
  if (encIdx >= 0) headers['content-encoding'] = raw[encIdx + 1];
  return {
    status: res.status,
    headers,
    body,
    bytes: Buffer.byteLength(body),
    elapsedMs,
    finalUrl: res.request?.res?.responseUrl || url,
  };
}

/** Errors worth retrying: timeouts, resets, DNS hiccups, 5xx/429. */
export function isTransientNetworkError(err) {
  const code = err?.code || err?.cause?.code;
  return ['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'ECONNREFUSED', 'EPIPE', 'ERR_SOCKET_CONNECTION_TIMEOUT'].includes(code);
}
