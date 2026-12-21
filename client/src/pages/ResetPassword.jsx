import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { post } from '../api/client.js';
import { AuthLayout } from '../components/Layout.jsx';
import { Alert, Button, Field } from '../components/ui.jsx';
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

  return (
    <AuthLayout title="Choose a new password">
      {!token ? (
        <Alert tone="error">
          This link is missing its token. <Link to="/forgot-password" className="underline">Request a new one</Link>.
        </Alert>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          {state.error && (
            <Alert tone="error">
              {state.error} <Link to="/forgot-password" className="underline">Request a new link</Link>.
            </Alert>
          )}
          <Field label="New password" id="password" error={touched && pwError} hint="8+ characters with a letter and a number">
            <input id="password" type="password" autoComplete="new-password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" loading={state.pending}>
            Update password
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
