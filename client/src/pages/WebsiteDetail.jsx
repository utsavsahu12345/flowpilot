import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { get } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { keys, useDeleteWebsite, useRunNow, useToggleWebsite, useUpdateWebsite } from '../hooks/useWebsites.js';
import WebsiteFormModal from '../components/WebsiteFormModal.jsx';
import RunReport from '../components/RunReport.jsx';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Modal, PageHeader, RunStatusBadge, Skeleton } from '../components/ui.jsx';
import { formatDateTime, intervalLabel, timeAgo } from '../lib/format.js';
import { healthOf, ScoreValue, StatusBadge } from '../components/health.jsx';
import { SiteAvatar } from './Websites.jsx';

const inFlight = (s) => s === 'queued' || s === 'running';

export default function WebsiteDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, plans } = useAuth();
  const plan = plans.find((p) => p.id === user.plan);
  const [selectedId, setSelectedId] = useState(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState(null);

  const site = useQuery({ queryKey: keys.website(id), queryFn: () => get(`/websites/${id}`).then((d) => d.website) });
  const runs = useQuery({
    queryKey: keys.runs(id),
    queryFn: () => get(`/websites/${id}/runs?limit=30`).then((d) => d.runs),
    refetchInterval: (q) => (q.state.data?.some((r) => inFlight(r.status) || r.aiStatus === 'pending' || r.aiStatus === 'running') ? 4000 : 30000),
  });
  const activeRunId = selectedId || runs.data?.[0]?.id;
  const run = useQuery({
    queryKey: keys.run(activeRunId),
    enabled: Boolean(activeRunId),
    queryFn: () => get(`/runs/${activeRunId}`).then((d) => d.run),
    refetchInterval: (q) => {
      const r = q.state.data;
      return r && (inFlight(r.status) || r.aiStatus === 'pending' || r.aiStatus === 'running') ? 3000 : false;
    },
  });

  const runNow = useRunNow(id);
  const update = useUpdateWebsite();
  const toggle = useToggleWebsite();
  const remove = useDeleteWebsite();

  if (site.isPending) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-96" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (site.error) {
    return site.error.status === 404 ? (
      <EmptyState icon="🔍" title="Website not found" action={<Link to="/websites"><Button variant="secondary">Back to websites</Button></Link>} />
    ) : (
      <ErrorState error={site.error} onRetry={site.refetch} />
    );
  }

  const w = site.data;
  const paused = w.status === 'paused';

  return (
    <div>
      <Link to="/websites" className="mb-3 inline-block text-sm text-slate-500 hover:text-slate-700">
        ← All websites
      </Link>
      <PageHeader
        title={
          <span className="flex min-w-0 items-center gap-3">
            <SiteAvatar host={w.host} />
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="min-w-0 break-all">{w.name}</span>
              <StatusBadge {...healthOf(w)} />
            </span>
          </span>
        }
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:pl-[52px]">
            <a href={w.url} target="_blank" rel="noreferrer noopener" className="min-w-0 break-all text-indigo-600 hover:underline">
              {w.url}
            </a>
            <span>· {intervalLabel(w.intervalMin)}</span>
            {paused ? <Badge tone="amber">paused{w.pausedReason === 'plan_limit' ? ' · plan limit' : ''}</Badge> : <span>· next audit {timeAgo(w.nextRunAt)}</span>}
          </span>
        }
        actions={
          <>
            <Button
              onClick={() =>
                runNow.mutate(undefined, {
                  onSuccess: (d) => {
                    setSelectedId(d.run.id);
                    setMessage({ tone: 'info', text: d.created ? 'Audit queued. A background worker will pick it up in a few seconds.' : 'An audit is already queued or running.' });
                  },
                  onError: (e) => setMessage({ tone: 'error', text: e.message }),
                })
              }
              loading={runNow.isPending}
              disabled={paused}
            >
              Run audit now
            </Button>
            <Button
              variant="secondary"
              onClick={() =>
                toggle.mutate(
                  { id: w.id, active: paused },
                  { onError: (e) => setMessage({ tone: 'error', text: e.message }), onSuccess: () => site.refetch() }
                )
              }
              loading={toggle.isPending}
            >
              {paused ? 'Resume' : 'Pause'}
            </Button>
            <Button variant="secondary" onClick={() => { update.reset(); setEditing(true); }}>
              Edit
            </Button>
            <Button variant="ghost" className="text-rose-600" onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
          </>
        }
      />
      {message && (
        <Alert tone={message.tone} className="mb-4">
          {message.text}
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <aside>
          <h2 className="mb-2 text-sm font-semibold text-slate-700">Run history</h2>
          {runs.isPending ? (
            <div className="space-y-2">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : runs.error ? (
            <ErrorState error={runs.error} onRetry={runs.refetch} title="Could not load runs" />
          ) : runs.data.length === 0 ? (
            <Card className="p-4 text-sm text-slate-500">
              No runs yet. {paused ? 'Resume the site to schedule audits.' : 'The first audit starts within a minute, or click "Run audit now".'}
            </Card>
          ) : (
            <ul className="flex gap-2 overflow-x-auto pb-2 lg:block lg:space-y-2 lg:overflow-visible lg:pb-0">
              {runs.data.map((r) => (
                <li key={r.id} className="shrink-0">
                  <button
                    onClick={() => setSelectedId(r.id)}
                    className={`flex w-56 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left lg:w-full ${r.id === activeRunId ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-800">{formatDateTime(r.createdAt)}</p>
                      <p className="text-xs text-slate-500">
                        {r.trigger === 'manual' ? 'manual' : 'scheduled'}
                        {r.attempts > 1 ? ` · ${r.attempts} attempts` : ''}
                      </p>
                    </div>
                    {r.status === 'succeeded' ? <ScoreValue score={r.score} /> : <RunStatusBadge status={r.status} />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <section aria-live="polite">
          {!activeRunId ? (
            <EmptyState icon="📋" title="No report yet" description="Reports and AI suggestions appear here after the first audit finishes." />
          ) : run.isPending ? (
            <Skeleton className="h-64 w-full" />
          ) : run.error ? (
            <ErrorState error={run.error} onRetry={run.refetch} />
          ) : (
            <RunReport run={run.data} plan={plan} />
          )}
        </section>
      </div>

      {editing && (
        <WebsiteFormModal
          open
          initial={w}
          onClose={() => setEditing(false)}
          pending={update.isPending}
          error={update.error}
          onSubmit={(body) => update.mutate({ id: w.id, ...body }, { onSuccess: () => setEditing(false) })}
        />
      )}
      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete website?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate(w.id, { onSuccess: () => navigate('/websites') })}>
              Delete
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          This removes <strong>{w.host}</strong> and its run history. This cannot be undone.
        </p>
        {remove.error && <Alert tone="error" className="mt-3">{remove.error.message}</Alert>}
      </Modal>
    </div>
  );
}
