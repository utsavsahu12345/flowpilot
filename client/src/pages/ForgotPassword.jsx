import { useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, Mail, MailCheck } from 'lucide-react';
import { post } from '../api/client.js';
import AuthLayout from '../components/AuthLayout.jsx';
import { IconInput } from '../components/inputs.jsx';
import { Alert, Button, Field } from '../components/ui.jsx';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState({ pending: false, done: null, error: null });

  async function onSubmit(e) {
    e.preventDefault();
    setState({ pending: true, done: null, error: null });
    try {
      const res = await post('/auth/forgot-password', { email });
      setState({ pending: false, done: res.message, error: null });
    } catch (err) {
      setState({ pending: false, done: null, error: err.message });
    }
  }

  const back = (
    <Link to="/login" className="inline-flex items-center gap-1.5 font-medium text-indigo-600 hover:text-indigo-700">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to log in
    </Link>
  );

  if (state.done) {
    return (
      <AuthLayout title="Check your email" footer={back}>
        <div className="flex flex-col items-center text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-indigo-600">
            <MailCheck className="h-6 w-6" aria-hidden="true" />
          </span>
          <p className="mt-4 text-sm text-slate-600">{state.done}</p>
          <p className="mt-2 text-sm text-slate-500">The link works once and expires in 30 minutes.</p>
          <p className="mt-6 rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
            Demo note: email goes to an Ethereal test inbox. The preview link (or the full message, if Ethereal is unreachable) is printed in the API logs.
          </p>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Forgot your password?" subtitle="Enter your email and we'll send you a reset link." footer={back}>
      <form onSubmit={onSubmit} className="space-y-5">
        {state.error && <Alert tone="error">{state.error}</Alert>}
        <Field label="Email" id="email">
          <IconInput icon={Mail} id="email" type="email" autoComplete="email" placeholder="you@company.com" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Button type="submit" size="lg" className="h-11 w-full" loading={state.pending}>
          Send reset link
        </Button>
      </form>
    </AuthLayout>
  );
}
