'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus, Trash2, UserCheck } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { academicYearSchema } from '@school/shared';
import { Badge, Button, Card, DL, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, PageLoader, Select, Table, Tabs, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { ClassRow, useCan, useClasses, useYears } from '@/lib/hooks';

type Tab = 'profile' | 'years' | 'classes' | 'teachers';

function ProfileTab() {
  const qc = useQueryClient();
  const can = useCan();
  const { data } = useQuery({ queryKey: ['school'], queryFn: () => api.get('/school') });
  const [form, setForm] = useState<any>(null);
  const save = useMutation({
    mutationFn: (v: any) => api.patch('/school', v),
    onSuccess: () => {
      toast.success('School profile saved');
      qc.invalidateQueries({ queryKey: ['school'] });
      qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
  if (!data) return <PageLoader />;
  const v = form ?? { name: data.name, address: data.address ?? '', phone: data.phone ?? '', email: data.email ?? '' };
  const set = (k: string) => (e: any) => setForm({ ...v, [k]: e.target.value });
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <ErrorNote message={save.error ? errorMessage(save.error) : null} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="School name" required className="sm:col-span-2"><Input value={v.name} onChange={set('name')} disabled={!can('settings.manage')} /></Field>
          <Field label="Phone"><Input value={v.phone} onChange={set('phone')} disabled={!can('settings.manage')} /></Field>
          <Field label="Email"><Input type="email" value={v.email} onChange={set('email')} disabled={!can('settings.manage')} /></Field>
          <Field label="Address" className="sm:col-span-2"><Input value={v.address} onChange={set('address')} disabled={!can('settings.manage')} /></Field>
        </div>
        {can('settings.manage') && <Button onClick={() => save.mutate(v)} loading={save.isPending} disabled={!form}>Save profile</Button>}
      </div>
      <div className="rounded-xl border bg-muted/40 p-4">
        <p className="mb-3 text-sm font-semibold">Subscription</p>
        <DL items={[['School code', <span key="s" className="font-mono">{data.slug}</span>], ['Plan', data.planName ?? '—'], ['Status', <Badge key="b">{data.status}</Badge>], ['Renews / ends', fmtDate(data.periodEnd)], ['Student seats', data.maxStudents ?? 'Unlimited']]} />
      </div>
    </div>
  );
}

function YearsTab() {
  const qc = useQueryClient();
  const can = useCan();
  const { data: years } = useYears();
  const [open, setOpen] = useState(false);
  const { register, handleSubmit, formState, reset } = useForm<z.input<typeof academicYearSchema>>({ resolver: zodResolver(academicYearSchema) });
  const create = useMutation({
    mutationFn: (v: any) => api.post('/academic-years', v),
    onSuccess: () => { toast.success('Academic year added'); qc.invalidateQueries({ queryKey: ['years'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); reset(); setOpen(false); },
  });
  const setCurrent = useMutation({
    mutationFn: (id: string) => api.post(`/academic-years/${id}/set-current`),
    onSuccess: () => { toast.success('Current year changed'); qc.invalidateQueries({ queryKey: ['years'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <>
      {can('settings.manage') && <div className="mb-4 flex justify-end"><Button size="sm" onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> Add academic year</Button></div>}
      {!years?.length ? (
        <EmptyState title="No academic years" description="Add the current session, e.g. 2026-27 from 1 April to 31 March. The first year becomes current automatically." />
      ) : (
        <Table>
          <thead><tr><Th>Name</Th><Th>Starts</Th><Th>Ends</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>
            {years.map((y) => (
              <tr key={y.id}>
                <Td className="font-medium">{y.name}</Td>
                <Td>{fmtDate(y.startDate)}</Td>
                <Td>{fmtDate(y.endDate)}</Td>
                <Td>{y.isCurrent ? <Badge tone="active">Current</Badge> : <span className="text-fg-muted">—</span>}</Td>
                <Td className="text-right">
                  {!y.isCurrent && can('settings.manage') && (
                    <Button size="sm" variant="ghost" onClick={() => confirm(`Make ${y.name} the current year? New admissions will go into it.`) && setCurrent.mutate(y.id)}>
                      <CheckCircle2 className="h-4 w-4" /> Make current
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Add academic year"
        footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button loading={create.isPending} onClick={handleSubmit((v) => create.mutate(v))}>Add year</Button></>}>
        <div className="space-y-4">
          <ErrorNote message={create.error ? errorMessage(create.error) : null} />
          <Field label="Name" required error={formState.errors.name?.message}><Input placeholder="2026-27" {...register('name')} /></Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Start date" required error={formState.errors.startDate?.message}><Input type="date" {...register('startDate')} /></Field>
            <Field label="End date" required error={formState.errors.endDate?.message}><Input type="date" {...register('endDate')} /></Field>
          </div>
          <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" {...register('isCurrent')} /> Make this the current year</label>
        </div>
      </Modal>
    </>
  );
}

function ClassesTab() {
  const qc = useQueryClient();
  const can = useCan();
  const { data: classes } = useClasses();
  const [newClass, setNewClass] = useState({ name: '', sortOrder: '' });
  const [sectionFor, setSectionFor] = useState<ClassRow | null>(null);
  const [section, setSection] = useState({ name: '', capacity: '' });
  const inval = () => { qc.invalidateQueries({ queryKey: ['classes'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };
  const addClass = useMutation({
    mutationFn: () => api.post('/classes', { name: newClass.name, sortOrder: Number(newClass.sortOrder || (classes?.length ?? 0) + 1) }),
    onSuccess: () => { toast.success('Class added'); setNewClass({ name: '', sortOrder: '' }); inval(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const addSection = useMutation({
    mutationFn: () => api.post('/sections', { classId: sectionFor!.id, name: section.name, capacity: section.capacity ? Number(section.capacity) : null }),
    onSuccess: () => { toast.success('Section added'); setSection({ name: '', capacity: '' }); setSectionFor(null); inval(); },
  });
  const delSection = useMutation({ mutationFn: (id: string) => api.del(`/sections/${id}`), onSuccess: inval, onError: (e) => toast.error(errorMessage(e)) });
  const delClass = useMutation({ mutationFn: (id: string) => api.del(`/classes/${id}`), onSuccess: inval, onError: (e) => toast.error(errorMessage(e)) });
  const manage = can('settings.manage');
  return (
    <div className="space-y-4">
      {manage && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); addClass.mutate(); }}>
          <Field label="New class name"><Input placeholder="Class 8" value={newClass.name} onChange={(e) => setNewClass({ ...newClass, name: e.target.value })} /></Field>
          <Field label="Order"><Input type="number" className="w-24" value={newClass.sortOrder} onChange={(e) => setNewClass({ ...newClass, sortOrder: e.target.value })} /></Field>
          <Button type="submit" disabled={!newClass.name.trim()} loading={addClass.isPending}><Plus className="h-4 w-4" /> Add class</Button>
        </form>
      )}
      {!classes?.length ? (
        <EmptyState title="No classes yet" description="Add classes (e.g. Nursery, Class 1 … Class 10), then add sections A, B… to each." />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {classes.map((c) => (
            <div key={c.id} className="rounded-xl border p-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="font-semibold">{c.name}</p>
                {manage && (
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" aria-label={`Add section to ${c.name}`} onClick={() => setSectionFor(c)}><Plus className="h-3.5 w-3.5" /> Section</Button>
                    {c.sections.length === 0 && <Button size="sm" variant="ghost" aria-label="Delete class" onClick={() => confirm(`Delete ${c.name}?`) && delClass.mutate(c.id)}><Trash2 className="h-3.5 w-3.5" /></Button>}
                  </div>
                )}
              </div>
              {c.sections.length === 0 ? (
                <p className="text-sm text-fg-muted">No sections</p>
              ) : (
                <ul className="space-y-1.5">
                  {c.sections.map((s) => (
                    <li key={s.id} className="flex items-center justify-between rounded-lg bg-muted/60 px-3 py-2 text-sm">
                      <span className="font-medium">Section {s.name}</span>
                      <span className="flex items-center gap-2 text-fg-muted">
                        {s.studentCount}{s.capacity ? ` / ${s.capacity}` : ''} students
                        {manage && s.studentCount === 0 && (
                          <button aria-label={`Delete section ${s.name}`} className="hover:text-danger" onClick={() => confirm(`Delete section ${s.name}?`) && delSection.mutate(s.id)}><Trash2 className="h-3.5 w-3.5" /></button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
      <Modal open={!!sectionFor} onClose={() => setSectionFor(null)} title={`Add section to ${sectionFor?.name}`}
        footer={<><Button variant="secondary" onClick={() => setSectionFor(null)}>Cancel</Button><Button disabled={!section.name.trim()} loading={addSection.isPending} onClick={() => addSection.mutate()}>Add section</Button></>}>
        <div className="space-y-4">
          <ErrorNote message={addSection.error ? errorMessage(addSection.error) : null} />
          <Field label="Section name" required><Input placeholder="A" value={section.name} onChange={(e) => setSection({ ...section, name: e.target.value })} /></Field>
          <Field label="Capacity" hint="Optional. Admissions stop when the section is full."><Input type="number" min={1} value={section.capacity} onChange={(e) => setSection({ ...section, capacity: e.target.value })} /></Field>
        </div>
      </Modal>
    </div>
  );
}

function TeachersTab() {
  const qc = useQueryClient();
  const can = useCan();
  const { data: classes } = useClasses();
  const { data: assignments } = useQuery({ queryKey: ['assignments'], queryFn: () => api.get('/teacher-assignments') });
  const { data: users } = useQuery({ queryKey: ['users'], queryFn: () => api.get('/users'), enabled: can('users.read', 'users.manage') });
  const [userId, setUserId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const teachers = (users ?? []).filter((u: any) => u.status === 'active' && u.roles.some((r: any) => r.key === 'teacher'));
  const inval = () => qc.invalidateQueries({ queryKey: ['assignments'] });
  const assign = useMutation({ mutationFn: () => api.post('/teacher-assignments', { userId, sectionId }), onSuccess: () => { toast.success('Teacher assigned'); inval(); }, onError: (e) => toast.error(errorMessage(e)) });
  const remove = useMutation({ mutationFn: (v: any) => api.post('/teacher-assignments/remove', v), onSuccess: inval });
  return (
    <div className="space-y-4">
      <p className="text-sm text-fg-muted">Teachers only see students of the sections assigned to them.</p>
      {can('settings.manage') && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Teacher">
            <Select value={userId} onChange={(e) => setUserId(e.target.value)} className="min-w-[200px]">
              <option value="">Choose teacher</option>
              {teachers.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </Field>
          <Field label="Section">
            <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="min-w-[180px]">
              <option value="">Choose section</option>
              {(classes ?? []).flatMap((c) => c.sections.map((s) => <option key={s.id} value={s.id}>{c.name} - {s.name}</option>))}
            </Select>
          </Field>
          <Button disabled={!userId || !sectionId} loading={assign.isPending} onClick={() => assign.mutate()}><UserCheck className="h-4 w-4" /> Assign</Button>
        </div>
      )}
      {!assignments?.length ? (
        <EmptyState title="No assignments yet" description="Create teacher accounts in Users & roles, then assign their sections here." />
      ) : (
        <Table>
          <thead><tr><Th>Teacher</Th><Th>Section</Th><Th /></tr></thead>
          <tbody>
            {assignments.map((a: any) => (
              <tr key={a.userId + a.sectionId}>
                <Td className="font-medium">{a.userName}</Td>
                <Td>{a.sectionLabel}</Td>
                <Td className="text-right">{can('settings.manage') && <Button size="sm" variant="ghost" onClick={() => remove.mutate({ userId: a.userId, sectionId: a.sectionId })}>Remove</Button>}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}

export default function SchoolSettingsPage() {
  const [tab, setTab] = useState<Tab>('profile');
  return (
    <>
      <PageHeader title="School settings" description="Profile, academic years, classes and teacher assignments" />
      <Card>
        <div className="px-3"><Tabs tabs={[{ value: 'profile', label: 'Profile' }, { value: 'years', label: 'Academic years' }, { value: 'classes', label: 'Classes & sections' }, { value: 'teachers', label: 'Teacher assignments' }]} value={tab} onChange={setTab} /></div>
        <div className="p-5">
          {tab === 'profile' && <ProfileTab />}
          {tab === 'years' && <YearsTab />}
          {tab === 'classes' && <ClassesTab />}
          {tab === 'teachers' && <TeachersTab />}
        </div>
      </Card>
    </>
  );
}

