import { useState } from 'react';
import { Link } from 'react-router';
import { Alert, Button, Field, Modal } from './ui.jsx';
import { INTERVAL_LABELS } from '../lib/format.js';
import { useAuth } from '../context/AuthContext.jsx';

/** Add or edit a website. Only intervals the plan allows are selectable (the server enforces it too). */
export default function WebsiteFormModal({ open, onClose, initial, onSubmit, pending, error }) {
  const { user, plans } = useAuth();
  const plan = plans.find((p) => p.id === user?.plan);
  const allowed = plan?.allowedIntervals || [1440];
  const editing = Boolean(initial);
  const [form, setForm] = useState(() => ({
    url: initial?.url || '',
    name: initial?.name || '',
    intervalMin: initial?.intervalMin || allowed[0],
  }));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Edit website' : 'Add a website'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} type="button">
            Cancel
          </Button>
          <Button form="website-form" type="submit" loading={pending}>
            {editing ? 'Save changes' : pending ? 'Checking site…' : 'Add website'}
          </Button>
        </>
      }
    >
      <form
        id="website-form"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const body = editing ? { name: form.name, intervalMin: Number(form.intervalMin) } : { ...form, intervalMin: Number(form.intervalMin) };
          if (!body.name) delete body.name;
          onSubmit(body);
        }}
      >
        {error && (
          <Alert tone="error">
            {error.message}
            {error.code?.startsWith('PLAN_') && (
              <>
                {' '}
                <Link to="/billing" className="font-medium underline">
                  See plans
                </Link>
              </>
            )}
          </Alert>
        )}
        <Field label="Website URL" id="url" hint={editing ? 'The URL cannot be changed; add a new website instead.' : 'A real, live public site, e.g. example.com. We check it before saving.'}>
          <input
            id="url"
            className="input"
            placeholder="https://example.com"
            required
            disabled={editing}
            value={form.url}
            onChange={(e) => setForm({ ...form, url: e.target.value })}
          />
        </Field>
        <Field label="Name (optional)" id="name">
          <input id="name" className="input" maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field
          label="Audit schedule"
          id="interval"
          hint={user?.plan !== 'business' ? `Your ${plan?.name} plan allows down to "${INTERVAL_LABELS[allowed[0]]}". Upgrade for shorter schedules.` : undefined}
        >
          <select id="interval" className="input" value={form.intervalMin} onChange={(e) => setForm({ ...form, intervalMin: e.target.value })}>
            {[15, 60, 360, 1440].map((m) => (
              <option key={m} value={m} disabled={!allowed.includes(m)}>
                {INTERVAL_LABELS[m]}
                {!allowed.includes(m) ? ' (upgrade)' : ''}
              </option>
            ))}
          </select>
        </Field>
      </form>
    </Modal>
  );
}
