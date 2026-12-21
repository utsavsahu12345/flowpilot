import robotsParser from 'robots-parser';
import * as cheerio from 'cheerio';
import { safeGet, USER_AGENT, isTransientNetworkError } from '../../utils/safeHttp.js';
import { AuditError } from './errors.js';

const BOT_NAME = 'FlowPilotBot';
const SKIP_EXT = /\.(pdf|jpe?g|png|gif|svg|webp|avif|ico|zip|gz|rar|mp4|mp3|webm|mov|docx?|xlsx?|pptx?|css|js|json|xml|txt)$/i;

function sameSite(hostA, hostB) {
  const strip = (h) => h.replace(/^www\./, '');
  return strip(hostA) === strip(hostB);
}

function mapNetworkError(err, what) {
  if (err instanceof AuditError) return err;
  const code = err?.code || err?.cause?.code;
  if (err?.code === 'UNSAFE_TARGET') return new AuditError(`${what}: target resolves to a private address`, { permanent: true, code: 'UNSAFE_TARGET' });
  if (code === 'ENOTFOUND') return new AuditError(`${what}: domain no longer resolves (DNS ENOTFOUND)`, { permanent: true, code: 'DNS' });
  if (code === 'ERR_FR_TOO_MANY_REDIRECTS') return new AuditError(`${what}: too many redirects`, { permanent: true, code: 'REDIRECTS' });
  if (code === 'ERR_BAD_RESPONSE' && /maxContentLength/i.test(err.message)) {
    return new AuditError(`${what}: page is larger than the 5 MB crawl limit`, { permanent: true, code: 'TOO_LARGE' });
  }
  if (isTransientNetworkError(err)) {
    return new AuditError(`${what}: ${code === 'ECONNABORTED' || code === 'ETIMEDOUT' ? 'timed out' : `network error (${code})`}`, { permanent: false, code: 'NETWORK' });
  }
  return new AuditError(`${what}: ${err?.message || 'request failed'}`, { permanent: false, code: 'NETWORK' });
}

async function fetchRobots(origin) {
  const robotsUrl = `${origin}/robots.txt`;
  try {
    const res = await safeGet(robotsUrl, { timeout: 6000, maxBytes: 512 * 1024 });
    const found = res.status === 200 && !/<html/i.test(res.body.slice(0, 500));
    const robots = robotsParser(robotsUrl, found ? res.body : '');
    return { robots, info: { found, status: res.status, sitemaps: found ? robots.getSitemaps() : [] } };
  } catch (err) {
    return { robots: robotsParser(robotsUrl, ''), info: { found: false, status: null, error: err.code || err.message, sitemaps: [] } };
  }
}

async function checkSitemap(origin, robotsSitemaps) {
  const candidates = [...new Set([...(robotsSitemaps || []), `${origin}/sitemap.xml`])].slice(0, 2);
  for (const url of candidates) {
    try {
      const res = await safeGet(url, { timeout: 8000, maxBytes: 5 * 1024 * 1024 });
      const valid = res.status === 200 && /<(urlset|sitemapindex)[\s>]/i.test(res.body);
      if (valid) {
        const urlCount = (res.body.match(/<loc>/gi) || []).length;
        return { found: true, url, status: res.status, urlCount, viaRobots: robotsSitemaps?.includes(url) || false };
      }
    } catch {
      /* try next */
    }
  }
  return { found: false, url: candidates[candidates.length - 1], status: null };
}

export function extractInternalLinks(html, baseUrl, rootHost) {
  const $ = cheerio.load(html);
  const out = new Set();
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (!href || href.startsWith('#') || /^(mailto|tel|javascript|data):/i.test(href)) return;
    let u;
    try {
      u = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (!['http:', 'https:'].includes(u.protocol)) return;
    if (!sameSite(u.hostname.toLowerCase(), rootHost)) return;
    u.hash = '';
    if (SKIP_EXT.test(u.pathname)) return;
    out.add(u.toString());
  });
  return [...out];
}

