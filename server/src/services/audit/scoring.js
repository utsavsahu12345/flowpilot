/**
 * Scoring model (documented in DECISIONS.md):
 * - Each check yields a score in [0, 1] and has a weight.
 * - Category score = round(100 * Σ(weight·score) / Σ(weight)).
 * - Overall = weighted mean of categories: SEO 30%, Performance 25%, Accessibility 25%, Technical 20%.
 * - Any check scoring < 1 becomes an issue; severity comes from weight × shortfall.
 */
export const CATEGORY_WEIGHTS = { seo: 0.3, performance: 0.25, accessibility: 0.25, technical: 0.2 };

const clamp01 = (n) => Math.max(0, Math.min(1, n));
const ratio = (good, total) => (total === 0 ? 1 : clamp01(good / total));

function band(value, steps) {
  // steps: [[threshold, score], ...] ascending thresholds; value <= threshold -> score
  for (const [t, s] of steps) if (value <= t) return s;
  return 0;
}

function check(category, id, title, weight, score, value, recommendation) {
  return { category, id, title, weight, score: Math.round(clamp01(score) * 100) / 100, value, recommendation };
}

export function scoreSite({ crawl, pages, psi }) {
  const home = pages[0];
  const okPages = pages.filter((p) => p.status && p.status < 400);
  const checks = [];

  // ---------- SEO ----------
  const tl = home.titleLength;
  checks.push(
    check('seo', 'title', 'Homepage has a descriptive <title> (10–60 chars)', 3,
      tl === 0 ? 0 : tl >= 10 && tl <= 60 ? 1 : 0.5, home.title || '(missing)',
      tl === 0 ? 'Add a unique <title> that names the page and brand.' : 'Keep the title between 10 and 60 characters so it is not truncated in search results.')
  );
  const dl = home.metaDescriptionLength;
  checks.push(
    check('seo', 'meta-description', 'Homepage has a meta description (50–160 chars)', 3,
      dl === 0 ? 0 : dl >= 50 && dl <= 160 ? 1 : 0.5, dl ? `${dl} chars` : '(missing)',
      dl === 0 ? 'Add a <meta name="description"> summarising the page in 50–160 characters.' : 'Adjust the meta description to 50–160 characters.')
  );
  checks.push(
    check('seo', 'h1', 'Homepage has exactly one H1', 2,
      home.h1Count === 1 ? 1 : home.h1Count > 1 ? 0.5 : 0, `${home.h1Count} H1`,
      home.h1Count === 0 ? 'Add one H1 that states the main topic of the page.' : 'Use a single H1 per page; demote the others to H2.')
  );
  const pagesWithTitle = okPages.filter((p) => p.titleLength > 0);
  const uniqueTitles = new Set(pagesWithTitle.map((p) => p.title)).size;
  checks.push(
    check('seo', 'unique-titles', 'Crawled pages have unique titles', 1, ratio(uniqueTitles, okPages.length),
      `${uniqueTitles}/${okPages.length} unique`, 'Give every page its own title instead of repeating the site name.')
  );
  checks.push(
    check('seo', 'robots-txt', 'robots.txt is present', 2, crawl.robots.found ? 1 : 0,
      crawl.robots.found ? 'found' : `missing (${crawl.robots.status ?? 'no response'})`,
      'Publish a /robots.txt that allows crawling and points to your sitemap.')
  );
  checks.push(
    check('seo', 'sitemap', 'sitemap.xml is present and valid', 2, crawl.sitemap.found ? 1 : 0,
      crawl.sitemap.found ? `${crawl.sitemap.urlCount} URLs` : 'not found',
      'Publish an XML sitemap and reference it from robots.txt.')
  );
  const sdTypes = [...new Set(pages.flatMap((p) => p.structuredData?.types || []))];
  checks.push(
    check('seo', 'structured-data', 'Structured data (schema.org) is present', 2, sdTypes.length ? 1 : 0,
      sdTypes.length ? sdTypes.slice(0, 6).join(', ') : 'none',
      'Add JSON-LD schema.org markup (e.g. Organization, WebSite, LocalBusiness, Product) to earn rich results.')
  );
  checks.push(
    check('seo', 'canonical', 'Homepage declares a canonical URL', 1, home.canonical ? 1 : 0, home.canonical || 'none',
      'Add <link rel="canonical"> to avoid duplicate-content issues.')
  );
  checks.push(
    check('seo', 'indexable', 'Homepage is indexable (no noindex)', 2, home.noindex ? 0 : 1, home.noindex ? 'noindex' : 'indexable',
      'Remove the noindex robots meta tag if this page should appear in search.')
  );

  // ---------- Performance ----------
  checks.push(
    check('performance', 'response-time', 'Homepage responds quickly', 3,
      band(home.elapsedMs, [[800, 1], [1800, 0.6], [3000, 0.3]]), `${home.elapsedMs} ms`,
      'Reduce server response time: enable caching/CDN and optimise backend rendering.')
  );
  const avgMs = okPages.length ? Math.round(okPages.reduce((s, p) => s + (p.elapsedMs || 0), 0) / okPages.length) : home.elapsedMs;
  checks.push(
    check('performance', 'avg-response-time', 'Internal pages respond quickly on average', 2,
      band(avgMs, [[1000, 1], [2000, 0.6], [3500, 0.3]]), `${avgMs} ms avg`,
      'Speed up slow internal pages (caching, fewer server round-trips).')
  );
  const kb = Math.round(home.bytes / 1024);
  checks.push(
    check('performance', 'page-size', 'Homepage HTML is lightweight', 2, band(kb, [[100, 1], [250, 0.6], [500, 0.3]]), `${kb} KB`,
      'Trim inline scripts/styles and unused markup to shrink the HTML document.')
  );
  checks.push(
    check('performance', 'compression', 'Responses are compressed (gzip/br)', 2, home.compression ? 1 : 0, home.compression || 'none',
      'Enable gzip or Brotli compression on the web server/CDN.')
  );
  checks.push(
    check('performance', 'script-count', 'Reasonable number of external scripts', 1,
      band(home.scriptCount, [[10, 1], [20, 0.6], [35, 0.3]]), `${home.scriptCount} scripts`,
      'Bundle or defer third-party scripts; remove unused tags.')
  );
  checks.push(
    check('performance', 'lazy-images', 'Off-screen images use lazy loading', 1,
      home.imageCount <= 3 ? 1 : ratio(home.lazyImages, home.imageCount - 1), `${home.lazyImages}/${home.imageCount} lazy`,
      'Add loading="lazy" to images below the fold.')
  );
  if (psi?.status === 'ok') {
    checks.push(
      check('performance', 'psi', 'PageSpeed Insights mobile performance', 3, psi.performanceScore / 100,
        `${psi.performanceScore}/100`, 'Follow the PageSpeed Insights opportunities for LCP, CLS and TBT.')
    );
  }

  // ---------- Accessibility ----------
  const imgTotal = pages.reduce((s, p) => s + (p.imageCount || 0), 0);
  const imgMissing = pages.reduce((s, p) => s + (p.imagesMissingAlt || 0), 0);
  checks.push(
    check('accessibility', 'img-alt', 'Images have alt text', 3, ratio(imgTotal - imgMissing, imgTotal),
      `${imgMissing} of ${imgTotal} missing`, 'Add descriptive alt text to meaningful images (alt="" for decorative ones).')
  );
  checks.push(
    check('accessibility', 'lang', '<html> declares a language', 2, home.lang ? 1 : 0, home.lang || 'missing',
      'Add a lang attribute, e.g. <html lang="en">, so screen readers pronounce content correctly.')
  );
  checks.push(
    check('accessibility', 'viewport', 'Mobile viewport is configured', 2, home.hasViewport ? 1 : 0, home.hasViewport ? 'yes' : 'missing',
      'Add <meta name="viewport" content="width=device-width, initial-scale=1">.')
  );
  const linkTotal = pages.reduce((s, p) => s + (p.linkCount || 0), 0);
  const emptyLinks = pages.reduce((s, p) => s + (p.emptyLinks || 0), 0);
  checks.push(
    check('accessibility', 'link-text', 'Links have discernible text', 1, ratio(linkTotal - emptyLinks, linkTotal),
      `${emptyLinks} empty links`, 'Give icon-only links an aria-label or visible text.')
  );
  const inputTotal = pages.reduce((s, p) => s + (p.inputCount || 0), 0);
  const unlabeled = pages.reduce((s, p) => s + (p.unlabeledInputs || 0), 0);
  checks.push(
    check('accessibility', 'form-labels', 'Form fields have labels', 1, ratio(inputTotal - unlabeled, inputTotal),
      `${unlabeled} of ${inputTotal} unlabeled`, 'Associate every input with a <label> or aria-label.')
  );
  const skipped = pages.reduce((s, p) => s + (p.skippedHeadingLevels || 0), 0);
  checks.push(
    check('accessibility', 'heading-order', 'Headings follow a logical order', 1, skipped === 0 ? 1 : skipped <= 2 ? 0.5 : 0,
      `${skipped} skipped levels`, 'Do not skip heading levels (e.g. H2 straight to H4).')
  );

  // ---------- Technical ----------
  checks.push(
    check('technical', 'https', 'Site is served over HTTPS', 3, crawl.https ? 1 : 0, crawl.https ? 'https' : 'http only',
      'Install a TLS certificate and redirect all HTTP traffic to HTTPS.')
  );
  checks.push(
    check('technical', 'status', 'Homepage returns HTTP 200', 3, home.status === 200 ? 1 : home.status < 400 ? 0.7 : 0,
      `HTTP ${home.status}`, 'Make sure the homepage answers 200 without extra redirects.')
  );
  const sample = crawl.linkSample;
  const okLinks = sample.filter((l) => l.ok).length;
  checks.push(
    check('technical', 'internal-links', 'Sampled internal links work', 2, ratio(okLinks, sample.length),
      `${okLinks}/${sample.length} OK`, 'Fix or redirect broken internal links (4xx/5xx).')
  );
  checks.push(
    check('technical', 'hsts', 'HSTS header is set', 1, !crawl.https ? 0 : home.hsts ? 1 : 0, home.hsts ? 'yes' : 'no',
      'Send Strict-Transport-Security to force HTTPS on repeat visits.')
  );
  const mixed = pages.reduce((s, p) => s + (p.mixedContent || 0), 0);
  checks.push(
    check('technical', 'mixed-content', 'No mixed (http://) content on HTTPS pages', 1, mixed === 0 ? 1 : 0, `${mixed} insecure resources`,
      'Load all scripts, styles and images over https://.')
  );
  const invalidLd = pages.reduce((s, p) => s + (p.structuredData?.invalidBlocks || 0), 0);
  checks.push(
    check('technical', 'jsonld-valid', 'Structured data blocks are valid JSON', 1, invalidLd === 0 ? 1 : 0, `${invalidLd} invalid`,
      'Fix JSON syntax errors in your ld+json scripts.')
  );

  // ---------- Aggregate ----------
  const categories = {};
  for (const cat of Object.keys(CATEGORY_WEIGHTS)) {
    const list = checks.filter((c) => c.category === cat);
    const total = list.reduce((s, c) => s + c.weight, 0);
    const got = list.reduce((s, c) => s + c.weight * c.score, 0);
    categories[cat] = { score: Math.round((100 * got) / total), passed: list.filter((c) => c.score === 1).length, total: list.length };
  }
  const overallScore = Math.round(
    Object.entries(CATEGORY_WEIGHTS).reduce((s, [cat, w]) => s + w * categories[cat].score, 0)
  );

  const issues = checks
    .filter((c) => c.score < 1)
    .map((c) => {
      const impact = c.weight * (1 - c.score);
      return {
        id: c.id,
        category: c.category,
        severity: impact >= 2 ? 'high' : impact >= 1 ? 'medium' : 'low',
        title: c.title,
        found: c.value,
        recommendation: c.recommendation,
      };
    })
    .sort((a, b) => ['high', 'medium', 'low'].indexOf(a.severity) - ['high', 'medium', 'low'].indexOf(b.severity));

  return { overallScore, grade: gradeFor(overallScore), categories, checks, issues };
}

export function gradeFor(score) {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 50) return 'D';
  return 'F';
}
