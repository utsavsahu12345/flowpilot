import axios from 'axios';
import { env } from '../../config/env.js';

/** Optional Core Web Vitals via PageSpeed Insights. Without a key it is skipped (mocked out). */
export async function runPageSpeed(url) {
  if (!env.PSI_API_KEY) return { status: 'skipped', reason: 'PSI_API_KEY not configured' };
  try {
    const { data } = await axios.get('https://www.googleapis.com/pagespeedonline/v5/runPagespeed', {
      params: { url, key: env.PSI_API_KEY, strategy: 'mobile', category: 'performance' },
      timeout: 60000,
    });
    const lh = data.lighthouseResult;
    const a = lh?.audits || {};
    return {
      status: 'ok',
      performanceScore: Math.round((lh?.categories?.performance?.score ?? 0) * 100),
      lcpMs: Math.round(a['largest-contentful-paint']?.numericValue ?? 0),
      cls: Number((a['cumulative-layout-shift']?.numericValue ?? 0).toFixed(3)),
      tbtMs: Math.round(a['total-blocking-time']?.numericValue ?? 0),
      fcpMs: Math.round(a['first-contentful-paint']?.numericValue ?? 0),
    };
  } catch (err) {
    // PSI is best-effort and never fails the audit.
    return { status: 'error', reason: err.response?.data?.error?.message || err.message };
  }
}
