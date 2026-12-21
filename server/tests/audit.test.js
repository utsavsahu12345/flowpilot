import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzePage } from '../src/services/audit/analyzePage.js';
import { buildReport, compactReport } from '../src/services/audit/index.js';
import { extractInternalLinks } from '../src/services/audit/crawler.js';
import { normalizeUrl } from '../src/services/urlValidator.js';
import { isPrivateAddress } from '../src/utils/safeHttp.js';
import { normalizeSuggestions } from '../src/services/ai/prompt.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.readFileSync(path.join(dir, 'fixtures', f), 'utf8');

function crawlFrom(html, { https = true, elapsedMs = 400, headers = { 'content-encoding': 'gzip', 'strict-transport-security': 'max-age=1' } } = {}) {
  const url = `${https ? 'https' : 'http'}://acme.example/`;
  return {
    siteUrl: url,
    finalUrl: url,
    https,
    robots: { found: true, status: 200, sitemaps: [] },
    sitemap: { found: true, urlCount: 12 },
    pages: [{ url, status: 200, elapsedMs, bytes: Buffer.byteLength(html), headers, html }],
    linkSample: [{ url: `${url}services`, status: 200, ok: true }, { url: `${url}old`, status: 404, ok: false }],
    internalLinksFound: 3,
    userAgent: 'test',
  };
}

describe('page analysis', () => {
  it('extracts SEO/accessibility facts from HTML', () => {
    const p = analyzePage({ url: 'https://acme.example/', status: 200, html: read('home.html'), headers: {} });
    expect(p.title).toMatch(/Acme Plumbing/);
    expect(p.metaDescriptionLength).toBeGreaterThan(50);
    expect(p.h1Count).toBe(1);
    expect(p.skippedHeadingLevels).toBe(1); // h2 -> h4
    expect(p.imagesMissingAlt).toBe(1);
    expect(p.structuredData.types).toContain('LocalBusiness');
    expect(p.lang).toBe('en');
    expect(p.unlabeledInputs).toBe(1);
    expect(p.emptyLinks).toBe(1);
  });

  it('finds same-site internal links only, without fragments or files', () => {
    const links = extractInternalLinks(read('home.html'), 'https://acme.example/', 'acme.example');
    expect(links).toEqual(['https://acme.example/services', 'https://acme.example/contact', 'https://acme.example/about', 'https://acme.example/icon']);
  });
});

describe('scoring', () => {
  it('a well-built page scores higher than a bare one, scores stay in 0..100', () => {
    const good = buildReport(crawlFrom(read('home.html')));
    const bad = buildReport(crawlFrom(read('bare.html'), { https: false, elapsedMs: 4000, headers: {} }));
    expect(good.overallScore).toBeGreaterThan(bad.overallScore);
    for (const r of [good, bad]) {
      expect(r.overallScore).toBeGreaterThanOrEqual(0);
      expect(r.overallScore).toBeLessThanOrEqual(100);
      for (const c of Object.values(r.categories)) expect(c.score).toBeGreaterThanOrEqual(0);
    }
    expect(bad.issues.find((i) => i.id === 'https').severity).toBe('high');
    expect(bad.issues.find((i) => i.id === 'title')).toBeTruthy();
    expect(good.issues.find((i) => i.id === 'internal-links')).toBeTruthy(); // 1 of 2 sampled links broken
  });

  it('the AI only ever sees a compact report without HTML', () => {
    const report = buildReport(crawlFrom(read('home.html')));
    const compact = compactReport(report);
    expect(JSON.stringify(compact)).not.toMatch(/<html|<body/i);
    expect(compact.categoryScores).toHaveProperty('seo');
  });
});

describe('url validation helpers', () => {
  it('normalises and rejects unsafe input', () => {
    expect(normalizeUrl('Example.com/path?x=1').url).toBe('https://example.com/');
    expect(() => normalizeUrl('ftp://example.com')).toThrow(/http/);
    expect(() => normalizeUrl('http://127.0.0.1')).toThrow(/IP/);
    expect(() => normalizeUrl('localhost')).toThrow(/public/);
    expect(() => normalizeUrl('https://example.com:8080')).toThrow(/port/);
  });

  it('flags private addresses (SSRF guard)', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.20.0.1', '169.254.169.254', '::1', '::ffff:10.0.0.1', 'fd00::1']) {
      expect(isPrivateAddress(ip)).toBe(true);
    }
    expect(isPrivateAddress('151.101.0.223')).toBe(false);
  });
});

describe('AI output normalisation', () => {
  it('coerces unknown categories and rejects empty output', () => {
    const out = normalizeSuggestions({ summary: 's', suggestions: [{ category: 'performance', priority: 'urgent', title: 't' }] });
    expect(out.suggestions[0]).toMatchObject({ category: 'speed', priority: 'medium' });
    expect(() => normalizeSuggestions({ suggestions: [] })).toThrow();
  });
});
