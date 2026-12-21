/**
 * Single source of truth for plan limits. Every server-side check reads from here.
 * Intervals are in minutes.
 */
export const INTERVALS = [15, 60, 360, 1440];

export const PLANS = {
  free: {
    id: 'free',
    name: 'Free',
    priceLabel: '₹0',
    maxSites: 1,
    minIntervalMin: 1440,
    ai: false,
    priority: 'normal',
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    priceLabel: '₹1,599/mo',
    maxSites: 10,
    minIntervalMin: 60,
    ai: true,
    priority: 'normal',
  },
  business: {
    id: 'business',
    name: 'Business',
    priceLabel: '₹6,599/mo',
    maxSites: Infinity,
    minIntervalMin: 15,
    ai: true,
    priority: 'high',
  },
};

export function getPlan(planId) {
  return PLANS[planId] || PLANS.free;
}

export function allowedIntervals(planId) {
  const { minIntervalMin } = getPlan(planId);
  return INTERVALS.filter((i) => i >= minIntervalMin);
}

/** Serializable view for the API (Infinity is not JSON). */
export function publicPlans() {
  return Object.values(PLANS).map((p) => ({
    ...p,
    maxSites: Number.isFinite(p.maxSites) ? p.maxSites : null,
    allowedIntervals: allowedIntervals(p.id),
  }));
}
