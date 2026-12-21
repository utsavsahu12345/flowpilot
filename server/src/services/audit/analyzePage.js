import * as cheerio from 'cheerio';

function collectJsonLdTypes($) {
  const types = new Set();
  let invalid = 0;
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(visit);
    const t = node['@type'];
    if (t) (Array.isArray(t) ? t : [t]).forEach((x) => types.add(String(x)));
    if (node['@graph']) visit(node['@graph']);
  };
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      visit(JSON.parse($(el).contents().text()));
    } catch {
      invalid += 1;
    }
  });
  $('[itemtype]').each((_, el) => {
    const it = $(el).attr('itemtype') || '';
    const name = it.split('/').pop();
    if (name) types.add(name);
  });
  return { types: [...types], invalidBlocks: invalid };
}

/** Extracts the on-page facts the scoring needs. Pure function of the HTML + response meta. */
export function analyzePage(page) {
  const $ = cheerio.load(page.html || '');
  const title = $('head > title').first().text().trim() || $('title').first().text().trim();
  const metaDescription = ($('meta[name="description" i]').attr('content') || '').trim();

  const headings = [];
  $('h1, h2, h3, h4, h5, h6').each((_, el) => headings.push(Number(el.tagName.slice(1))));
  let skippedLevels = 0;
  for (let i = 1; i < headings.length; i += 1) {
    if (headings[i] > headings[i - 1] + 1) skippedLevels += 1;
  }

  const images = $('img');
  let missingAlt = 0;
  let lazy = 0;
  images.each((_, el) => {
    const alt = $(el).attr('alt');
    const decorative = $(el).attr('role') === 'presentation' || $(el).attr('aria-hidden') === 'true';
    if (alt === undefined && !decorative) missingAlt += 1;
    if ($(el).attr('loading') === 'lazy') lazy += 1;
  });

  let emptyLinks = 0;
  const anchors = $('a[href]');
  anchors.each((_, el) => {
    const text = $(el).text().trim();
    const label = $(el).attr('aria-label') || $(el).attr('title') || $(el).find('img[alt]').attr('alt');
    if (!text && !label) emptyLinks += 1;
  });

  let unlabeledInputs = 0;
  const inputs = $('input:not([type="hidden"]):not([type="submit"]):not([type="button"]), select, textarea');
  inputs.each((_, el) => {
    const id = $(el).attr('id');
    const labelled =
      $(el).attr('aria-label') ||
      $(el).attr('aria-labelledby') ||
      $(el).attr('title') ||
      (id && $(`label[for="${id}"]`).length) ||
      $(el).parents('label').length;
    if (!labelled) unlabeledInputs += 1;
  });

  const isHttps = page.url.startsWith('https://');
  let mixedContent = 0;
  if (isHttps) {
    $('script[src], link[rel="stylesheet"][href], img[src], iframe[src]').each((_, el) => {
      const src = $(el).attr('src') || $(el).attr('href') || '';
      if (src.startsWith('http://')) mixedContent += 1;
    });
  }

  const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
  const headers = page.headers || {};

  return {
    url: page.url,
    status: page.status,
    elapsedMs: page.elapsedMs,
    bytes: page.bytes,
    title,
    titleLength: title.length,
    metaDescription,
    metaDescriptionLength: metaDescription.length,
    h1Count: $('h1').length,
    headingCount: headings.length,
    skippedHeadingLevels: skippedLevels,
    imageCount: images.length,
    imagesMissingAlt: missingAlt,
    lazyImages: lazy,
    linkCount: anchors.length,
    emptyLinks,
    inputCount: inputs.length,
    unlabeledInputs,
    lang: ($('html').attr('lang') || '').trim(),
    hasViewport: $('meta[name="viewport" i]').length > 0,
    canonical: $('link[rel="canonical"]').attr('href') || null,
    noindex: /noindex/i.test($('meta[name="robots" i]').attr('content') || ''),
    structuredData: collectJsonLdTypes($),
    scriptCount: $('script[src]').length,
    stylesheetCount: $('link[rel="stylesheet"]').length,
    wordCount: bodyText ? bodyText.split(' ').length : 0,
    mixedContent,
    compression: String(headers['content-encoding'] || '') || null,
    cacheControl: String(headers['cache-control'] || '') || null,
    hsts: Boolean(headers['strict-transport-security']),
  };
}
