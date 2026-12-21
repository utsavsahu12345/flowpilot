import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../context/AuthContext.jsx';
import { useCreateWebsite, useToggleWebsite, useWebsites } from '../hooks/useWebsites.js';
import WebsiteFormModal from '../components/WebsiteFormModal.jsx';
import { Alert, Badge, Button, EmptyState, ErrorState, PageHeader, RunStatusBadge, Skeleton, Spinner, Toggle } from '../components/ui.jsx';
import { intervalLabel, scoreColor, timeAgo } from '../lib/format.js';

function UsageBar({ used, max }) {
  if (max == null) return <span className="text-sm text-slate-500">{used} active · unlimited</span>;
  const pct = Math.min(100, (used / max) * 100);
  return (
    <div className="w-40">
      <div className="mb-1 flex justify-between text-xs text-slate-500">
        <span>Active sites</span>
        <span>
          {used}/{max}
        </span>
      </div>
      <div className="h-1.5 rounded-full bg-slate-200">
        <div className={`h-1.5 rounded-full ${pct >= 100 ? 'bg-amber-500' : 'bg-indigo-500'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function WebsiteRow({ site, onToggle, toggleDisabled }) {
  const paused = site.status === 'paused';
  return (
    <li className={`card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between ${site.pending ? 'opacity-60' : ''}`}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {site.pending ? (
            <span className="truncate font-medium">{site.name}</span>
          ) : (
            <Link to={`/websites/${site.id}`} className="truncate font-medium text-slate-900 hover:text-indigo-600">
              {site.name}
            </Link>
          )}
          {site.pending && (
            <Badge tone="blue">
              <Spinner className="h-3 w-3" /> checking site…
            </Badge>
          )}
          {paused && <Badge tone={site.pausedReason === 'plan_limit' ? 'amber' : 'slate'}>{site.pausedReason === 'plan_limit' ? 'paused · plan limit' : 'paused'}</Badge>}
        </div>
        <p className="truncate text-sm text-slate-500">{site.url}</p>
      </div>
      {!site.pending && (
        <div className="flex items-center justify-between gap-4 sm:justify-end sm:gap-6">
          <div className="text-xs text-slate-500 sm:text-right">
            <div>{intervalLabel(site.intervalMin)}</div>
            <div>{site.lastRunAt ? `Last run ${timeAgo(site.lastRunAt)}` : paused ? 'Not scheduled' : `First audit ${timeAgo(site.nextRunAt)}`}</div>
          </div>
          <div className="w-16 text-center">
            {site.lastRunStatus === 'failed' ? (
              <RunStatusBadge status="failed" />
            ) : (
              <span className={`text-2xl font-semibold ${scoreColor(site.lastScore)}`}>{site.lastScore ?? '–'}</span>
            )}
          </div>
          <Toggle checked={!paused} disabled={toggleDisabled} onChange={(v) => onToggle(site, v)} label={`${paused ? 'Resume' : 'Pause'} ${site.name}`} />
        </div>
      )}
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
    toggle.mutate(
      { id: site.id, active },
      { onError: (err) => setNotice({ tone: 'error', text: err.message }) }
    );
  }

  return (
    <div>
      <PageHeader
        title="Websites"
        subtitle="Each site is audited on its schedule by a background job."
        actions={
          <div className="flex items-center gap-4">
            {sites && <UsageBar used={activeCount} max={plan?.maxSites} />}
            <Button
              onClick={() => {
                create.reset();
                setShowAdd(true);
              }}
              disabled={atLimit}
              title={atLimit ? 'Plan limit reached' : undefined}
            >
              + Add website
            </Button>
          </div>
        }
      />

      {atLimit && (
        <Alert tone="info" className="mb-4">
          You are using all {plan.maxSites} active site{plan.maxSites > 1 ? 's' : ''} on the {plan.name} plan.{' '}
          <Link to="/billing" className="font-medium underline">
            Upgrade
          </Link>{' '}
          or pause a site to add another.
        </Alert>
      )}
      {notice && (
        <Alert tone={notice.tone} className="mb-4">
          {notice.text}
        </Alert>
      )}

      {isPending ? (
        <ul className="space-y-3" aria-busy="true" aria-label="Loading websites">
          {[0, 1, 2].map((i) => (
            <li key={i} className="card flex items-center justify-between p-4">
              <div className="space-y-2">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-3 w-64" />
              </div>
              <Skeleton className="h-8 w-24" />
            </li>
          ))}
        </ul>
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} title="Could not load your websites" />
      ) : sites.length === 0 ? (
        <EmptyState
          icon="🌐"
          title="No websites yet"
          description="Add a real, live website. We'll verify it exists, then audit it on a schedule and show what to improve."
          action={<Button onClick={() => setShowAdd(true)}>Add your first website</Button>}
        />
      ) : (
        <ul className="space-y-3">
          {sites.map((s) => (
            <WebsiteRow key={s.id} site={s} onToggle={onToggle} toggleDisabled={s.toggling} />
          ))}
        </ul>
      )}

      {showAdd && (
        <WebsiteFormModal
          open
          onClose={() => setShowAdd(false)}
          onSubmit={onCreate}
          pending={create.isPending}
          error={create.error}
        />
      )}
    </div>
  );
}
