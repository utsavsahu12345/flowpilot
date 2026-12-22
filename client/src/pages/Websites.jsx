import { useState } from 'react';
import { Link } from 'react-router';
import { ExternalLink, Plus } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useCreateWebsite, useToggleWebsite, useWebsites } from '../hooks/useWebsites.js';
import WebsiteFormModal from '../components/WebsiteFormModal.jsx';
import { healthOf, needsAttention, ScoreValue, StatusBadge } from '../components/health.jsx';
import { Alert, Button, EmptyState, ErrorState, PageHeader, Skeleton, Spinner, Toggle } from '../components/ui.jsx';
import { intervalLabel, timeAgo } from '../lib/format.js';

function StatTile({ label, value, detail, loading }) {
  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm sm:px-5 sm:py-4">
      <p className="truncate text-xs text-slate-500 sm:text-sm">{label}</p>
      {loading ? (
        <Skeleton className="mt-2 h-8 w-16" />
      ) : (
        <p className="mt-1 truncate text-2xl leading-8 font-semibold tracking-tight text-slate-900 sm:text-[28px] sm:leading-9">{value}</p>
      )}
      <p className="mt-0.5 truncate text-xs text-slate-500">{detail}</p>
    </div>
  );
}

function KpiRow({ sites, plan, loading }) {
  const list = sites || [];
  const active = list.filter((s) => s.status === 'active');
  const scored = list.filter((s) => s.lastScore != null && s.lastRunStatus !== 'failed');
  const avg = scored.length ? Math.round(scored.reduce((sum, s) => sum + s.lastScore, 0) / scored.length) : null;
  const attention = list.filter(needsAttention).length;
  const next = active.filter((s) => s.nextRunAt).sort((a, b) => new Date(a.nextRunAt) - new Date(b.nextRunAt))[0];
  const nextLabel = next ? (new Date(next.nextRunAt) <= new Date() ? 'Due now' : timeAgo(next.nextRunAt).replace(/^in /, '').replace(/minutes?/, 'min').replace(/hours?/, 'h')) : '—';
  return (
    <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      <StatTile
        loading={loading}
        label="Active websites"
        value={plan?.maxSites == null ? active.length : `${active.length} / ${plan.maxSites}`}
        detail={`${list.length - active.length} paused · ${plan?.name} plan`}
      />
      <StatTile loading={loading} label="Average score" value={avg ?? '—'} detail={scored.length ? `Across ${scored.length} audited site${scored.length > 1 ? 's' : ''}` : 'No audits yet'} />
      <StatTile loading={loading} label="Needs attention" value={attention} detail="Failed or score < 70" />
      <StatTile loading={loading} label="Next audit in" value={nextLabel} detail={next ? next.host : 'No active websites'} />
    </div>
  );
}

export function SiteAvatar({ host }) {
  const letter = (host || '?').replace(/^www\./, '').charAt(0).toUpperCase();
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-sm font-semibold text-slate-600" aria-hidden="true">
      {letter}
    </div>
  );
}

const GRID = 'lg:grid lg:grid-cols-[minmax(0,1fr)_8.5rem_7.5rem_10.5rem_5.5rem_2.75rem] lg:items-center lg:gap-6';

