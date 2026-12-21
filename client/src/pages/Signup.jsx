import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ArrowRight, Check, Lock, Mail, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import AuthLayout from '../components/AuthLayout.jsx';
import { IconInput, PasswordInput } from '../components/inputs.jsx';
import { Alert, Button, Field } from '../components/ui.jsx';

export function validatePassword(pw) {
  if (pw.length < 8) return 'At least 8 characters';
  if (!/[A-Za-z]/.test(pw)) return 'Include a letter';
  if (!/[0-9]/.test(pw)) return 'Include a number';
  return null;
}

function PasswordRules({ password }) {
  const rules = [
    ['8+ characters', password.length >= 8],
    ['A letter', /[A-Za-z]/.test(password)],
    ['A number', /[0-9]/.test(password)],
  ];
  return (
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {rules.map(([label, ok]) => (
        <li key={label} className={`flex items-center gap-1 ${ok ? 'text-slate-700' : 'text-slate-400'}`}>
          <Check className={`h-3.5 w-3.5 ${ok ? 'text-[#0aac23]' : 'text-slate-300'}`} aria-hidden="true" />
          {label}
          <span className="sr-only">{ok ? '(met)' : '(not met)'}</span>
        </li>
      ))}
    </ul>
  );
}

export default function Signup() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const pwError = validatePassword(form.password);

  async function onSubmit(e) {
    e.preventDefault();
    setTouched(true);
    if (pwError) return;
    setError(null);
    setPending(true);
    try {
      await register(form);
      navigate('/billing?welcome=1', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthLayout
      title="Create your account"
      subtitle="Start free with one website. Upgrade any time."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-indigo-600 hover:text-indigo-700">
            Log in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Full name" id="name" hint="Optional">
          <IconInput icon={User} id="name" autoComplete="name" placeholder="Jane Doe" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Work email" id="email">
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
          <label htmlFor="password" className="label">
            Password
          </label>
          <PasswordInput
            icon={Lock}
            id="password"
            autoComplete="new-password"
            placeholder="Create a password"
            required
            aria-invalid={touched && Boolean(pwError)}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
          <PasswordRules password={form.password} />
          {touched && pwError && (
            <p className="mt-1 text-xs text-rose-600" role="alert">
              {pwError}
            </p>
          )}
        </div>
        <Button type="submit" size="lg" className="h-11 w-full" loading={pending}>
          Create account {!pending && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
        </Button>
        <p className="text-center text-xs text-slate-400">Free plan · no card required</p>
      </form>
    </AuthLayout>
  );
}
