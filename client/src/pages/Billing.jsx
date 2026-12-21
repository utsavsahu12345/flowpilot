import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { post } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Alert, Badge, Button, Card, PageHeader } from '../components/ui.jsx';
import { formatDateTime, intervalLabel } from '../lib/format.js';

const FEATURES = {
  free: ['1 website', 'Daily audits', 'Full audit report', 'Run history'],
  pro: ['10 websites', 'Hourly audits', 'AI suggestions after every audit', 'Run history'],
  business: ['Unlimited websites', 'Audits every 15 minutes', 'AI suggestions', 'Priority in the job queue'],
};

export default function Billing() {
  const { user, plans, refreshUser } = useAuth();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [banner, setBanner] = useState(() => {
    const status = params.get('checkout');
    if (status === 'cancelled') return { tone: 'warning', text: 'Checkout was cancelled. You have not been charged.' };
    if (status === 'success') return { tone: 'info', text: 'Payment received. Activating your plan…' };
    return null;
  });
  const synced = useRef(false);

  const checkout = useMutation({
    mutationFn: (plan) => post('/billing/checkout', { plan }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const portal = useMutation({
    mutationFn: () => post('/billing/portal'),
    onSuccess: ({ url }) => window.location.assign(url),
  });

  // Returning from Stripe Checkout. The webhook is the source of truth; this sync is a
  // fallback so the plan updates instantly even if the webhook is a few seconds behind.
  useEffect(() => {
    const status = params.get('checkout');
    if (!status || synced.current) return;
    synced.current = true;
    if (status === 'success') {
      const sessionId = params.get('session_id');
      (sessionId ? post('/billing/sync-session', { sessionId }) : Promise.resolve())
        .catch(() => null)
        .then(() => refreshUser())
        .then((u) => {
          qc.invalidateQueries({ queryKey: ['websites'] });
          setBanner({ tone: 'success', text: `You're on the ${u.plan.toUpperCase()} plan. Thanks!` });
        });
    }
    setParams({}, { replace: true });
  }, [params, setParams, refreshUser, qc]);

  const sub = user.subscription;
  const hasPaidSub = sub && ['active', 'trialing', 'past_due'].includes(sub.status);
  const welcome = params.get('welcome');

  return (
    <div>
      <PageHeader
        title="Billing & plan"
        subtitle="Payments run in Stripe test mode. No real money is charged."
        actions={
          user.subscription && (
            <Button variant="secondary" onClick={() => portal.mutate()} loading={portal.isPending}>
              Manage billing
            </Button>
          )
        }
      />
      {welcome && !banner && (
        <Alert tone="success" className="mb-4">
          Welcome to FlowPilot! You're on the Free plan. Pick a plan below or go straight to adding a website.
        </Alert>
      )}
      {banner && (
        <Alert tone={banner.tone} className="mb-4">
          {banner.text}
        </Alert>
      )}
      {(checkout.error || portal.error) && (
        <Alert tone="error" className="mb-4">
          {(checkout.error || portal.error).message}
        </Alert>
      )}
      {sub?.status === 'past_due' && (
        <Alert tone="warning" className="mb-4">
          Your last payment failed. Stripe is retrying; update your card in "Manage billing" to keep your plan.
        </Alert>
      )}

      <Card className="mb-6 flex flex-col gap-2 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm text-slate-500">Current plan</p>
          <p className="text-xl font-semibold capitalize">{user.plan}</p>
        </div>
        {sub && (
          <div className="text-sm text-slate-600 sm:text-right">
            <Badge tone={sub.status === 'active' ? 'green' : sub.status === 'past_due' ? 'amber' : 'slate'}>{sub.status}</Badge>
            {sub.currentPeriodEnd && (
              <p className="mt-1">
                {sub.cancelAtPeriodEnd ? 'Cancels on' : 'Renews on'} {formatDateTime(sub.currentPeriodEnd)}
              </p>
            )}
          </div>
        )}
      </Card>

      <div className="grid gap-4 md:grid-cols-3">
        {plans.map((p) => {
          const current = p.id === user.plan;
          return (
            <Card key={p.id} className={`flex flex-col p-6 ${current ? 'ring-2 ring-indigo-500' : ''}`}>
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">{p.name}</h2>
                {current && <Badge tone="indigo">Current</Badge>}
              </div>
              <p className="mt-2 text-3xl font-bold">{p.priceLabel}</p>
              <ul className="mt-4 flex-1 space-y-2 text-sm text-slate-600">
                {FEATURES[p.id].map((f) => (
                  <li key={f} className="flex gap-2">
                    <span className="text-emerald-600" aria-hidden="true">✓</span>
                    {f}
                  </li>
                ))}
                <li className="text-xs text-slate-400">Shortest schedule: {intervalLabel(p.minIntervalMin).toLowerCase()}</li>
              </ul>
              <div className="mt-6">
                {current ? (
                  <Button variant="secondary" className="w-full" disabled>
                    Your plan
                  </Button>
                ) : p.id === 'free' ? (
                  <Button variant="secondary" className="w-full" disabled={!hasPaidSub} onClick={() => portal.mutate()}>
                    {hasPaidSub ? 'Downgrade via Manage billing' : '—'}
                  </Button>
                ) : hasPaidSub ? (
                  <Button className="w-full" onClick={() => portal.mutate()} loading={portal.isPending}>
                    Switch in Manage billing
                  </Button>
                ) : (
                  <Button className="w-full" onClick={() => checkout.mutate(p.id)} loading={checkout.isPending && checkout.variables === p.id}>
                    Upgrade to {p.name}
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Card className="mt-6 p-5 text-sm text-slate-600">
        <p className="font-medium text-slate-800">Stripe test payment details</p>
        <p className="mt-1">
          Card <code className="rounded bg-slate-100 px-1">4242 4242 4242 4242</code>, any future expiry, any CVC, any postcode. To simulate a failed
          payment use <code className="rounded bg-slate-100 px-1">4000 0000 0000 0341</code> (attaches, then fails when charged).
        </p>
        <p className="mt-2 text-xs text-slate-500">
          Downgrade rule: if your new plan allows fewer sites, your most recently added sites stay active and the rest are paused (never deleted). They
          resume automatically when you upgrade again.
        </p>
      </Card>
    </div>
  );
}
