import { useQuery } from '@tanstack/react-query';
import { Lock, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { RoleDTO } from '@hms/shared';
import { confirmAction, Modal } from '@/components/overlay';
import { Badge, Button, Card, Checkbox, EmptyState, Field, Input, PageHeader, QueryState, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction } from '@/lib/query';

interface PermissionGroup {
  group: string;
  permissions: { key: string; label: string }[];
}

function RoleDialog({ role, groups, open, onClose }: { role: RoleDTO | null; groups: PermissionGroup[]; open: boolean; onClose: () => void }) {
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isStaff, setIsStaff] = useState(true);
  const [permissions, setPermissions] = useState<string[]>([]);
  useEffect(() => {
    if (!open) return;
    setKey(role?.key ?? '');
    setName(role?.name ?? '');
    setDescription(role?.description ?? '');
    setIsStaff(role?.isStaff ?? true);
    setPermissions(role?.permissions ?? []);
  }, [open, role]);
  const readOnly = !!role?.isSystem;
  const toggle = (p: string) => setPermissions((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]));
  const save = useAction(
    () =>
      role
        ? api(`/admin/roles/${role._id}`, { method: 'PATCH', body: readOnly ? { name: name.trim(), description: description.trim() } : { name: name.trim(), description: description.trim(), permissions, isStaff } })
        : api('/admin/roles', { method: 'POST', body: { key: key.trim().toUpperCase(), name: name.trim(), description: description.trim() || undefined, permissions, isStaff } }),
    { success: role ? 'Role updated' : 'Role created', invalidate: [['roles']], onSuccess: onClose },
  );
  const invalid = name.trim().length < 2 || (!role && !/^[A-Z][A-Z0-9_]{1,40}$/.test(key.trim().toUpperCase()));
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={role ? `${readOnly ? 'System role' : 'Edit role'}: ${role.name}` : 'New role'}
      description={readOnly ? 'System role permissions are fixed. Create a custom role for a different set.' : 'Users with this role get exactly these permissions; the server enforces them on every request.'}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={invalid} loading={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Key" hint="Upper case, e.g. RECEPTIONIST" required={!role}>
            <Input value={key} disabled={!!role} onChange={(e) => setKey(e.target.value.toUpperCase())} className="font-mono" />
          </Field>
          <Field label="Name" required>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>
        <Field label="Description">
          <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Checkbox label="Staff role (can sign in to this dashboard)" checked={isStaff} disabled={readOnly} onChange={(e) => setIsStaff(e.target.checked)} />
        {role?.permissions.includes('*') ? (
          <Badge tone="indigo">All permissions</Badge>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {groups.map((g) => {
              const keys = g.permissions.map((p) => p.key);
              const all = keys.every((k) => permissions.includes(k));
              return (
                <fieldset key={g.group} className="rounded-md border border-slate-200 p-3" disabled={readOnly}>
                  <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{g.group}</legend>
                  <Checkbox
                    label={<span className="text-xs font-medium text-slate-500">Select all</span>}
                    checked={all}
                    onChange={() => setPermissions((list) => (all ? list.filter((p) => !keys.includes(p)) : [...new Set([...list, ...keys])]))}
                  />
                  <div className="mt-2 space-y-1.5">
                    {g.permissions.map((p) => (
                      <Checkbox key={p.key} label={<span title={p.key}>{p.label}</span>} checked={permissions.includes(p.key)} onChange={() => toggle(p.key)} />
                    ))}
                  </div>
                </fieldset>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function Roles() {
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<RoleDTO[]>('/admin/roles') });
  const groups = useQuery({ queryKey: ['permissions'], queryFn: () => api<PermissionGroup[]>('/admin/permissions'), staleTime: Infinity });
  const [editing, setEditing] = useState<{ role: RoleDTO | null } | null>(null);
  const remove = useAction((id: string) => api(`/admin/roles/${id}`, { method: 'DELETE' }), { success: 'Role deleted', invalidate: [['roles']] });
  const labelOf = (key: string) => groups.data?.flatMap((g) => g.permissions).find((p) => p.key === key)?.label ?? key;
  return (
    <div>
      <PageHeader
        title="Roles & permissions"
        description="Create roles such as receptionist, accountant or manager with exactly the permissions they need"
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setEditing({ role: null })} disabled={!groups.data}>
            New role
          </Button>
        }
      />
      <QueryState query={roles}>
        {(list) =>
          !list.length ? (
            <EmptyState title="No roles" />
          ) : (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {list.map((r) => (
                <Card
                  key={r._id}
                  title={
                    <span className="flex items-center gap-2">
                      {r.name}
                      {r.isSystem ? <Lock className="h-3.5 w-3.5 text-slate-400" aria-label="System role" /> : null}
                    </span>
                  }
                  description={<span className="font-mono">{r.key}</span>}
                  actions={
                    <>
                      <Button size="sm" variant="ghost" onClick={() => setEditing({ role: r })}>
                        {r.isSystem ? 'View' : 'Edit'}
                      </Button>
                      {!r.isSystem ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-rose-600"
                          onClick={async () => {
                            if (await confirmAction({ title: `Delete the ${r.name} role?`, message: r.userCount ? `It is assigned to ${r.userCount} user(s) — reassign them first.` : undefined, tone: 'danger', confirmLabel: 'Delete' }))
                              remove.mutate(r._id);
                          }}
                        >
                          Delete
                        </Button>
                      ) : null}
                    </>
                  }
                >
                  {r.description ? <p className="mb-3 text-sm text-slate-600">{r.description}</p> : null}
                  <div className="mb-3 flex gap-2">
                    <Badge tone={r.isStaff ? 'indigo' : 'gray'}>{r.isStaff ? 'Staff' : 'Website account'}</Badge>
                    <Badge>
                      {r.userCount ?? 0} user{r.userCount === 1 ? '' : 's'}
                    </Badge>
                  </div>
                  {r.permissions.includes('*') ? (
                    <p className="text-sm text-slate-600">All permissions</p>
                  ) : r.permissions.length ? (
                    <ul className="space-y-0.5 text-xs text-slate-600">
                      {r.permissions.slice(0, 8).map((p) => (
                        <li key={p}>• {labelOf(p)}</li>
                      ))}
                      {r.permissions.length > 8 ? <li className="text-slate-400">+ {r.permissions.length - 8} more</li> : null}
                    </ul>
                  ) : (
                    <p className="text-sm text-slate-500">No staff permissions (guests act on their own bookings only).</p>
                  )}
                </Card>
              ))}
            </div>
          )
        }
      </QueryState>
      <RoleDialog role={editing?.role ?? null} groups={groups.data ?? []} open={!!editing} onClose={() => setEditing(null)} />
    </div>
  );
}
