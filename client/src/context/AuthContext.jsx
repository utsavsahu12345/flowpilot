import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, get, refreshSession, setAccessToken, setSessionExpiredHandler } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const qc = useQueryClient();
  const [state, setState] = useState({ status: 'loading', user: null, plans: [], notice: null });

  const loadMe = useCallback(async () => {
    const me = await get('/auth/me');
    setState({ status: 'authenticated', user: me.user, plans: me.plans, notice: null });
    return me.user;
  }, []);

  useEffect(() => {
    setSessionExpiredHandler((reason) => {
      setAccessToken(null);
      qc.clear();
      setState({
        status: 'anonymous',
        user: null,
        plans: [],
        notice: reason === 'disabled' ? 'Your account has been disabled.' : 'Your session expired. Please log in again.',
      });
    });
    // Restore the session from the httpOnly refresh cookie on page load.
    refreshSession()
      .then(loadMe)
      .catch(() => setState((s) => ({ ...s, status: 'anonymous', user: null })));
  }, [loadMe, qc]);

  const startSession = useCallback(
    async (path, body) => {
      const data = await api(path, { method: 'POST', body, auth: false });
      setAccessToken(data.accessToken);
      return loadMe();
    },
    [loadMe]
  );

  const value = useMemo(
    () => ({
      ...state,
      login: (body) => startSession('/auth/login', body),
      register: (body) => startSession('/auth/register', body),
      refreshUser: loadMe,
      async logout() {
        await api('/auth/logout', { method: 'POST', body: {}, auth: false }).catch(() => {});
        setAccessToken(null);
        qc.clear();
        setState({ status: 'anonymous', user: null, plans: [], notice: null });
      },
    }),
    [state, startSession, loadMe, qc]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
