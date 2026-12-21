import { api, setAccessToken, setSessionExpiredHandler, ApiError } from '../api/client.js';

const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

describe('api client', () => {
  beforeEach(() => {
    setAccessToken('old-token');
  });

  it('refreshes once for parallel 401s (single-flight) and replays the requests', async () => {
    let refreshCalls = 0;
    global.fetch = vi.fn(async (url, init) => {
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
        return json(200, { accessToken: 'new-token' });
      }
      return init.headers.Authorization === 'Bearer new-token'
        ? json(200, { ok: true })
        : json(401, { error: { code: 'TOKEN_EXPIRED', message: 'expired' } });
    });
    const results = await Promise.all([api('/websites'), api('/auth/me'.replace('/auth', '/x')), api('/runs/1')]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(refreshCalls).toBe(1);
  });

  it('signals session expiry when refresh fails', async () => {
    const expired = vi.fn();
    setSessionExpiredHandler(expired);
    global.fetch = vi.fn(async (url) =>
      url.endsWith('/auth/refresh') ? json(401, { error: { code: 'REFRESH_REUSED' } }) : json(401, { error: { code: 'TOKEN_EXPIRED' } })
    );
    await expect(api('/websites')).rejects.toBeInstanceOf(ApiError);
    expect(expired).toHaveBeenCalled();
  });

  it('surfaces server error messages and codes', async () => {
    global.fetch = vi.fn(async () => json(403, { error: { code: 'PLAN_INTERVAL_LIMIT', message: 'Upgrade for hourly' } }));
    await expect(api('/websites', { method: 'POST', body: {} })).rejects.toMatchObject({ status: 403, code: 'PLAN_INTERVAL_LIMIT', message: 'Upgrade for hourly' });
  });
});
