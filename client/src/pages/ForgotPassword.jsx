import { useState } from 'react';
import { Link } from 'react-router';
import { post } from '../api/client.js';
import { AuthLayout } from '../components/Layout.jsx';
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

  return (
    <AuthLayout
      title="Reset your password"
      subtitle="We'll email you a link that works once, for 30 minutes."
      footer={
        <Link to="/login" className="font-medium text-indigo-600 hover:underline">
          Back to log in
        </Link>
      }
    >
      {state.done ? (
        <Alert tone="success">
          {state.done}
          <p className="mt-2 text-xs">
            Demo note: email is sent to an Ethereal test inbox. The preview link (or the full message, if Ethereal is unreachable) is printed in the API logs.
          </p>
        </Alert>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          {state.error && <Alert tone="error">{state.error}</Alert>}
          <Field label="Email" id="email">
            <input id="email" type="email" required className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" loading={state.pending}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
