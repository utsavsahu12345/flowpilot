import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { post } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { openSubscriptionCheckout } from '../lib/razorpay.js';
import { Alert, Badge, Button, Card, Modal, PageHeader } from '../components/ui.jsx';
import { formatDateTime, intervalLabel } from '../lib/format.js';

const FEATURES = {
  free: ['1 website', 'Daily audits', 'Full audit report', 'Run history'],
  pro: ['10 websites', 'Hourly audits', 'AI suggestions after every audit', 'Run history'],
  business: ['Unlimited websites', 'Audits every 15 minutes', 'AI suggestions', 'Priority in the job queue'],
};
const PAID = ['authenticated', 'active', 'pending'];

export default function Billing() {
  const { user, plans, refreshUser } = useAuth();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [banner, setBanner] = useState(null);
  const [confirmCancel, setConfirmCancel] = useState(false);

  const afterPlanChange = async (text) => {
    const u = await refreshUser();
    qc.invalidateQueries({ queryKey: ['websites'] });
    setBanner({ tone: 'success', text: text(u) });
  };

  // 1) server creates the subscription, 2) Razorpay Checkout collects payment,
  // 3) server verifies the payment signature and syncs. Webhooks keep it in sync afterwards.
  const checkout = useMutation({
    mutationFn: async (plan) => {
      const session = await post('/billing/checkout', { plan });
      const paid = await openSubscriptionCheckout({ ...session, description: `${plan.toUpperCase()} plan (test mode)` });
      setBanner({ tone: 'info', text: 'Payment received. Activating your plan…' });
      return post('/billing/verify', paid);
    },
    onSuccess: () => afterPlanChange((u) => `You're on the ${u.plan.toUpperCase()} plan. Thanks!`),
    onError: (err) => setBanner(err.dismissed ? { tone: 'warning', text: 'Checkout was closed. You have not been charged.' } : null),
  });
  // Card subscriptions change in place. UPI mandates cannot, so the server answers with a checkout
  // for a replacement subscription; the old one is cancelled once the new one is paid.
  const changePlan = useMutation({
    mutationFn: async (plan) => {
      const res = await post('/billing/change-plan', { plan });
      if (!res.checkout) return res;
      const paid = await openSubscriptionCheckout({ ...res.checkout, description: `Switch to ${plan.toUpperCase()} (test mode)` });
      setBanner({ tone: 'info', text: 'Payment received. Switching your plan…' });
      return post('/billing/verify', paid);
    },
    onSuccess: () => afterPlanChange((u) => `Plan changed to ${u.plan.toUpperCase()}.`),
    onError: (err) => setBanner(err.dismissed ? { tone: 'warning', text: 'Checkout was closed. Your current plan is unchanged.' } : null),
  });
  const cancel = useMutation({
    mutationFn: (atPeriodEnd) => post('/billing/cancel', { atPeriodEnd }),
    onSuccess: (_d, atPeriodEnd) => {
      setConfirmCancel(false);
      afterPlanChange((u) =>
        atPeriodEnd ? 'Subscription will cancel at the end of the billing period.' : `Subscription cancelled. You're now on ${u.plan.toUpperCase()}.`
      );
    },
  });

  const sub = user.subscription;
  const hasPaidSub = sub && PAID.includes(sub.status);
  const error = (!checkout.error?.dismissed && checkout.error) || (!changePlan.error?.dismissed && changePlan.error) || cancel.error;
  const busy = checkout.isPending || changePlan.isPending || cancel.isPending;

  return (
    <div>
      <PageHeader
        title="Billing & plan"
        subtitle="Payments run in Razorpay test mode. No real money is charged."
        actions={
          hasPaidSub &&
          !sub.cancelAtPeriodEnd && (
            <Button variant="secondary" onClick={() => setConfirmCancel(true)} disabled={busy}>
              Cancel subscription
            </Button>
          )
        }
      />
      {params.get('welcome') && !banner && (
        <Alert tone="success" className="mb-4">
          Welcome to FlowPilot! You're on the Free plan. Pick a plan below or go straight to adding a website.
        </Alert>
      )}
      {banner && (
        <Alert tone={banner.tone} className="mb-4">
          {banner.text}
        </Alert>
      )}
      {error && (
        <Alert tone="error" className="mb-4">
          {error.message}
        </Alert>
      )}
      {sub?.status === 'pending' && (
        <Alert tone="warning" className="mb-4">
          Your last payment failed. Razorpay is retrying; your plan stays active meanwhile.
        </Alert>
      )}

      <Card className="mb-6 flex flex-col gap-2 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm text-slate-500">Current plan</p>
          <p className="text-xl font-semibold capitalize">{user.plan}</p>
        </div>
        {hasPaidSub && (
          <div className="text-sm text-slate-600 sm:text-right">
            <Badge tone={sub.status === 'active' ? 'green' : 'amber'}>{sub.status}</Badge>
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
          let action;
          if (current) {
            action = (
              <Button variant="secondary" className="w-full" disabled>
                Your plan
              </Button>
            );
          } else if (p.id === 'free') {
            action = hasPaidSub ? (
              <Button variant="secondary" className="w-full" disabled={busy} onClick={() => setConfirmCancel(true)}>
                Downgrade to Free
              </Button>
            ) : (
              <p className="py-2 text-center text-sm text-slate-400">Always free</p>
            );
          } else if (hasPaidSub) {
            action = (
              <Button className="w-full" onClick={() => changePlan.mutate(p.id)} disabled={busy} loading={changePlan.isPending && changePlan.variables === p.id}>
                Switch to {p.name}
              </Button>
            );
          } else {
            action = (
              <Button className="w-full" onClick={() => checkout.mutate(p.id)} disabled={busy} loading={checkout.isPending && checkout.variables === p.id}>
                Upgrade to {p.name}
              </Button>
            );
          }
          return (
            <Card key={p.id} className={`flex flex-col p-5 sm:p-6 ${current ? 'ring-2 ring-indigo-500' : ''}`}>
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">{p.name}</h2>
                {current && <Badge tone="indigo">Current</Badge>}
              </div>
              <p className="mt-2 flex items-baseline gap-1">
                <span className="text-3xl font-semibold tracking-tight text-slate-900">{p.priceLabel.replace('/mo', '')}</span>
                {p.priceLabel.endsWith('/mo') && <span className="text-sm text-slate-500">/ month</span>}
              </p>
              <ul className="mt-4 flex-1 space-y-2 text-sm text-slate-600">
                {FEATURES[p.id].map((f) => (
                  <li key={f} className="flex gap-2">
                    <span className="text-emerald-600" aria-hidden="true">✓</span>
                    {f}
                  </li>
                ))}
                <li className="text-xs text-slate-400">Shortest schedule: {intervalLabel(p.minIntervalMin).toLowerCase()}</li>
              </ul>
              <div className="mt-6">{action}</div>
            </Card>
          );
        })}
      </div>

      <Card className="mt-6 p-5 text-sm text-slate-600">
        <p className="font-medium text-slate-800">Razorpay test payment details</p>
        <p className="mt-1">
          Card <code className="rounded bg-slate-100 px-1 whitespace-nowrap">4718 6091 0820 4366</code> (Visa), any future expiry, any CVV. If an OTP or bank page appears,
          choose <strong>Success</strong>.
        </p>
        <p className="mt-2 text-xs text-slate-500">
          Downgrade rule: if your new plan allows fewer sites, your most recently added sites stay active and the rest are paused (never deleted). They
          resume automatically when you upgrade again.
        </p>
      </Card>

      <Modal
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title="Cancel subscription?"
        footer={
          <>
            <Button variant="secondary" onClick={() => cancel.mutate(true)} loading={cancel.isPending && cancel.variables === true}>
              At period end
            </Button>
            <Button variant="danger" onClick={() => cancel.mutate(false)} loading={cancel.isPending && cancel.variables === false}>
              Cancel now
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">
          <strong>At period end</strong> keeps your {user.plan} features until the paid period is over. <strong>Cancel now</strong> moves you to Free
          immediately; extra websites are paused, not deleted.
        </p>
      </Modal>
    </div>
  );
}
