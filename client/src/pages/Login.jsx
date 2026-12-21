import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { ArrowRight, Lock, Mail } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import AuthLayout from '../components/AuthLayout.jsx';
import { IconInput, PasswordInput } from '../components/inputs.jsx';
import { Alert, Button, Field } from '../components/ui.jsx';

// Public test accounts for reviewers (also listed in the README).
const DEMO_ACCOUNTS = [
  { label: 'Free', email: 'demo@flowpilot.dev', password: 'Demo@12345' },
  { label: 'Pro', email: 'pro@flowpilot.dev', password: 'Pro@12345' },
  { label: 'Admin', email: 'admin@flowpilot.dev', password: 'Admin@12345' },
];

export default function Login() {
  const { login, notice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      await login(form);
      navigate(location.state?.from || '/websites', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Log in to see your audits and AI suggestions."
      footer={
        <>
          New to FlowPilot?{' '}
          <Link to="/signup" className="font-medium text-indigo-600 hover:text-indigo-700">
            Create a free account
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        {location.state?.reset && !error && <Alert tone="success">Password updated. Log in with your new password.</Alert>}
        {notice && !error && <Alert tone="warning">{notice}</Alert>}
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Email" id="email">
          <IconInput
            icon={Mail}
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            required
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </Field>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="password" className="text-sm font-medium text-slate-700">
              Password
            </label>
            <Link to="/forgot-password" className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
              Forgot password?
            </Link>
          </div>
          <PasswordInput
            icon={Lock}
            id="password"
            autoComplete="current-password"
            placeholder="••••••••"
            required
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </div>
        <Button type="submit" size="lg" className="h-11 w-full" loading={pending}>
          Log in {!pending && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
        </Button>
      </form>

      <div className="mt-8">
        <div className="relative text-center">
          <div className="absolute inset-x-0 top-1/2 h-px bg-slate-200" />
          <span className="relative bg-white px-3 text-xs font-medium text-slate-400">Try a demo account</span>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {DEMO_ACCOUNTS.map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={() => {
                setError(null);
                setForm({ email: a.email, password: a.password });
              }}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
            >
              {a.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-center text-xs text-slate-400">Fills in the test credentials, then press Log in.</p>
      </div>
    </AuthLayout>
  );
}
