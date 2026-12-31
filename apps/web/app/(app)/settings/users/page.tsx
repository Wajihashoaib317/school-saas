'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { createUserSchema } from '@school/shared';
import { Avatar, Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, PageLoader, Table, Tabs, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { applyServerErrors } from '@/lib/form-errors';
import { fmtDateTime } from '@/lib/format';
import { useCan, useMe } from '@/lib/hooks';

function RolePicker({ roles, value, onChange }: { roles: any[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {roles.map((r) => (
        <label key={r.id} className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm hover:bg-muted/50">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={value.includes(r.id)} onChange={(e) => onChange(e.target.checked ? [...value, r.id] : value.filter((x) => x !== r.id))} />
          <span>
            <span className="block font-medium">{r.name}</span>
            <span className="block text-xs text-fg-muted">{r.permissions.length} permissions</span>
          </span>
        </label>
      ))}
    </div>
  );
}

function UserDialog({ open, onClose, roles, user }: { open: boolean; onClose: () => void; roles: any[]; user?: any }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [roleIds, setRoleIds] = useState<string[]>(user?.roles.map((r: any) => r.id) ?? []);
  const [status, setStatus] = useState(user?.status ?? 'active');
  const schema: z.ZodType<any, any> = user ? z.object({ name: z.string().trim().min(1, 'Required'), phone: z.string().optional() }) : createUserSchema.omit({ roleIds: true });
  const { register, handleSubmit, formState, setError: setFieldError } = useForm<any>({ resolver: zodResolver(schema), values: user ? { name: user.name, phone: user.phone ?? '' } : undefined });
  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      if (user) await api.patch(`/users/${user.id}`, { ...v, roleIds, status });
      else await api.post('/users', { ...v, roleIds });
      toast.success(user ? 'User updated' : 'User created');
      qc.invalidateQueries({ queryKey: ['users'] });
      onClose();
    } catch (e) {
      setError(applyServerErrors(e, setFieldError));
    }
  });
  const e = formState.errors as any;
  return (
    <Modal open={open} onClose={onClose} wide title={user ? `Edit ${user.name}` : 'Add user'} description={user ? user.email : 'They sign in with your school code, this email and the password you set.'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={formState.isSubmitting} disabled={!roleIds.length}>Save</Button></>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <ErrorNote message={error} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Full name" required error={e.name?.message}><Input {...register('name')} /></Field>
          <Field label="Phone" error={e.phone?.message}><Input {...register('phone')} /></Field>
          {!user && (
            <>
              <Field label="Email" required error={e.email?.message}><Input type="email" {...register('email')} /></Field>
              <Field label="Temporary password" required error={e.password?.message} hint="10+ characters, letters and numbers"><Input type="password" autoComplete="new-password" {...register('password')} /></Field>
            </>
          )}
          {user && (
            <Field label="Account status">
              <select className="h-10 w-full rounded-lg border bg-surface px-3 text-sm" value={status} onChange={(ev) => setStatus(ev.target.value)}>
                <option value="active">Active</option>
                <option value="disabled">Disabled (signs out immediately)</option>
              </select>
            </Field>
          )}
        </div>
        <div>
          <p className="mb-2 text-sm font-medium">Roles</p>
          <RolePicker roles={roles} value={roleIds} onChange={setRoleIds} />
        </div>
      </form>
    </Modal>
  );
}

