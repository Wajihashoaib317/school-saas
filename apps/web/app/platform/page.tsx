'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, KeyRound, LogOut, Pencil, Plus } from 'lucide-react';
import { TakhtiLogo } from '@/components/logo';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { createSchoolSchema } from '@school/shared';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, PageLoader, Select, StatCard, Table, Tabs, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { applyServerErrors } from '@/lib/form-errors';
import { fmtDate } from '@/lib/format';

const rs = (paisa: number) => `Rs. ${(paisa / 100).toLocaleString('en-PK')}`;

function SchoolDialog({ plans, onClose }: { plans: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, setError: setFieldError, watch, setValue } = useForm<z.input<typeof createSchoolSchema>>({
    resolver: zodResolver(createSchoolSchema),
    defaultValues: { billingCycle: 'monthly', planId: plans[0]?.id },
  });
  const name = watch('name');
  const [slugTouched, setSlugTouched] = useState(false);
  // The school code follows the name until the admin edits it by hand.
  useEffect(() => {
    if (!slugTouched) setValue('slug', (name ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40));
  }, [name, slugTouched, setValue]);
  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api.post('/platform/schools', v);
      toast.success(`${r.name} onboarded — school code: ${r.slug}`);
      qc.invalidateQueries({ queryKey: ['platform-schools'] });
      onClose();
    } catch (e) {
      setError(applyServerErrors(e, setFieldError));
    }
  });
  const e = formState.errors;
  return (
    <Modal open onClose={onClose} wide title="Onboard a new school" description="Creates the school, a 14-day trial subscription, default roles and the owner account."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={formState.isSubmitting}>Create school</Button></>}>
      <form onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2"><ErrorNote message={error} /></div>
        <Field label="School name" required error={e.name?.message}>
          <Input {...register('name')} />
        </Field>
        <Field label="School code (sign-in)" required error={e.slug?.message} hint="Lowercase letters, digits and hyphens"><Input {...register('slug', { onChange: () => setSlugTouched(true) })} /></Field>
        <Field label="Plan" required error={e.planId?.message}>
          <Select {...register('planId')}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}{p.maxStudents ? ` · ${p.maxStudents} students` : ''}</option>)}</Select>
        </Field>
        <Field label="Billing cycle"><Select {...register('billingCycle')}><option value="monthly">Monthly</option><option value="yearly">Yearly</option></Select></Field>
        <Field label="Owner name" required error={e.ownerName?.message}><Input {...register('ownerName')} /></Field>
        <Field label="Owner email" required error={e.ownerEmail?.message}><Input type="email" {...register('ownerEmail')} /></Field>
        <Field label="Owner temporary password" required error={e.ownerPassword?.message} hint="Share securely; the owner can change it after signing in" className="sm:col-span-2">
          <Input type="password" autoComplete="new-password" {...register('ownerPassword')} />
        </Field>
      </form>
    </Modal>
  );
}

function PlanDialog({ plan, onClose }: { plan?: any; onClose: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState({
    name: plan?.name ?? '',
    monthly: plan ? String(Number(plan.priceMonthly) / 100) : '',
    yearly: plan ? String(Number(plan.priceYearly) / 100) : '',
    max: plan?.maxStudents ? String(plan.maxStudents) : '',
    isActive: plan?.isActive ?? true,
    ai: !!plan?.features?.ai,
  });
  const m = useMutation({
    mutationFn: () => {
      const body = { name: v.name, priceMonthly: Math.round(Number(v.monthly) * 100), priceYearly: Math.round(Number(v.yearly) * 100), maxStudents: v.max ? Number(v.max) : null, features: { ai: v.ai } };
      return plan ? api.put(`/platform/plans/${plan.id}`, { ...body, isActive: v.isActive }) : api.post('/platform/plans', body);
    },
    onSuccess: () => { toast.success(plan ? 'Plan saved' : 'Plan created'); qc.invalidateQueries({ queryKey: ['plans'] }); qc.invalidateQueries({ queryKey: ['platform-schools'] }); onClose(); },
  });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal open onClose={onClose} title={plan ? `Edit plan · ${plan.name}` : 'New subscription plan'}
      description={plan ? 'Changes apply to every school on this plan (e.g. the student limit).' : undefined}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!v.name.trim() || v.monthly === '' || v.yearly === ''} onClick={() => m.mutate()}>{plan ? 'Save plan' : 'Create plan'}</Button></>}>
      <div className="space-y-4">
        <ErrorNote message={m.error ? errorMessage(m.error) : null} />
        <Field label="Name" required><Input value={v.name} onChange={set('name')} placeholder="Standard" /></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Monthly price (Rs.)" required><Input type="number" min={0} value={v.monthly} onChange={set('monthly')} /></Field>
          <Field label="Yearly price (Rs.)" required><Input type="number" min={0} value={v.yearly} onChange={set('yearly')} /></Field>
        </div>
        <Field label="Max active students" hint="Leave blank for unlimited"><Input type="number" min={1} value={v.max} onChange={set('max')} /></Field>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={v.ai} onChange={(e) => setV({ ...v, ai: e.target.checked })} aria-label="Includes AI assistant" />
          <span>Includes AI assistant<span className="block text-xs text-fg-muted">Schools on this plan can ask the AI questions. Each question costs you a little on Anthropic.</span></span>
        </label>
        {plan && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />
            Available for new schools
          </label>
        )}
      </div>
    </Modal>
  );
}