async function checkLink(url) {
  try {
    const res = await safeGet(url, { timeout: 6000, maxBytes: 2 * 1024 * 1024 });
    return { url, status: res.status, ok: res.status < 400, elapsedMs: res.elapsedMs };
  } catch (err) {
    return { url, status: null, ok: false, error: err.code || err.message };
  }
}

/**
 * Crawls the homepage + up to `maxInternalPages` internal pages, politely:
 * clear User-Agent, timeouts, robots.txt respected, private addresses refused.
 * Throws AuditError when the homepage itself cannot be audited.
 */
export async function crawlSite(siteUrl, { maxInternalPages = 5, linkSampleSize = 10 } = {}) {
  const root = new URL(siteUrl);
  const origin = root.origin;

  const { robots, info: robotsInfo } = await fetchRobots(origin);
  if (robots.isAllowed(siteUrl, BOT_NAME) === false) {
    throw new AuditError('robots.txt disallows crawling this site for our crawler', { permanent: true, code: 'ROBOTS_BLOCKED' });
  }

  let home;
  try {
    home = await safeGet(siteUrl, { timeout: 15000 });
  } catch (err) {
    throw mapNetworkError(err, 'Homepage');
  }
  if (home.status === 401 || home.status === 403) {
    throw new AuditError(`Homepage returned HTTP ${home.status}: the site blocks our crawler`, { permanent: true, code: 'BLOCKED' });
  }
  if (home.status === 429 || home.status >= 500) {
    throw new AuditError(`Homepage returned HTTP ${home.status}`, { permanent: false, code: 'HTTP_' + home.status });
  }
  if (home.status >= 400) {
    throw new AuditError(`Homepage returned HTTP ${home.status}`, { permanent: true, code: 'HTTP_' + home.status });
  }
  const contentType = String(home.headers['content-type'] || '');
  if (contentType && !/html/i.test(contentType)) {
    throw new AuditError(`Homepage is not HTML (content-type: ${contentType})`, { permanent: true, code: 'NOT_HTML' });
  }

  const finalUrl = home.finalUrl;
  const finalHost = new URL(finalUrl).hostname.toLowerCase();
  const allLinks = extractInternalLinks(home.body, finalUrl, finalHost).filter((l) => l.replace(/\/$/, '') !== finalUrl.replace(/\/$/, ''));
  const allowedLinks = allLinks.filter((l) => robots.isAllowed(l, BOT_NAME) !== false);
  const toCrawl = allowedLinks.slice(0, maxInternalPages);

  const pages = [
    { url: finalUrl, isHome: true, status: home.status, elapsedMs: home.elapsedMs, bytes: home.bytes, headers: home.headers, html: home.body },
  ];
  // Small concurrency: be polite to the target site.
  for (let i = 0; i < toCrawl.length; i += 2) {
    const batch = toCrawl.slice(i, i + 2);
    const results = await Promise.all(
      batch.map(async (url) => {
        try {
          const res = await safeGet(url, { timeout: 10000 });
          const isHtml = /html/i.test(String(res.headers['content-type'] || 'text/html'));
          return { url, status: res.status, elapsedMs: res.elapsedMs, bytes: res.bytes, headers: res.headers, html: isHtml ? res.body : '' };
        } catch (err) {
          return { url, status: null, error: mapNetworkError(err, 'Page').message, html: '' };
        }
      })
    );
    pages.push(...results);
  }

  // Link sample: crawled pages count, plus a few more links checked for status only.
  const extra = allowedLinks.slice(maxInternalPages, linkSampleSize);
  const extraChecked = await Promise.all(extra.map(checkLink));
  const linkSample = [
    ...pages.slice(1).map((p) => ({ url: p.url, status: p.status, ok: p.status !== null && p.status < 400 })),
    ...extraChecked,
  ];

  const sitemap = await checkSitemap(origin, robotsInfo.sitemaps);

  return {
    siteUrl,
    finalUrl,
    https: finalUrl.startsWith('https://'),
    robots: { ...robotsInfo, disallowedLinks: allLinks.length - allowedLinks.length },
    sitemap,
    pages,
    linkSample,
    internalLinksFound: allLinks.length,
    userAgent: USER_AGENT,
  };
}