function PasswordDialog({ user, onClose }: { user: any; onClose: () => void }) {
  const [pw, setPw] = useState('');
  const m = useMutation({ mutationFn: () => api.post(`/users/${user.id}/password`, { password: pw }), onSuccess: () => { toast.success('Password set. The user was signed out everywhere.'); onClose(); } });
  return (
    <Modal open onClose={onClose} title={`Set password for ${user.name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => m.mutate()} loading={m.isPending} disabled={pw.length < 10}>Set password</Button></>}>
      <div className="space-y-4">
        <ErrorNote message={m.error ? errorMessage(m.error) : null} />
        <Field label="New password" hint="10+ characters, letters and numbers"><Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></Field>
      </div>
    </Modal>
  );
}

function RoleDialog({ role, permissions, onClose, mine }: { role?: any; permissions: any[]; onClose: () => void; mine: string[] }) {
  const qc = useQueryClient();
  const [name, setName] = useState(role?.name ?? '');
  const [perms, setPerms] = useState<string[]>(role?.permissions ?? []);
  const m = useMutation({
    mutationFn: () => (role ? api.put(`/roles/${role.id}`, { name, permissions: perms }) : api.post('/roles', { name, permissions: perms })),
    onSuccess: () => { toast.success('Role saved'); qc.invalidateQueries({ queryKey: ['roles'] }); onClose(); },
  });
  const modules = [...new Set(permissions.map((p) => p.module))];
  return (
    <Modal open onClose={onClose} wide title={role ? `Edit role: ${role.name}` : 'New role'} description="Changes take effect on the user's next request."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => m.mutate()} loading={m.isPending} disabled={name.trim().length < 2}>Save role</Button></>}>
      <div className="space-y-4">
        <ErrorNote message={m.error ? errorMessage(m.error) : null} />
        <Field label="Role name" required><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {modules.map((mod) => (
          <div key={mod}>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-fg-muted">{mod}</p>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {permissions.filter((p) => p.module === mod).map((p) => (
                <label key={p.code} className={`flex items-start gap-2 rounded-lg border p-2.5 text-sm ${mine.includes(p.code) ? 'cursor-pointer hover:bg-muted/50' : 'opacity-50'}`} title={mine.includes(p.code) ? '' : 'You cannot grant a permission you do not have'}>
                  <input type="checkbox" className="mt-0.5 h-4 w-4" disabled={!mine.includes(p.code)} checked={perms.includes(p.code)} onChange={(e) => setPerms(e.target.checked ? [...perms, p.code] : perms.filter((x) => x !== p.code))} />
                  <span><span className="block font-mono text-xs">{p.code}</span><span className="block text-xs text-fg-muted">{p.description}</span></span>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

export default function UsersPage() {
  const can = useCan();
  const { data: me } = useMe();
  const [tab, setTab] = useState<'users' | 'roles'>('users');
  const [userDialog, setUserDialog] = useState<any>(null);
  const [pwUser, setPwUser] = useState<any>(null);
  const [roleDialog, setRoleDialog] = useState<any>(null);
  const { data: users, isLoading } = useQuery({ queryKey: ['users'], queryFn: () => api.get('/users') });
  const { data: roles } = useQuery({ queryKey: ['roles'], queryFn: () => api.get('/roles') });
  const { data: permissions } = useQuery({ queryKey: ['permissions'], queryFn: () => api.get('/permissions'), enabled: can('roles.manage', 'users.manage') });
  if (isLoading) return <PageLoader />;
  return (
    <>
      <PageHeader
        title="Users & roles"
        description="Staff accounts for this school and what each role can do"
        actions={tab === 'users' ? can('users.manage') && <Button onClick={() => setUserDialog({})}><Plus className="h-4 w-4" /> Add user</Button> : can('roles.manage') && <Button onClick={() => setRoleDialog({})}><Plus className="h-4 w-4" /> New role</Button>}
      />
      <Card>
        <div className="px-3"><Tabs tabs={[{ value: 'users', label: 'Users', count: users?.length }, { value: 'roles', label: 'Roles', count: roles?.length }]} value={tab} onChange={setTab} /></div>
        {tab === 'users' ? (
          !users?.length ? <EmptyState title="No users" /> : (
            <Table>
              <thead><tr><Th>User</Th><Th>Roles</Th><Th>Status</Th><Th>Last sign-in</Th><Th /></tr></thead>
              <tbody>
                {users.map((u: any) => (
                  <tr key={u.id}>
                    <Td>
                      <div className="flex items-center gap-3">
                        <Avatar name={u.name} size={32} />
                        <span><span className="block font-medium">{u.name}{u.id === me?.user.id && <span className="ml-1.5 text-xs text-fg-muted">(you)</span>}</span><span className="block text-xs text-fg-muted">{u.email}</span></span>
                      </div>
                    </Td>
                    <Td><div className="flex flex-wrap gap-1">{u.roles.map((r: any) => <Badge key={r.id} tone="graduated">{r.name}</Badge>)}</div></Td>
                    <Td><div className="flex items-center gap-1.5"><Badge>{u.status}</Badge>{u.mfaEnabled && <ShieldCheck className="h-4 w-4 text-ok" aria-label="2FA on" />}</div></Td>
                    <Td className="text-fg-muted">{fmtDateTime(u.lastLoginAt)}</Td>
                    <Td className="whitespace-nowrap text-right">
                      {can('users.manage') && u.id !== me?.user.id && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setPwUser(u)}><KeyRound className="h-3.5 w-3.5" /> Password</Button>
                          <Button size="sm" variant="ghost" onClick={() => setUserDialog(u)}>Edit</Button>
                        </>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )
        ) : (
          <Table>
            <thead><tr><Th>Role</Th><Th>Permissions</Th><Th>Users</Th><Th /></tr></thead>
            <tbody>
              {roles?.map((r: any) => (
                <tr key={r.id}>
                  <Td><span className="font-medium">{r.name}</span>{r.isSystem && <span className="ml-2 text-xs text-fg-muted">System</span>}</Td>
                  <Td className="max-w-lg"><div className="flex flex-wrap gap-1">{r.permissions.map((p: string) => <span key={p} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{p}</span>)}</div></Td>
                  <Td>{r.userCount}</Td>
                  <Td className="text-right">{can('roles.manage') && r.key !== 'owner' && <Button size="sm" variant="ghost" onClick={() => setRoleDialog(r)}>Edit</Button>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {userDialog && roles && <UserDialog open onClose={() => setUserDialog(null)} roles={roles} user={userDialog.id ? userDialog : undefined} />}
      {pwUser && <PasswordDialog user={pwUser} onClose={() => setPwUser(null)} />}
      {roleDialog && permissions && <RoleDialog role={roleDialog.id ? roleDialog : undefined} permissions={permissions} mine={me?.permissions ?? []} onClose={() => setRoleDialog(null)} />}
    </>
  );
}
