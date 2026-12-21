import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { get, patch } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Alert, Badge, Button, ErrorState, PageHeader, Skeleton } from '../components/ui.jsx';
import { formatDateTime } from '../lib/format.js';

export default function Admin() {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const key = ['admin-users', page, search];

  const users = useQuery({
    queryKey: key,
    queryFn: () => get(`/admin/users?page=${page}&limit=20${search ? `&q=${encodeURIComponent(search)}` : ''}`),
    placeholderData: keepPreviousData,
  });

  // Optimistic disable/enable toggle with rollback.
  const setDisabled = useMutation({
    mutationFn: ({ id, disabled }) => patch(`/admin/users/${id}`, { disabled }),
    onMutate: async ({ id, disabled }) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData(key);
      qc.setQueryData(key, (old) => old && { ...old, users: old.users.map((u) => (u.id === id ? { ...u, disabled, pending: true } : u)) });
      return { previous };
    },
    onError: (_e, _v, ctx) => qc.setQueryData(key, ctx.previous),
    onSettled: () => qc.invalidateQueries({ queryKey: ['admin-users'] }),
  });

  return (
    <div>
      <PageHeader title="Admin" subtitle="Users across the workspace. Disabling a user signs them out everywhere." />
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setSearch(q.trim());
        }}
      >
        <input className="input max-w-xs" placeholder="Search by email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search users by email" />
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>
      {setDisabled.error && <Alert tone="error" className="mb-4">{setDisabled.error.message}</Alert>}

      {users.isPending ? (
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : users.error ? (
        <ErrorState error={users.error} onRetry={users.refetch} />
      ) : users.data.users.length === 0 ? (
        <p className="card p-8 text-center text-sm text-slate-500">No users match "{search}".</p>
      ) : (
        <>
          <div className="card overflow-x-auto">
            <table className="min-w-full text-left text-sm">
              <thead className="border-b border-slate-100 text-xs text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3 font-medium">User</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Plan</th>
                  <th className="px-4 py-3 font-medium">Sites</th>
                  <th className="px-4 py-3 font-medium">Joined</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.data.users.map((u) => (
                  <tr key={u.id} className={u.pending ? 'opacity-60' : ''}>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-800">{u.name || '—'}</div>
                      <div className="text-xs text-slate-500">{u.email}</div>
                    </td>
                    <td className="px-4 py-3">{u.role === 'admin' ? <Badge tone="indigo">admin</Badge> : 'user'}</td>
                    <td className="px-4 py-3 capitalize">{u.plan}</td>
                    <td className="px-4 py-3">{u.websiteCount}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatDateTime(u.createdAt)}</td>
                    <td className="px-4 py-3">{u.disabled ? <Badge tone="red">disabled</Badge> : <Badge tone="green">active</Badge>}</td>
                    <td className="px-4 py-3 text-right">
                      {u.id !== me.id && (
                        <Button
                          size="sm"
                          variant={u.disabled ? 'secondary' : 'danger'}
                          disabled={u.pending}
                          onClick={() => setDisabled.mutate({ id: u.id, disabled: !u.disabled })}
                        >
                          {u.disabled ? 'Enable' : 'Disable'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex items-center justify-between text-sm text-slate-600">
            <span>
              {users.data.total} users · page {users.data.page} of {users.data.pages}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <Button size="sm" variant="secondary" disabled={page >= users.data.pages} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
