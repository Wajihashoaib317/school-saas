'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Globe, Lock, Pencil, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Input, Modal, PageLoader, Select, Table, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDate, fmtDateTime } from '@/lib/format';

function ClassSubjectsDialog({ examId, cls, allSubjects, onClose }: { examId: string; cls: any; allSubjects: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState(cls.subjects.map((s: any) => ({ subjectId: s.subjectId, maxMarks: String(s.maxMarks), passMarks: String(s.passMarks), examDate: s.examDate ?? '' })));
  const [adding, setAdding] = useState('');
  const m = useMutation({
    mutationFn: () => api.put(`/exams/${examId}/classes/${cls.id}`, { subjects: rows.map((r: any) => ({ subjectId: r.subjectId, maxMarks: Number(r.maxMarks), passMarks: Number(r.passMarks), examDate: r.examDate || null })) }),
    onSuccess: () => { toast.success(`${cls.name} saved`); qc.invalidateQueries({ queryKey: ['exam', examId] }); onClose(); },
  });
  const name = (id: string) => allSubjects.find((s) => s.id === id)?.name ?? '—';
  const upd = (i: number, k: string, v: string) => setRows(rows.map((r: any, j: number) => (j === i ? { ...r, [k]: v } : r)));
  const unused = allSubjects.filter((s) => !rows.some((r: any) => r.subjectId === s.id));
  return (
    <Modal open wide onClose={onClose} title={`${cls.name} — subjects in this exam`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button></>}>
      <div className="space-y-3">
        <ErrorNote message={m.error ? errorMessage(m.error) : null} />
        <Table>
          <thead><tr><Th>Subject</Th><Th>Total marks</Th><Th>Pass marks</Th><Th>Paper date</Th><Th /></tr></thead>
          <tbody>
            {rows.map((r: any, i: number) => (
              <tr key={r.subjectId}>
                <Td className="font-medium">{name(r.subjectId)}</Td>
                <Td><Input value={r.maxMarks} onChange={(e) => upd(i, 'maxMarks', e.target.value)} inputMode="decimal" className="!w-24" aria-label={`${name(r.subjectId)} total marks`} /></Td>
                <Td><Input value={r.passMarks} onChange={(e) => upd(i, 'passMarks', e.target.value)} inputMode="decimal" className="!w-24" aria-label={`${name(r.subjectId)} pass marks`} /></Td>
                <Td><Input type="date" value={r.examDate} onChange={(e) => upd(i, 'examDate', e.target.value)} className="!w-auto" aria-label={`${name(r.subjectId)} date`} /></Td>
                <Td><Button variant="ghost" onClick={() => setRows(rows.filter((_: any, j: number) => j !== i))} aria-label="Remove subject"><Trash2 className="h-4 w-4" /></Button></Td>
              </tr>
            ))}
          </tbody>
        </Table>
        {unused.length > 0 && (
          <div className="flex gap-2">
            <Select value={adding} onChange={(e) => setAdding(e.target.value)} className="!w-auto" aria-label="Add subject">
              <option value="">Add a subject…</option>{unused.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
            <Button variant="secondary" disabled={!adding} onClick={() => { setRows([...rows, { subjectId: adding, maxMarks: '100', passMarks: '33', examDate: '' }]); setAdding(''); }}>Add</Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

export default function ExamPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ['exam', id], queryFn: () => api.get(`/exams/${id}`) });
  const { data: subj } = useQuery({ queryKey: ['subjects'], queryFn: () => api.get('/subjects') });
  const [editing, setEditing] = useState<any>(null);
  const pub = useMutation({
    mutationFn: (on: boolean) => api.post(`/exams/${id}/${on ? 'publish' : 'unpublish'}`),
    onSuccess: (_, on) => { toast.success(on ? 'Results published' : 'Results unpublished — marks can be changed'); qc.invalidateQueries({ queryKey: ['exam', id] }); qc.invalidateQueries({ queryKey: ['exams'] }); },
  });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <EmptyState title="Could not load this exam" description={errorMessage(error)} />;
  const { exam, classes, sections, access } = data;
  const published = exam.status === 'published';
  const total = sections.reduce((a: any, s: any) => ({ e: a.e + s.entered, x: a.x + s.expected }), { e: 0, x: 0 });
  return (
    <>
      <Link href="/exams" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ChevronLeft className="h-4 w-4" /> Exams</Link>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold">{exam.name}</h1>
            <Badge tone={published ? 'active' : 'inactive'} className="normal-case">{published ? 'Results published' : 'Marks entry open'}</Badge>
          </div>
          <p className="text-sm text-fg-muted">
            {exam.yearName}{exam.startDate && ` · ${fmtDate(exam.startDate)}${exam.endDate ? ' – ' + fmtDate(exam.endDate) : ''}`}
            {published && exam.publishedBy && ` · published by ${exam.publishedBy} on ${fmtDateTime(exam.publishedAt)}`}
          </p>
        </div>
        {access.manage && (published ? (
          <Button variant="secondary" loading={pub.isPending} onClick={() => pub.mutate(false)}><Lock className="h-4 w-4" /> Unpublish to edit marks</Button>
        ) : (
          <Button loading={pub.isPending} disabled={total.e === 0} onClick={() => pub.mutate(true)}><Globe className="h-4 w-4" /> Publish results</Button>
        ))}
      </div>
      <ErrorNote message={pub.error ? errorMessage(pub.error) : null} />
      {!published && total.x > 0 && <p className="mb-4 text-sm text-fg-muted">Marks entered: {total.e} of {total.x} ({Math.round((total.e / total.x) * 100)}%). Publishing locks marks; parents and report cards then show the results.</p>}

      <Card className="mb-6">
        <CardHeader title="Classes" description="Enter marks class by class. Open a class to see results, positions and report cards." />
        {sections.length === 0 ? <EmptyState title="No classes in this exam" description="Add subjects to classes below." /> : (
          <Table>
            <thead><tr><Th>Class</Th><Th className="text-right">Students</Th><Th>Marks entered</Th><Th /></tr></thead>
            <tbody>
              {sections.map((s: any) => {
                const p = s.expected ? Math.round((s.entered / s.expected) * 100) : 0;
                return (
                  <tr key={s.id}>
                    <Td className="font-medium">{s.className} – {s.sectionName}</Td>
                    <Td className="text-right">{s.students}</Td>
                    <Td>
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-32 overflow-hidden rounded-full bg-muted"><div className="h-full bg-brand" style={{ width: `${p}%` }} /></div>
                        <span className="text-xs text-fg-muted">{p}%</span>
                      </div>
                    </Td>
                    <Td className="text-right"><Link href={`/exams/${id}/${s.id}`}><Button size="sm" variant="secondary">{published ? 'View results' : 'Enter marks'}</Button></Link></Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      {access.manage && (
        <Card>
          <CardHeader title="Subjects and marks per class" />
          <Table>
            <thead><tr><Th>Class</Th><Th>Subjects (total / pass)</Th><Th /></tr></thead>
            <tbody>
              {classes.map((c: any) => (
                <tr key={c.id}>
                  <Td className="font-medium">{c.name}</Td>
                  <Td className="text-xs">{c.subjects.length ? c.subjects.map((s: any) => `${s.name} ${s.maxMarks}/${s.passMarks}`).join(' · ') : <span className="text-fg-muted">Not in this exam</span>}</Td>
                  <Td className="text-right">{!published && subj && <Button size="sm" variant="ghost" onClick={() => setEditing(c)} aria-label={`Edit ${c.name} subjects`}><Pencil className="h-4 w-4" /> Edit</Button>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {editing && subj && <ClassSubjectsDialog examId={id} cls={editing} allSubjects={subj.subjects} onClose={() => setEditing(null)} />}
    </>
  );
}
