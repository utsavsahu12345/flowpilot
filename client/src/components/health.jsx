import { CircleCheck, CircleDashed, CircleX, Clock, PauseCircle, TriangleAlert } from 'lucide-react';

// Status colors are reserved for state and always ship with an icon + label (never color alone).
// Label text stays in ink; only the icon carries the status hue.
const STATUS = {
  good: { icon: CircleCheck, color: 'text-[#0aac23]', bg: 'bg-emerald-50 ring-emerald-100' },
  warning: { icon: TriangleAlert, color: 'text-[#d99300]', bg: 'bg-amber-50 ring-amber-100' },
  critical: { icon: CircleX, color: 'text-[#dc3c3d]', bg: 'bg-rose-50 ring-rose-100' },
  neutral: { icon: Clock, color: 'text-slate-400', bg: 'bg-slate-50 ring-slate-200' },
  paused: { icon: PauseCircle, color: 'text-slate-400', bg: 'bg-slate-50 ring-slate-200' },
  running: { icon: CircleDashed, color: 'text-indigo-500', bg: 'bg-indigo-50 ring-indigo-100' },
};

export function healthOf(site) {
  if (site.status === 'paused') return { tone: 'paused', label: site.pausedReason === 'plan_limit' ? 'Paused · plan limit' : 'Paused' };
  if (site.lastRunStatus === 'failed') return { tone: 'critical', label: 'Audit failed' };
  if (site.lastScore == null) return { tone: 'neutral', label: 'Awaiting first audit' };
  if (site.lastScore >= 90) return { tone: 'good', label: 'Healthy' };
  if (site.lastScore >= 70) return { tone: 'warning', label: 'Needs work' };
  return { tone: 'critical', label: 'Poor' };
}

export const needsAttention = (site) => site.status === 'active' && (site.lastRunStatus === 'failed' || (site.lastScore != null && site.lastScore < 70));

export function StatusBadge({ tone, label, className = '' }) {
  const s = STATUS[tone] || STATUS.neutral;
  const Icon = s.icon;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap text-slate-700 ring-1 ring-inset ${s.bg} ${className}`}>
      <Icon className={`h-3.5 w-3.5 ${s.color}`} aria-hidden="true" strokeWidth={2.25} />
      {label}
    </span>
  );
}

export function scoreTone(score) {
  if (score == null) return 'neutral';
  if (score >= 90) return 'good';
  if (score >= 70) return 'warning';
  return 'critical';
}

/** Score in ink, with a status icon beside it so meaning never rests on color. */
export function ScoreValue({ score, size = 'md' }) {
  const s = STATUS[scoreTone(score)];
  const Icon = s.icon;
  const big = size === 'lg';
  return (
    <span className="inline-flex items-center gap-1.5">
      {score != null && <Icon className={`${big ? 'h-5 w-5' : 'h-4 w-4'} ${s.color}`} aria-hidden="true" strokeWidth={2.25} />}
      <span className={`${big ? 'text-2xl' : 'text-base'} font-semibold text-slate-900`}>{score ?? '—'}</span>
      {score != null && <span className="text-xs text-slate-400">/100</span>}
    </span>
  );
}