const addPeriod = (iso: string, cycle: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  if (cycle === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
};

function ManageSchoolDialog({ schoolId, plans, onClose }: { schoolId: string; plans: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ['platform-school', schoolId], queryFn: () => api.get(`/platform/schools/${schoolId}`) });
  const [tab, setTab] = useState<'details' | 'subscription' | 'owner'>('details');
  const [d, setD] = useState<any>(null);
  const [sub, setSub] = useState<any>(null);
  const [pw, setPw] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!data) return;
    const s = data.school;
    setD((x: any) => x ?? { name: s.name, phone: s.phone ?? '', email: s.email ?? '', address: s.address ?? '', timezone: s.timezone });
    const today = new Date().toLocaleDateString('en-CA');
    const cur = data.subscription;
    setSub((x: any) => x ?? { planId: cur?.planId ?? plans[0]?.id, billingCycle: cur?.billingCycle ?? 'monthly', status: 'active', periodStart: today, periodEnd: addPeriod(today, cur?.billingCycle ?? 'monthly'), note: '' });
  }, [data, plans]);
  const refresh = () => { qc.invalidateQueries({ queryKey: ['platform-school', schoolId] }); qc.invalidateQueries({ queryKey: ['platform-schools'] }); };
  const saveDetails = useMutation({ mutationFn: () => api.put(`/platform/schools/${schoolId}`, d), onSuccess: () => { toast.success('School details saved'); refresh(); } });
  const saveSub = useMutation({ mutationFn: () => api.put(`/platform/schools/${schoolId}/subscription`, sub), onSuccess: (r: any) => { toast.success(`Subscription saved · school is ${r.schoolStatus}`); refresh(); } });
  const resetPw = useMutation({
    mutationFn: (userId: string) => api.post(`/platform/schools/${schoolId}/owner-password`, { userId, password: pw[userId] }),
    onSuccess: (_, userId) => { toast.success('Password changed. Share it with the owner privately.'); setPw({ ...pw, [userId]: '' }); },
  });
  const usablePlans = plans.filter((p) => p.isActive || p.id === sub?.planId);
  return (
    <Modal open wide onClose={onClose} title={data ? `Manage · ${data.school.name}` : 'Manage school'}>
      {isLoading || !d || !sub ? <PageLoader /> : error ? <ErrorNote message={errorMessage(error)} /> : (
        <div className="space-y-4">
          <p className="text-sm text-fg-muted">School code: <span className="font-mono font-semibold text-fg">{data.school.slug}</span> (cannot be changed: users sign in with it) · Status: <Badge>{data.school.status}</Badge></p>
          <Tabs value={tab} onChange={setTab} tabs={[{ value: 'details', label: 'Details' }, { value: 'subscription', label: 'Subscription' }, { value: 'owner', label: 'Owner login' }]} />
          {tab === 'details' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><ErrorNote message={saveDetails.error ? errorMessage(saveDetails.error) : null} /></div>
              <Field label="School name" required className="sm:col-span-2"><Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
              <Field label="Phone"><Input value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} /></Field>
              <Field label="Email"><Input value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} /></Field>
              <Field label="Address" className="sm:col-span-2"><Input value={d.address} onChange={(e) => setD({ ...d, address: e.target.value })} /></Field>
              <div className="sm:col-span-2"><Button loading={saveDetails.isPending} disabled={!d.name.trim()} onClick={() => saveDetails.mutate()}>Save details</Button></div>
            </div>
          )}
          {tab === 'subscription' && (
            <div className="space-y-4">
              {data.subscription && (
                <p className="text-sm">Current: <b>{data.subscription.planName}</b> · {data.subscription.billingCycle} · {data.subscription.status} · {fmtDate(data.subscription.periodStart)} – <b>{fmtDate(data.subscription.periodEnd)}</b></p>
              )}
              <ErrorNote message={saveSub.error ? errorMessage(saveSub.error) : null} />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Plan" required><Select value={sub.planId} onChange={(e) => setSub({ ...sub, planId: e.target.value })}>{usablePlans.map((p) => <option key={p.id} value={p.id}>{p.name} · {rs(Number(p.priceMonthly))}/month</option>)}</Select></Field>
                <Field label="Billing" required>
                  <Select value={sub.billingCycle} onChange={(e) => setSub({ ...sub, billingCycle: e.target.value, periodEnd: addPeriod(sub.periodStart, e.target.value) })}>
                    <option value="monthly">Monthly</option><option value="yearly">Yearly</option>
                  </Select>
                </Field>
                <Field label="Status" required hint="Active = paid. Trial = free trial. Past due = payment late.">
                  <Select value={sub.status} onChange={(e) => setSub({ ...sub, status: e.target.value })}>
                    <option value="active">Active (paid)</option><option value="trial">Trial</option><option value="past_due">Past due</option><option value="cancelled">Cancelled</option>
                  </Select>
                </Field>
                <div />
                <Field label="From" required><Input type="date" value={sub.periodStart} onChange={(e) => setSub({ ...sub, periodStart: e.target.value, periodEnd: addPeriod(e.target.value, sub.billingCycle) })} /></Field>
                <Field label="Until" required error={saveSub.error && (saveSub.error as any).errors?.some((x: any) => x.path === 'periodEnd') ? 'End date must be after start date' : undefined}>
                  <Input type="date" value={sub.periodEnd} onChange={(e) => setSub({ ...sub, periodEnd: e.target.value })} />
                </Field>
              </div>
              <Button loading={saveSub.isPending} onClick={() => saveSub.mutate()}>Save subscription</Button>
              {data.subscriptions.length > 0 && (
                <div>
                  <p className="mb-2 text-sm font-medium">History</p>
                  <Table>
                    <thead><tr><Th>Plan</Th><Th>Billing</Th><Th>Status</Th><Th>Period</Th></tr></thead>
                    <tbody>{data.subscriptions.map((x: any) => <tr key={x.id}><Td>{x.planName}</Td><Td>{x.billingCycle}</Td><Td>{x.status}</Td><Td>{fmtDate(x.periodStart)} – {fmtDate(x.periodEnd)}</Td></tr>)}</tbody>
                  </Table>
                </div>
              )}
            </div>
          )}
          {tab === 'owner' && (
            <div className="space-y-3">
              <p className="text-sm text-fg-muted">If the school owner forgot their password, set a new one here and give it to them privately. They are signed out of all devices.</p>
              <ErrorNote message={resetPw.error ? errorMessage(resetPw.error) : null} />
              {data.owners.map((o: any) => (
                <div key={o.id} className="rounded-xl border p-3">
                  <p className="text-sm font-medium">{o.name} <span className="font-normal text-fg-muted">· {o.email}</span></p>
                  <p className="text-xs text-fg-muted">{o.lastLoginAt ? `Last sign-in ${fmtDate(o.lastLoginAt)}` : 'Never signed in'}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Input type="password" autoComplete="new-password" value={pw[o.id] ?? ''} onChange={(e) => setPw({ ...pw, [o.id]: e.target.value })} placeholder="New password (10+ letters and numbers)" className="max-w-xs" aria-label={`New password for ${o.email}`} />
                    <Button variant="secondary" disabled={(pw[o.id] ?? '').length < 10} loading={resetPw.isPending} onClick={() => resetPw.mutate(o.id)}>Set password</Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const [v, setV] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const m = useMutation({ mutationFn: () => api.put('/platform/me/password', { currentPassword: v.currentPassword, newPassword: v.newPassword }), onSuccess: () => { toast.success('Password changed'); onClose(); } });
  const mismatch = v.confirm !== '' && v.confirm !== v.newPassword;
  return (
    <Modal open onClose={onClose} title="Change my password"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!v.currentPassword || v.newPassword.length < 10 || v.confirm !== v.newPassword} onClick={() => m.mutate()}>Change password</Button></>}>
      <div className="space-y-4">
        <ErrorNote message={m.error ? errorMessage(m.error) : null} />
        <Field label="Current password" required><Input type="password" autoComplete="current-password" value={v.currentPassword} onChange={(e) => setV({ ...v, currentPassword: e.target.value })} /></Field>
        <Field label="New password" required hint="At least 10 characters, letters and numbers"><Input type="password" autoComplete="new-password" value={v.newPassword} onChange={(e) => setV({ ...v, newPassword: e.target.value })} /></Field>
        <Field label="Confirm new password" required error={mismatch ? 'The two passwords are not the same' : undefined}><Input type="password" autoComplete="new-password" value={v.confirm} onChange={(e) => setV({ ...v, confirm: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function AiCard() {
  const [result, setResult] = useState<any>(null);
  const test = useMutation({ mutationFn: () => api.post('/platform/ai/test'), onSuccess: setResult });
  return (
    <Card className="mt-6">
      <CardHeader title="AI assistant" description="Checks the Anthropic key, credit and model with one small request." />
      <div className="space-y-3 p-5 text-sm">
        <Button variant="secondary" loading={test.isPending} onClick={() => test.mutate()}>Test AI</Button>
        <ErrorNote message={test.error ? errorMessage(test.error) : null} />
        {result && (
          <p className={result.ok ? 'text-ok' : 'text-danger'} data-testid="ai-test-result">{result.ok ? '✓ ' : '✗ '}{result.message}</p>
        )}
      </div>
    </Card>
  );
}

function EmailCard() {
  const status = useQuery({ queryKey: ['platform-email'], queryFn: () => api.get('/platform/email') });
  const [to, setTo] = useState('');
  const test = useMutation({ mutationFn: () => api.post('/platform/email/test', { to }), onSuccess: () => toast.success(`Test email sent to ${to}`) });
  return (
    <Card className="mt-6">
      <CardHeader title="Email" description="Used for password reset emails." />
      <div className="space-y-3 p-5 text-sm">
        {status.data && (
          <p>Status: {status.data.configured ? <Badge tone="active" className="normal-case">Working via {status.data.provider}</Badge> : <Badge tone="inactive" className="normal-case">Not set up</Badge>}</p>
        )}
        <ErrorNote message={test.error ? errorMessage(test.error) : null} />
        <div className="flex max-w-md gap-2">
          <Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="your@email.com" aria-label="Test email address" />
          <Button variant="secondary" disabled={!to} loading={test.isPending} onClick={() => test.mutate()}>Send test</Button>
        </div>
      </div>
    </Card>
  );
}

export default function PlatformPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<null | 'school' | 'plan' | 'password'>(null);
  const [editPlan, setEditPlan] = useState<any>(null);
  const [manage, setManage] = useState<string | null>(null);
  const me = useQuery({ queryKey: ['platform-me'], queryFn: () => api.get('/platform/me') });
  const schools = useQuery({ queryKey: ['platform-schools'], queryFn: () => api.get('/platform/schools'), enabled: !!me.data });
  const plans = useQuery({ queryKey: ['plans'], queryFn: () => api.get('/platform/plans'), enabled: !!me.data });
  const status = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api.patch(`/platform/schools/${id}/status`, { status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['platform-schools'] }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!me.data || schools.isLoading) return <PageLoader />;
  const list: any[] = schools.data ?? [];
  const logout = async () => { await api.post('/platform/auth/logout').catch(() => undefined); router.replace('/platform/login'); };

  return (
    <div className="min-h-screen">
      <header className="flex h-16 items-center justify-between border-b bg-surface px-6">
        <div className="flex items-center gap-3"><TakhtiLogo className="text-brand" /><span className="text-sm text-fg-muted">Platform console</span></div>
        <div className="flex items-center gap-3 text-sm"><span className="text-fg-muted">{me.data.email}</span><Button variant="ghost" size="sm" onClick={() => setDialog('password')}><KeyRound className="h-4 w-4" /> Password</Button><Button variant="ghost" size="sm" onClick={logout}><LogOut className="h-4 w-4" /> Sign out</Button></div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-8">
        <PageHeader title="Schools" description="Super Admins see subscriptions and usage counts, never student records."
          actions={<><Button variant="secondary" onClick={() => setDialog('plan')}>New plan</Button><Button onClick={() => setDialog('school')} disabled={!plans.data?.some((p: any) => p.isActive)}><Plus className="h-4 w-4" /> Onboard school</Button></>} />
        <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Schools" value={list.length} />
          <StatCard label="Active / trial" value={`${list.filter((s) => s.status === 'active').length} / ${list.filter((s) => s.status === 'trial').length}`} />
          <StatCard label="Active students" value={list.reduce((a, s) => a + s.activeStudents, 0).toLocaleString()} />
          <StatCard label="Staff users" value={list.reduce((a, s) => a + s.activeUsers, 0)} />
        </div>
        <Card>
          {list.length === 0 ? (
            <EmptyState icon={<Building2 className="h-5 w-5" />} title="No schools yet" description={plans.data?.length ? 'Onboard your first school.' : 'Create a subscription plan first, then onboard a school.'} />
          ) : (
            <Table>
              <thead><tr><Th>School</Th><Th>Plan</Th><Th>Status</Th><Th>Students</Th><Th>Users</Th><Th>Period ends</Th><Th /></tr></thead>
              <tbody>
                {list.map((s) => (
                  <tr key={s.id}>
                    <Td><span className="block font-medium">{s.name}</span><span className="block font-mono text-xs text-fg-muted">{s.slug}</span></Td>
                    <Td>{s.planName ?? '—'}<span className="block text-xs text-fg-muted">{s.billingCycle}</span></Td>
                    <Td><Badge>{s.status}</Badge></Td>
                    <Td className="tabular-nums">{s.activeStudents}{s.maxStudents ? <span className="text-fg-muted"> / {s.maxStudents}</span> : ''}</Td>
                    <Td className="tabular-nums">{s.activeUsers}</Td>
                    <Td>{fmtDate(s.periodEnd)}</Td>
                    <Td className="whitespace-nowrap text-right">
                      <Button size="sm" variant="secondary" onClick={() => setManage(s.id)} aria-label={`Manage ${s.name}`}><Pencil className="h-3.5 w-3.5" /> Manage</Button>
                      {s.status !== 'active' && <Button size="sm" variant="ghost" onClick={() => status.mutate({ id: s.id, status: 'active' })}>Activate</Button>}
                      {s.status !== 'suspended' && (
                        <Button size="sm" variant="ghost" className="text-danger" onClick={() => confirm(`Suspend ${s.name}? All its users are signed out immediately.`) && status.mutate({ id: s.id, status: 'suspended' })}>Suspend</Button>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
        <Card className="mt-6">
          <CardHeader title="Subscription plans" />
          {!plans.data?.length ? <EmptyState title="No plans" description="Create plans with your own prices and student limits." /> : (
            <Table>
              <thead><tr><Th>Plan</Th><Th>Monthly</Th><Th>Yearly</Th><Th>Student limit</Th><Th>AI assistant</Th><Th>Status</Th><Th /></tr></thead>
              <tbody>{plans.data.map((p: any) => (
                <tr key={p.id}>
                  <Td className="font-medium">{p.name}</Td><Td>{rs(Number(p.priceMonthly))}</Td><Td>{rs(Number(p.priceYearly))}</Td><Td>{p.maxStudents ?? 'Unlimited'}</Td>
                  <Td>{p.features?.ai ? <Badge tone="active">included</Badge> : <span className="text-fg-muted">—</span>}</Td>
                  <Td>{p.isActive ? <Badge tone="active">active</Badge> : <Badge tone="cancelled">hidden</Badge>}</Td>
                  <Td className="text-right"><Button size="sm" variant="ghost" onClick={() => setEditPlan(p)} aria-label={`Edit plan ${p.name}`}><Pencil className="h-3.5 w-3.5" /> Edit</Button></Td>
                </tr>
              ))}</tbody>
            </Table>
          )}
        </Card>
        <EmailCard />
        <AiCard />
      </main>
      {dialog === 'school' && plans.data && <SchoolDialog plans={plans.data.filter((p: any) => p.isActive)} onClose={() => setDialog(null)} />}
      {dialog === 'plan' && <PlanDialog onClose={() => setDialog(null)} />}
      {dialog === 'password' && <PasswordDialog onClose={() => setDialog(null)} />}
      {editPlan && <PlanDialog plan={editPlan} onClose={() => setEditPlan(null)} />}
      {manage && plans.data && <ManageSchoolDialog schoolId={manage} plans={plans.data} onClose={() => setManage(null)} />}
    </div>
  );
}
