import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RoleDTO, UserDTO } from '@hms/shared';
import { Modal } from '@/components/overlay';
import { ToggleChips } from '@/components/pickers';
import { DataTable, Pagination } from '@/components/table';
import { Badge, Button, Card, Field, Input, PageHeader, Select } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { EMAIL_RE, useDebounced } from '@/lib/hooks';
import { useAction } from '@/lib/query';
import { useAuth } from '@/lib/store';

function UserDialog({ user, roles, open, onClose }: { user: UserDTO | null; roles: RoleDTO[]; open: boolean; onClose: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [userRoles, setUserRoles] = useState<string[]>([]);
  const [status, setStatus] = useState<'ACTIVE' | 'DISABLED'>('ACTIVE');
  useEffect(() => {
    if (!open) return;
    setName(user?.name ?? '');
    setEmail(user?.email ?? '');
    setPhone(user?.phone ?? '');
    setPassword('');
    setUserRoles(user?.roles ?? []);
    setStatus(user?.status ?? 'ACTIVE');
  }, [open, user]);
  const save = useAction(
    () =>
      user
        ? api(`/admin/users/${user._id}`, { method: 'PATCH', body: { name: name.trim(), phone: phone.trim() || null, roles: userRoles, status } })
        : api('/admin/users', { method: 'POST', body: { name: name.trim(), email: email.trim(), ...(phone.trim() ? { phone: phone.trim() } : {}), password, roles: userRoles } }),
    { success: user ? 'User updated' : 'User created', invalidate: [['users'], ['roles']], onSuccess: onClose },
  );
  const invalid = name.trim().length < 2 || !userRoles.length || (!user && (!EMAIL_RE.test(email.trim()) || password.length < 8));
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={user ? `Edit ${user.name}` : 'New user'}
      description={user ? 'Changing roles or disabling the account signs the user out everywhere.' : 'Share the temporary password securely; the user can change it after signing in.'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={invalid} loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Phone">
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field label="Email" required={!user} hint={user ? 'Email cannot be changed' : undefined}>
            <Input type="email" value={email} disabled={!!user} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          {!user ? (
            <Field label="Temporary password" hint="At least 8 characters" required>
              <Input type="text" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
          ) : (
            <Field label="Status">
              <Select value={status} onChange={(e) => setStatus(e.target.value as 'ACTIVE' | 'DISABLED')}>
                <option value="ACTIVE">Active</option>
                <option value="DISABLED">Disabled</option>
              </Select>
            </Field>
          )}
        </div>
        <Field label="Roles" required>
          <ToggleChips options={roles.map((r) => ({ value: r.key, label: r.name }))} value={userRoles} onChange={setUserRoles} emptyLabel="Choose at least one" />
        </Field>
      </div>
    </Modal>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: UserDTO | null; onClose: () => void }) {
  const [password, setPassword] = useState('');
  useEffect(() => setPassword(''), [user]);
  const reset = useAction(() => api(`/admin/users/${user!._id}/reset-password`, { method: 'POST', body: { password } }), { success: 'Password changed; the user was signed out everywhere', onSuccess: onClose });
  return (
    <Modal
      open={!!user}
      onClose={onClose}
      title={`Set a new password for ${user?.name ?? ''}`}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={password.length < 8} loading={reset.isPending} onClick={() => reset.mutate()}>
            Set password
          </Button>
        </>
      }
    >
      <Field label="New password" hint="At least 8 characters">
        <Input type="text" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
    </Modal>
  );
}

export default function Users() {
  const me = useAuth((s) => s.user);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState<'staff' | 'guests' | 'all'>('staff');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<{ user: UserDTO | null } | null>(null);
  const [resetting, setResetting] = useState<UserDTO | null>(null);
  const q = useDebounced(search.trim(), 300);
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<RoleDTO[]>('/admin/roles') });
  const users = useQuery({
    queryKey: ['users', q, role, status, kind, page],
    queryFn: () =>
      api<Paged<UserDTO>>('/admin/users', { query: { q: q || undefined, role: role || undefined, status: status || undefined, staff: kind === 'all' ? undefined : kind === 'staff' ? 'true' : 'false', page, pageSize: 25 } }),
    placeholderData: (p) => p,
  });
  return (
    <div>
      <PageHeader
        title="Users"
        description="Staff accounts and registered guests"
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setEditing({ user: null })} disabled={!roles.data}>
            New user
          </Button>
        }
      />
      <Card bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 p-3">
          <Input className="max-w-xs" placeholder="Name, email or phone…" value={search} onChange={(e) => (setSearch(e.target.value), setPage(1))} aria-label="Search users" />
          <Select className="w-36" value={kind} onChange={(e) => (setKind(e.target.value as 'staff' | 'guests' | 'all'), setPage(1))} aria-label="Account type">
            <option value="staff">Staff</option>
            <option value="guests">Guests</option>
            <option value="all">Everyone</option>
          </Select>
          <Select className="w-40" value={role} onChange={(e) => (setRole(e.target.value), setPage(1))} aria-label="Role">
            <option value="">Any role</option>
            {roles.data?.map((r) => (
              <option key={r.key} value={r.key}>
                {r.name}
              </option>
            ))}
          </Select>
          <Select className="w-32" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} aria-label="Status">
            <option value="">Any status</option>
            <option value="ACTIVE">Active</option>
            <option value="DISABLED">Disabled</option>
          </Select>
        </div>
        <DataTable
          rows={users.data?.items}
          loading={users.isFetching}
          error={users.isError ? users.error : undefined}
          rowKey={(u) => u._id}
          empty={{ title: 'No users match' }}
          rowClassName={(u) => (u.status === 'DISABLED' ? 'opacity-60' : undefined)}
          columns={[
            {
              key: 'name',
              header: 'User',
              cell: (u) => (
                <div>
                  <p className="font-medium text-slate-900">
                    {u.name} {u._id === me?._id ? <span className="text-xs text-slate-400">(you)</span> : null}
                  </p>
                  <p className="text-xs text-slate-500">{u.email}</p>
                </div>
              ),
            },
            { key: 'phone', header: 'Phone', cell: (u) => u.phone ?? '—' },
            { key: 'roles', header: 'Roles', cell: (u) => <span className="flex flex-wrap gap-1">{u.roles.map((r) => <Badge key={r} tone={u.isStaff ? 'indigo' : 'gray'}>{r}</Badge>)}</span> },
            { key: 'status', header: 'Status', cell: (u) => (u.status === 'ACTIVE' ? <Badge tone="emerald">Active</Badge> : <Badge tone="rose">Disabled</Badge>) },
            { key: 'login', header: 'Last sign-in', cell: (u) => <span className="text-xs text-slate-500">{u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : 'Never'}</span> },
            {
              key: 'act',
              header: <span className="sr-only">Actions</span>,
              align: 'right',
              cell: (u) => (
                <span className="inline-flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setEditing({ user: u })}>
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setResetting(u)}>
                    Reset password
                  </Button>
                </span>
              ),
            },
          ]}
        />
        {users.data ? <Pagination page={page} pageSize={25} total={users.data.total} onChange={setPage} /> : null}
      </Card>
      <UserDialog user={editing?.user ?? null} roles={roles.data ?? []} open={!!editing} onClose={() => setEditing(null)} />
      <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />
    </div>
  );
}