function WebsiteRow({ site, onToggle }) {
  const paused = site.status === 'paused';
  const health = healthOf(site);
  if (site.pending) {
    return (
      <li className="flex items-center gap-4 px-5 py-4 opacity-70">
        <SiteAvatar host={site.host} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-slate-900">{site.host}</p>
          <p className="flex items-center gap-1.5 text-sm text-slate-500">
            <Spinner className="h-3.5 w-3.5" /> Checking that the site is live…
          </p>
        </div>
      </li>
    );
  }
  return (
    <li className={`group relative px-4 py-4 transition hover:bg-slate-50/80 sm:px-5 ${GRID}`}>
      <div className="flex min-w-0 items-center gap-4">
        <SiteAvatar host={site.host} />
        <div className="min-w-0">
          <Link to={`/websites/${site.id}`} className="block truncate font-medium text-slate-900 after:absolute after:inset-0 hover:text-indigo-600">
            {site.name}
          </Link>
          <a
            href={site.url}
            target="_blank"
            rel="noreferrer noopener"
            className="relative z-10 inline-flex max-w-full items-center gap-1 truncate text-sm text-slate-500 hover:text-slate-700"
          >
            <span className="truncate">{site.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span>
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
          </a>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 pl-14 lg:contents">
        <div className="text-sm lg:block">
          <p className="text-slate-700">{intervalLabel(site.intervalMin)}</p>
          <p className="text-xs text-slate-500">{paused ? 'Not scheduled' : `Next ${timeAgo(site.nextRunAt)}`}</p>
        </div>
        <div className="text-sm">
          <p className="text-slate-700">{site.lastRunAt ? timeAgo(site.lastRunAt) : 'Never'}</p>
          <p className="text-xs text-slate-500">Last audit</p>
        </div>
        <div>
          <StatusBadge tone={health.tone} label={health.label} />
        </div>
        <div>
          <ScoreValue score={site.lastRunStatus === 'failed' ? null : site.lastScore} />
        </div>
        <div className="relative z-10 ml-auto flex items-center gap-3 lg:ml-0">
          <Toggle checked={!paused} disabled={site.toggling} onChange={(v) => onToggle(site, v)} label={`${paused ? 'Resume' : 'Pause'} ${site.name}`} />
        </div>
      </div>
    </li>
  );
}

export default function Websites() {
  const { user, plans } = useAuth();
  const plan = plans.find((p) => p.id === user.plan);
  const { data: sites, isPending, error, refetch } = useWebsites();
  const create = useCreateWebsite();
  const toggle = useToggleWebsite();
  const [showAdd, setShowAdd] = useState(false);
  const [notice, setNotice] = useState(null);

  const activeCount = sites?.filter((s) => s.status === 'active').length ?? 0;
  const atLimit = plan?.maxSites != null && activeCount >= plan.maxSites;

  function openAdd() {
    create.reset();
    setShowAdd(true);
  }

  function onCreate(body) {
    create.mutate(body, {
      onSuccess: (data) => {
        setShowAdd(false);
        setNotice({ tone: data.warning ? 'warning' : 'success', text: data.warning || `Added ${data.website.host}. The first audit starts within a minute.` });
      },
    });
  }

  function onToggle(site, active) {
    setNotice(null);
    toggle.mutate({ id: site.id, active }, { onError: (err) => setNotice({ tone: 'error', text: err.message }) });
  }

  return (
    <div>
      <PageHeader
        title="Websites"
        subtitle="Every website is audited on its schedule by a background job. Open one to see its report and AI suggestions."
        actions={
          <Button onClick={openAdd} disabled={atLimit} title={atLimit ? 'Plan limit reached' : undefined}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Add website
          </Button>
        }
      />

      {!error && (sites?.length > 0 || isPending) && <KpiRow sites={sites} plan={plan} loading={isPending} />}

      {atLimit && (
        <Alert tone="info" className="mb-4">
          You are using all {plan.maxSites} active website{plan.maxSites > 1 ? 's' : ''} on the {plan.name} plan.{' '}
          <Link to="/billing" className="font-medium underline">
            Upgrade
          </Link>{' '}
          or pause a website to add another.
        </Alert>
      )}
      {notice && (
        <Alert tone={notice.tone} className="mb-4">
          {notice.text}
        </Alert>
      )}

      {isPending ? (
        <div className="card divide-y divide-slate-100" aria-busy="true" aria-label="Loading websites">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-4 px-5 py-4">
              <Skeleton className="h-10 w-10 rounded-lg" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-3 w-64" />
              </div>
              <Skeleton className="hidden h-6 w-24 rounded-full sm:block" />
            </div>
          ))}
        </div>
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} title="Could not load your websites" />
      ) : sites.length === 0 ? (
        <EmptyState
          icon="🌐"
          title="Add your first website"
          description="Enter a real, live website. We verify it exists, audit it on a schedule, and tell you exactly what to improve."
          action={
            <Button onClick={openAdd}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Add website
            </Button>
          }
        />
      ) : (
        <div className="card overflow-hidden">
          <div className={`hidden border-b border-slate-200 bg-slate-50/70 px-5 py-2.5 text-xs font-medium text-slate-500 ${GRID}`}>
            <span>Website</span>
            <span>Schedule</span>
            <span>Last audit</span>
            <span>Health</span>
            <span>Score</span>
            <span className="sr-only">Active</span>
          </div>
          <ul className="divide-y divide-slate-100">
            {sites.map((s) => (
              <WebsiteRow key={s.id} site={s} onToggle={onToggle} />
            ))}
          </ul>
        </div>
      )}

      {showAdd && <WebsiteFormModal open onClose={() => setShowAdd(false)} onSubmit={onCreate} pending={create.isPending} error={create.error} />}
    </div>
  );
}
