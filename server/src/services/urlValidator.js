import dns from 'node:dns/promises';
import net from 'node:net';
import { isPrivateAddress, safeGet } from '../utils/safeHttp.js';
import { unprocessable } from '../utils/httpError.js';

/** Parse + normalise. Accepts "example.com" and adds https://. */
export function normalizeUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) throw unprocessable('Please enter a website URL', 'URL_INVALID');
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw unprocessable('That does not look like a valid URL', 'URL_INVALID');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw unprocessable('Only http:// and https:// websites are supported', 'URL_SCHEME');
  }
  if (url.username || url.password) throw unprocessable('URLs with credentials are not allowed', 'URL_INVALID');
  if (url.port && !['80', '443'].includes(url.port)) {
    throw unprocessable('Only standard ports (80/443) are allowed', 'URL_PORT');
  }
  const host = url.hostname.toLowerCase();
  if (net.isIP(host.replace(/^\[|\]$/g, ''))) {
    throw unprocessable('Please use a domain name, not an IP address', 'URL_IP');
  }
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.internal') || host === 'localhost') {
    throw unprocessable('Please enter a public domain (e.g. example.com)', 'URL_NOT_PUBLIC');
  }
  // Audit the site root; keep the path out so one site == one host.
  return { url: `${url.protocol}//${host}/`, host };
}

/**
 * Proves the site is real, live and public before it is saved:
 * format -> DNS resolves -> not a private address -> a real HTTP request answers.
 */
export async function validateLiveWebsite(input) {
  const { url, host } = normalizeUrl(input);

  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch (err) {
    if (['ENOTFOUND', 'ENODATA', 'ESERVFAIL'].includes(err.code)) {
      throw unprocessable(`The domain "${host}" does not exist (DNS lookup failed)`, 'DOMAIN_NOT_FOUND');
    }
    throw unprocessable(`Could not resolve "${host}" right now, please try again`, 'DNS_ERROR');
  }
  if (addresses.some((a) => isPrivateAddress(a.address))) {
    throw unprocessable('That domain points to a private network address', 'URL_NOT_PUBLIC');
  }

  let res;
  try {
    res = await safeGet(url, { timeout: 10000, maxBytes: 3 * 1024 * 1024 });
  } catch (err) {
    if (err.code === 'UNSAFE_TARGET') throw unprocessable('That site redirects to a private address', 'URL_NOT_PUBLIC');
    if (err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT') {
      throw unprocessable(`"${host}" did not respond within 10 seconds`, 'SITE_TIMEOUT');
    }
    if (err.code === 'ERR_FR_TOO_MANY_REDIRECTS') throw unprocessable('The site redirects too many times', 'SITE_REDIRECTS');
    throw unprocessable(`Could not connect to "${host}" (${err.code || err.message})`, 'SITE_UNREACHABLE');
  }

  // 401/403/429 still prove the site is live; the audit will report the block.
  const liveButRestricted = [401, 403, 405, 429].includes(res.status);
  if (res.status >= 400 && !liveButRestricted) {
    throw unprocessable(`"${host}" answered with HTTP ${res.status}; it does not look live`, 'SITE_NOT_LIVE');
  }
  let finalHost = host;
  try {
    finalHost = new URL(res.finalUrl).hostname.toLowerCase();
  } catch {
    /* keep host */
  }
  return {
    url,
    host,
    status: res.status,
    finalUrl: res.finalUrl,
    warning: liveButRestricted
      ? `The site answered HTTP ${res.status}; audits may be limited if it blocks crawlers.`
      : finalHost !== host
        ? `The site redirects to ${finalHost}.`
        : null,
  };
}
