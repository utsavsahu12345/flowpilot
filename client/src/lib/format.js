export const INTERVAL_LABELS = { 15: 'Every 15 minutes', 60: 'Hourly', 360: 'Every 6 hours', 1440: 'Daily' };

export const intervalLabel = (min) => INTERVAL_LABELS[min] || `Every ${min} min`;

export function timeAgo(date) {
  if (!date) return '—';
  const diff = (Date.now() - new Date(date).getTime()) / 1000;
  const future = diff < 0;
  const s = Math.abs(diff);
  const fmt = (n, unit) => `${Math.round(n)} ${unit}${Math.round(n) === 1 ? '' : 's'}`;
  let out;
  if (s < 45) out = 'a few seconds';
  else if (s < 3600) out = fmt(s / 60, 'minute');
  else if (s < 86400) out = fmt(s / 3600, 'hour');
  else out = fmt(s / 86400, 'day');
  return future ? `in ${out}` : `${out} ago`;
}

export const formatDateTime = (d) =>
  d ? new Date(d).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';

export function scoreColor(score) {
  if (score == null) return 'text-slate-400';
  if (score >= 90) return 'text-emerald-600';
  if (score >= 70) return 'text-amber-600';
  return 'text-rose-600';
}

export function scoreStroke(score) {
  if (score >= 90) return '#059669';
  if (score >= 70) return '#d97706';
  return '#e11d48';
}
