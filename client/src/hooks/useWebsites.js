import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch, post } from '../api/client.js';

export const keys = {
  websites: ['websites'],
  website: (id) => ['website', id],
  runs: (id) => ['runs', id],
  run: (id) => ['run', id],
};

export function useWebsites() {
  return useQuery({
    queryKey: keys.websites,
    queryFn: () => get('/websites').then((d) => d.websites),
    // Keep "last run" fresh while any audit could be in flight.
    refetchInterval: 30000,
  });
}

/** Optimistic create: a placeholder row appears instantly while the server checks the site is live. */
export function useCreateWebsite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body) => post('/websites', body),
    onMutate: async (body) => {
      await qc.cancelQueries({ queryKey: keys.websites });
      const previous = qc.getQueryData(keys.websites);
      const temp = {
        id: `temp-${Date.now()}`,
        url: body.url,
        host: body.url.replace(/^https?:\/\//, '').replace(/\/.*$/, ''),
        name: body.name || body.url,
        intervalMin: body.intervalMin,
        status: 'active',
        pending: true,
      };
      qc.setQueryData(keys.websites, (old = []) => [temp, ...old]);
      return { previous, tempId: temp.id };
    },
    onError: (_err, _body, ctx) => qc.setQueryData(keys.websites, ctx.previous),
    onSuccess: (data, _body, ctx) =>
      qc.setQueryData(keys.websites, (old = []) => old.map((w) => (w.id === ctx.tempId ? data.website : w))),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.websites }),
  });
}

/** Optimistic toggle: flips immediately, rolls back if the server refuses (e.g. plan limit). */
export function useToggleWebsite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, active }) => post(`/websites/${id}/status`, { active }),
    onMutate: async ({ id, active }) => {
      await qc.cancelQueries({ queryKey: keys.websites });
      const previous = qc.getQueryData(keys.websites);
      qc.setQueryData(keys.websites, (old = []) =>
        old.map((w) => (w.id === id ? { ...w, status: active ? 'active' : 'paused', pausedReason: active ? null : 'user', toggling: true } : w))
      );
      return { previous };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(keys.websites, ctx.previous),
    onSuccess: (data) => {
      qc.setQueryData(keys.websites, (old = []) => old.map((w) => (w.id === data.website.id ? data.website : w)));
      qc.setQueryData(keys.website(data.website.id), data.website);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.websites }),
  });
}

export function useUpdateWebsite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }) => patch(`/websites/${id}`, body),
    onSuccess: (data) => {
      qc.setQueryData(keys.website(data.website.id), data.website);
      qc.invalidateQueries({ queryKey: keys.websites });
    },
  });
}

export function useDeleteWebsite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id) => del(`/websites/${id}`),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: keys.websites });
      const previous = qc.getQueryData(keys.websites);
      qc.setQueryData(keys.websites, (old = []) => old.filter((w) => w.id !== id));
      return { previous };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(keys.websites, ctx.previous),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.websites }),
  });
}

export function useRunNow(websiteId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post(`/websites/${websiteId}/run`),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.runs(websiteId) }),
  });
}
