import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ArrowLeft, Lock } from 'lucide-react';
import { post } from '../api/client.js';
import AuthLayout from '../components/AuthLayout.jsx';
import { PasswordInput } from '../components/inputs.jsx';
import { Alert, Button } from '../components/ui.jsx';
import { validatePassword } from './Signup.jsx';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);
  const [state, setState] = useState({ pending: false, error: null });
  const pwError = validatePassword(password);

  async function onSubmit(e) {
    e.preventDefault();
    setTouched(true);
    if (pwError) return;
    setState({ pending: true, error: null });
    try {
      await post('/auth/reset-password', { token, password });
      navigate('/login', { replace: true, state: { reset: true } });
    } catch (err) {
      setState({ pending: false, error: err.message });
    }
  }

  const back = (
    <Link to="/login" className="inline-flex items-center gap-1.5 font-medium text-indigo-600 hover:text-indigo-700">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to log in
    </Link>
  );

  return (
    <AuthLayout title="Set a new password" subtitle="Choose a strong password you haven't used before." footer={back}>
      {!token ? (
        <Alert tone="error">
          This link is missing its token.{' '}
          <Link to="/forgot-password" className="font-medium underline">
            Request a new one
          </Link>
          .
        </Alert>
      ) : (
        <form onSubmit={onSubmit} className="space-y-5">
          {state.error && (
            <Alert tone="error">
              {state.error}{' '}
              <Link to="/forgot-password" className="font-medium underline">
                Request a new link
              </Link>
              .
            </Alert>
          )}
          <div>
            <label htmlFor="password" className="label">
              New password
            </label>
            <PasswordInput icon={Lock} id="password" autoComplete="new-password" placeholder="8+ characters, a letter and a number" value={password} onChange={(e) => setPassword(e.target.value)} />
            {touched && pwError && (
              <p className="mt-1 text-xs text-rose-600" role="alert">
                {pwError}
              </p>
            )}
          </div>
          <Button type="submit" size="lg" className="h-11 w-full" loading={state.pending}>
            Update password
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
