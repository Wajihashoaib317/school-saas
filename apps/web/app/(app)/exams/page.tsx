'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpenCheck, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { fieldError } from '@/components/staff-dialogs';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, PageLoader, Select, Table, Tabs, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { useCan, useClasses, useYears } from '@/lib/hooks';

function NewExamDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { data: years } = useYears();
  const [v, setV] = useState({ name: '', academicYearId: '', startDate: '', endDate: '' });
  useEffect(() => { if (years && !v.academicYearId) setV((x) => ({ ...x, academicYearId: years.find((y) => y.isCurrent)?.id ?? years[0]?.id ?? '' })); }, [years, v.academicYearId]);
  const m = useMutation({
    mutationFn: () => api.post('/exams', { ...v, startDate: v.startDate || null, endDate: v.endDate || null }),
    onSuccess: (r: any) => { toast.success('Exam created'); qc.invalidateQueries({ queryKey: ['exams'] }); router.push(`/exams/${r.id}`); },
  });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal open onClose={onClose} title="New exam" description="Each class gets its subjects automatically (100 marks, pass 33). You can change them next."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Create exam</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorNote message={m.error && !fieldError(m.error, 'name') ? errorMessage(m.error) : null} /></div>
        <Field label="Exam name" required className="sm:col-span-2" error={fieldError(m.error, 'name')}><Input value={v.name} onChange={set('name')} placeholder="e.g. First Term, Mid Term, Annual Exam" /></Field>
        <Field label="Academic year" required className="sm:col-span-2">
          <Select value={v.academicYearId} onChange={set('academicYearId')}>{years?.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</Select>
        </Field>
        <Field label="Start date"><Input type="date" value={v.startDate} onChange={set('startDate')} /></Field>
        <Field label="End date" error={fieldError(m.error, 'endDate')}><Input type="date" value={v.endDate} onChange={set('endDate')} /></Field>
      </div>
    </Modal>
  );
}

