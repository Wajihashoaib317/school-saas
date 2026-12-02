'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, LogOut, Plus } from 'lucide-react';
import { TakhtiLogo } from '@/components/logo';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { createSchoolSchema } from '@school/shared';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, PageLoader, Select, StatCard, Table, Td, Th } from '@/components/ui';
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

function PlanDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState({ name: '', monthly: '', yearly: '', max: '' });
  const m = useMutation({
    mutationFn: () => api.post('/platform/plans', { name: v.name, priceMonthly: Math.round(Number(v.monthly) * 100), priceYearly: Math.round(Number(v.yearly) * 100), maxStudents: v.max ? Number(v.max) : null }),
    onSuccess: () => { toast.success('Plan created'); qc.invalidateQueries({ queryKey: ['plans'] }); onClose(); },
  });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal open onClose={onClose} title="New subscription plan"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!v.name || v.monthly === '' || v.yearly === ''} onClick={() => m.mutate()}>Create plan</Button></>}>
      <div className="space-y-4">
        <ErrorNote message={m.error ? errorMessage(m.error) : null} />
        <Field label="Name" required><Input value={v.name} onChange={set('name')} placeholder="Standard" /></Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Monthly price (Rs.)" required><Input type="number" min={0} value={v.monthly} onChange={set('monthly')} /></Field>
          <Field label="Yearly price (Rs.)" required><Input type="number" min={0} value={v.yearly} onChange={set('yearly')} /></Field>
        </div>
        <Field label="Max active students" hint="Leave blank for unlimited"><Input type="number" min={1} value={v.max} onChange={set('max')} /></Field>
      </div>
    </Modal>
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
  const [dialog, setDialog] = useState<null | 'school' | 'plan'>(null);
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
        <div className="flex items-center gap-3 text-sm"><span className="text-fg-muted">{me.data.email}</span><Button variant="ghost" size="sm" onClick={logout}><LogOut className="h-4 w-4" /> Sign out</Button></div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-8">
        <PageHeader title="Schools" description="Super Admins see subscriptions and usage counts, never student records."
          actions={<><Button variant="secondary" onClick={() => setDialog('plan')}>New plan</Button><Button onClick={() => setDialog('school')} disabled={!plans.data?.length}><Plus className="h-4 w-4" /> Onboard school</Button></>} />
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
              <thead><tr><Th>Plan</Th><Th>Monthly</Th><Th>Yearly</Th><Th>Student limit</Th></tr></thead>
              <tbody>{plans.data.map((p: any) => <tr key={p.id}><Td className="font-medium">{p.name}</Td><Td>{rs(Number(p.priceMonthly))}</Td><Td>{rs(Number(p.priceYearly))}</Td><Td>{p.maxStudents ?? 'Unlimited'}</Td></tr>)}</tbody>
            </Table>
          )}
        </Card>
        <EmailCard />
      </main>
      {dialog === 'school' && plans.data && <SchoolDialog plans={plans.data} onClose={() => setDialog(null)} />}
      {dialog === 'plan' && <PlanDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
