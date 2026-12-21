import { crawlSite } from './crawler.js';
import { analyzePage } from './analyzePage.js';
import { scoreSite } from './scoring.js';
import { runPageSpeed } from './psi.js';

export const REPORT_VERSION = 1;

/** Builds the structured JSON report from a crawl result. Pure: easy to test on fixtures. */
export function buildReport(crawl, { psi = { status: 'skipped' }, startedAt = Date.now() } = {}) {
  const pages = crawl.pages.filter((p) => p.html).map(analyzePage);
  const failedPages = crawl.pages.filter((p) => !p.html).map((p) => ({ url: p.url, status: p.status, error: p.error }));
  const scored = scoreSite({ crawl, pages, psi });
  return {
    version: REPORT_VERSION,
    url: crawl.siteUrl,
    finalUrl: crawl.finalUrl,
    auditedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    overallScore: scored.overallScore,
    grade: scored.grade,
    categories: scored.categories,
    issues: scored.issues,
    checks: scored.checks,
    pages: pages.map(({ structuredData, ...p }) => ({ ...p, structuredDataTypes: structuredData.types })),
    failedPages,
    linkSample: crawl.linkSample,
    robots: crawl.robots,
    sitemap: crawl.sitemap,
    psi,
    crawler: { userAgent: crawl.userAgent, pagesCrawled: crawl.pages.length, internalLinksFound: crawl.internalLinksFound },
  };
}

export async function auditWebsite(url) {
  const startedAt = Date.now();
  const crawl = await crawlSite(url);
  const psi = await runPageSpeed(crawl.finalUrl);
  return buildReport(crawl, { psi, startedAt });
}

/** What the AI sees: scores, issues and key metrics. Never raw HTML. */
export function compactReport(report) {
  const home = report.pages[0] || {};
  return {
    url: report.finalUrl,
    overallScore: report.overallScore,
    grade: report.grade,
    categoryScores: Object.fromEntries(Object.entries(report.categories).map(([k, v]) => [k, v.score])),
    issues: report.issues.map(({ category, severity, title, found }) => ({ category, severity, title, found })),
    homepage: {
      title: home.title,
      metaDescription: home.metaDescription,
      h1Count: home.h1Count,
      responseMs: home.elapsedMs,
      htmlKB: Math.round((home.bytes || 0) / 1024),
      wordCount: home.wordCount,
      images: home.imageCount,
      imagesMissingAlt: home.imagesMissingAlt,
      scripts: home.scriptCount,
      structuredDataTypes: home.structuredDataTypes,
    },
    pagesCrawled: report.pages.map((p) => ({ url: p.url, status: p.status, ms: p.elapsedMs, title: p.title })),
    robotsTxt: report.robots.found,
    sitemap: report.sitemap.found,
    pageSpeed: report.psi?.status === 'ok' ? report.psi : null,
  };
}