function SubjectsSetup() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['subjects'], queryFn: () => api.get('/subjects') });
  const { data: classes } = useClasses();
  const [name, setName] = useState('');
  const [links, setLinks] = useState<Record<string, Set<string>> | null>(null);
  useEffect(() => {
    if (data && !links) {
      const m: Record<string, Set<string>> = {};
      for (const l of data.classSubjects) (m[l.classId] ??= new Set()).add(l.subjectId);
      setLinks(m);
    }
  }, [data, links]);
  const add = useMutation({
    mutationFn: () => api.post('/subjects', { name, sortOrder: (data?.subjects.length ?? 0) + 1 }),
    onSuccess: () => { setName(''); qc.invalidateQueries({ queryKey: ['subjects'] }); },
  });
  const save = useMutation({
    mutationFn: async () => { for (const c of classes ?? []) await api.put(`/classes/${c.id}/subjects`, { subjectIds: [...(links?.[c.id] ?? [])] }); },
    onSuccess: () => { toast.success('Class subjects saved'); qc.invalidateQueries({ queryKey: ['subjects'] }); },
  });
  if (!data || !classes || !links) return <PageLoader />;
  const toggle = (c: string, s: string) => {
    const next = { ...links, [c]: new Set(links[c] ?? []) };
    next[c].has(s) ? next[c].delete(s) : next[c].add(s);
    setLinks(next);
  };
  return (
    <div className="space-y-4 p-5">
      <ErrorNote message={add.error ? errorMessage(add.error) : save.error ? errorMessage(save.error) : null} />
      <div className="flex max-w-md gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New subject, e.g. Islamiat" aria-label="New subject" onKeyDown={(e) => e.key === 'Enter' && name.trim() && add.mutate()} />
        <Button variant="secondary" disabled={!name.trim()} loading={add.isPending} onClick={() => add.mutate()}><Plus className="h-4 w-4" /> Add</Button>
      </div>
      {data.subjects.length === 0 ? <p className="text-sm text-fg-muted">Add your subjects first (English, Urdu, Mathematics, Science, Islamiat…).</p> : (
        <>
          <p className="text-sm text-fg-muted">Tick the subjects taught in each class.</p>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead><tr className="border-b bg-muted/40"><th className="px-3 py-2 text-left font-medium">Class</th>{data.subjects.map((s: any) => <th key={s.id} className="px-2 py-2 text-center font-medium">{s.name}</th>)}</tr></thead>
              <tbody>
                {classes.map((c) => (
                  <tr key={c.id} className="border-b">
                    <td className="whitespace-nowrap px-3 py-2 font-medium">{c.name}</td>
                    {data.subjects.map((s: any) => (
                      <td key={s.id} className="text-center"><input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={!!links[c.id]?.has(s.id)} onChange={() => toggle(c.id, s.id)} aria-label={`${c.name} ${s.name}`} /></td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button loading={save.isPending} onClick={() => save.mutate()}>Save class subjects</Button>
        </>
      )}
    </div>
  );
}

function GradeScale() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['grade-scale'], queryFn: () => api.get('/grade-scale') });
  const [bands, setBands] = useState<any[] | null>(null);
  useEffect(() => { if (data && !bands) setBands(data.bands.map((b: any) => ({ ...b, minPercent: String(b.minPercent), remark: b.remark ?? '' }))); }, [data, bands]);
  const save = useMutation({
    mutationFn: () => api.put('/grade-scale', { bands: bands!.map((b) => ({ grade: b.grade, minPercent: Number(b.minPercent), remark: b.remark })) }),
    onSuccess: () => { toast.success('Grading scale saved'); qc.invalidateQueries({ queryKey: ['grade-scale'] }); },
  });
  if (!bands) return <PageLoader />;
  const upd = (i: number, k: string, v: string) => setBands(bands.map((b, j) => (j === i ? { ...b, [k]: v } : b)));
  return (
    <div className="max-w-xl space-y-3 p-5">
      <p className="text-sm text-fg-muted">Grade from percentage. Pass / fail is decided per subject by its pass marks.</p>
      <ErrorNote message={save.error ? errorMessage(save.error) : null} />
      {bands.map((b, i) => (
        <div key={i} className="flex gap-2">
          <Input value={b.grade} onChange={(e) => upd(i, 'grade', e.target.value)} className="!w-20" aria-label="Grade" />
          <Input value={b.minPercent} onChange={(e) => upd(i, 'minPercent', e.target.value)} inputMode="decimal" className="!w-28" aria-label="From %" />
          <Input value={b.remark} onChange={(e) => upd(i, 'remark', e.target.value)} placeholder="Remark" aria-label="Remark" />
          <Button variant="ghost" onClick={() => setBands(bands.filter((_, j) => j !== i))} aria-label="Remove grade"><Trash2 className="h-4 w-4" /></Button>
        </div>
      ))}
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => setBands([...bands, { grade: '', minPercent: '0', remark: '' }])}><Plus className="h-4 w-4" /> Add grade</Button>
        <Button loading={save.isPending} onClick={() => save.mutate()}>Save grading</Button>
      </div>
    </div>
  );
}

export default function ExamsPage() {
  const can = useCan();
  const [tab, setTab] = useState<'exams' | 'subjects' | 'grades'>('exams');
  const [adding, setAdding] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['exams'], queryFn: () => api.get('/exams') });
  const manage = can('exams.manage');
  return (
    <>
      <PageHeader title="Exams & results" description="Marks entry, grades, positions and report cards"
        actions={manage && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New exam</Button>} />
      <Card>
        {manage && <div className="px-4"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'exams', label: 'Exams' }, { value: 'subjects', label: 'Subjects' }, { value: 'grades', label: 'Grading scale' }]} /></div>}
        {tab === 'subjects' ? <SubjectsSetup /> : tab === 'grades' ? <GradeScale /> : isLoading ? <PageLoader /> : !data?.items.length ? (
          <EmptyState icon={<BookOpenCheck className="h-5 w-5" />} title="No exams yet"
            description={manage ? 'First add subjects (Subjects tab), then create an exam.' : 'The principal has not created an exam yet.'}
            action={manage && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> New exam</Button>} />
        ) : (
          <Table>
            <thead><tr><Th>Exam</Th><Th>Dates</Th><Th>Classes</Th><Th>Marks entered</Th><Th>Status</Th></tr></thead>
            <tbody>
              {data.items.map((e: any) => (
                <tr key={e.id} className="hover:bg-muted/50">
                  <Td><Link href={`/exams/${e.id}`} className="font-medium hover:underline">{e.name}</Link><span className="block text-xs text-fg-muted">{e.yearName}</span></Td>
                  <Td>{e.startDate ? `${fmtDate(e.startDate)}${e.endDate ? ' – ' + fmtDate(e.endDate) : ''}` : '—'}</Td>
                  <Td>{e.classes}</Td>
                  <Td>{e.expected ? `${Math.min(100, Math.round((e.entered / e.expected) * 100))}%` : '—'}<span className="block text-xs text-fg-muted">{e.entered} of {e.expected}</span></Td>
                  <Td><Badge tone={e.status === 'published' ? 'active' : 'inactive'} className="normal-case">{e.status === 'published' ? 'Results published' : 'Marks entry open'}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {adding && <NewExamDialog onClose={() => setAdding(false)} />}
    </>
  );
}
