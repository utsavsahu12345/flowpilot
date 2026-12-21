/**
 * API client.
 * - The access token lives only in memory (never localStorage) to limit XSS blast radius.
 * - The refresh token is an httpOnly cookie the JS cannot read; /auth/refresh rotates it.
 * - On a 401 we refresh once (single-flight: parallel requests share one refresh call, which
 *   matters because refresh tokens are single-use) and replay the request.
 */
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

let accessToken = null;
let refreshPromise = null;
let onSessionExpired = () => {};

export const setAccessToken = (t) => {
  accessToken = t;
};
export const setSessionExpiredHandler = (fn) => {
  onSessionExpired = fn;
};

export class ApiError extends Error {
  constructor(status, body) {
    super(
      body?.error?.message ||
        ([502, 503, 504].includes(status)
          ? 'The server is unavailable right now. Please try again in a moment.'
          : `Request failed (${status})`),
    );
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
  }
}

async function raw(path, { method = 'GET', body, auth = true } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let res;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'include',
    });
  } catch {
    throw new ApiError(0, { error: { code: 'NETWORK', message: 'Cannot reach the server. Check your connection.' } });
  }
  if (res.status === 204) return { res, data: null };
  const data = await res.json().catch(() => null);
  return { res, data };
}

export function refreshSession() {
  if (!refreshPromise) {
    refreshPromise = raw('/auth/refresh', { method: 'POST', auth: false })
      .then(({ res, data }) => {
        if (!res.ok) throw new ApiError(res.status, data);
        accessToken = data.accessToken;
        return data;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

export async function api(path, opts = {}) {
  let { res, data } = await raw(path, opts);
  const retryable = res.status === 401 && opts.auth !== false && !path.startsWith('/auth/');
  if (retryable && data?.error?.code !== 'ACCOUNT_DISABLED') {
    try {
      await refreshSession();
    } catch {
      accessToken = null;
      onSessionExpired();
      throw new ApiError(401, data);
    }
    ({ res, data } = await raw(path, opts));
  }
  if (res.status === 401 && data?.error?.code === 'ACCOUNT_DISABLED') onSessionExpired('disabled');
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

export const get = (p) => api(p);
export const post = (p, body) => api(p, { method: 'POST', body: body ?? {} });
export const patch = (p, body) => api(p, { method: 'PATCH', body });
export const del = (p) => api(p, { method: 'DELETE' });
