'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, FileText, Printer } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge, Button, Card, EmptyState, ErrorNote, Input, PageLoader, StatCard, Table, Tabs, Td, Th, cn } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

type Row = { marks: string; absent: boolean };

function MarksEntry({ data, examId, sectionId }: { data: any; examId: string; sectionId: string }) {
  const qc = useQueryClient();
  const [subjectId, setSubjectId] = useState<string>(data.subjects[0]?.subjectId ?? '');
  const subject = data.subjects.find((s: any) => s.subjectId === subjectId);
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setRows(Object.fromEntries(data.students.map((s: any) => {
      const c = s.marks[subjectId];
      return [s.id, { marks: c?.marks != null ? String(c.marks) : '', absent: !!c?.absent }];
    })));
    setDirty(false);
  }, [data, subjectId]);
  const save = useMutation({
    mutationFn: () => api.put(`/exams/${examId}/sections/${sectionId}/marks`, {
      subjectId,
      entries: data.students.map((s: any) => ({ studentId: s.id, marks: rows[s.id]?.absent || rows[s.id]?.marks === '' ? null : Number(rows[s.id]?.marks), absent: !!rows[s.id]?.absent })),
    }),
    onSuccess: () => { toast.success(`${subject?.name} marks saved`); setDirty(false); qc.invalidateQueries({ queryKey: ['exam-sheet', examId, sectionId] }); qc.invalidateQueries({ queryKey: ['exam', examId] }); },
  });
  if (!data.subjects.length) return <EmptyState title="No subjects for this class in this exam" />;
  const invalid = Object.values(rows).some((r) => !r.absent && r.marks !== '' && (Number.isNaN(Number(r.marks)) || Number(r.marks) < 0 || Number(r.marks) > subject.maxMarks));
  return (
    <div className="p-4">
      <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Subject">
        {data.subjects.map((s: any) => {
          const done = data.students.filter((st: any) => st.marks[s.subjectId]?.marks != null || st.marks[s.subjectId]?.absent).length;
          return (
            <button key={s.subjectId} role="tab" aria-selected={s.subjectId === subjectId} onClick={() => setSubjectId(s.subjectId)}
              className={cn('rounded-lg border px-3 py-1.5 text-sm', s.subjectId === subjectId ? 'border-brand bg-brand/10 font-medium text-brand' : 'hover:bg-muted')}>
              {s.name} <span className="text-xs text-fg-muted">{done}/{data.students.length}</span>
            </button>
          );
        })}
      </div>
      <p className="mb-3 text-sm text-fg-muted">{subject.name}: out of <b>{subject.maxMarks}</b>, pass marks <b>{subject.passMarks}</b>. Leave empty if not marked yet.</p>
      {!data.canEnter && <div className="mb-3 rounded-lg border border-warn/30 bg-warn/5 px-4 py-2.5 text-sm">{data.exam.status === 'published' ? 'Results are published, so marks are locked.' : 'You can view but not enter marks for this class.'}</div>}
      <ErrorNote message={save.error ? errorMessage(save.error) : null} />
      <Table>
        <thead><tr><Th>Roll</Th><Th>Student</Th><Th>Marks</Th><Th>Absent</Th></tr></thead>
        <tbody>
          {data.students.map((s: any) => {
            const r = rows[s.id] ?? { marks: '', absent: false };
            const bad = !r.absent && r.marks !== '' && (Number.isNaN(Number(r.marks)) || Number(r.marks) > subject.maxMarks || Number(r.marks) < 0);
            const fail = !r.absent && r.marks !== '' && !bad && Number(r.marks) < subject.passMarks;
            return (
              <tr key={s.id}>
                <Td className="w-14 text-fg-muted">{s.rollNo ?? '—'}</Td>
                <Td><span className="font-medium">{s.fullName}</span><span className="block text-xs text-fg-muted">{s.studentCode}</span></Td>
                <Td>
                  <Input value={r.absent ? '' : r.marks} disabled={!data.canEnter || r.absent} inputMode="decimal" invalid={bad} aria-label={`Marks for ${s.fullName}`}
                    className={cn('!w-24', fail && 'text-danger')}
                    onChange={(e) => { setRows({ ...rows, [s.id]: { ...r, marks: e.target.value } }); setDirty(true); }} />
                  {bad && <span className="block text-xs text-danger">0 – {subject.maxMarks}</span>}
                </Td>
                <Td><input type="checkbox" className="h-4 w-4" disabled={!data.canEnter} checked={r.absent} aria-label={`${s.fullName} absent`}
                  onChange={(e) => { setRows({ ...rows, [s.id]: { marks: '', absent: e.target.checked } }); setDirty(true); }} /></Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {data.canEnter && (
        <div className="sticky bottom-0 mt-3 flex items-center justify-between border-t bg-surface py-3">
          <span className="text-sm text-fg-muted">{dirty ? 'Not saved yet' : 'Saved'}</span>
          <Button disabled={invalid} loading={save.isPending} onClick={() => save.mutate()}>Save {subject.name} marks</Button>
        </div>
      )}
    </div>
  );
}

function Remark({ examId, sectionId, student, canEdit }: { examId: string; sectionId: string; student: any; canEdit: boolean }) {
  const [v, setV] = useState(student.remark ?? '');
  const m = useMutation({ mutationFn: () => api.put(`/exams/${examId}/sections/${sectionId}/remarks`, { studentId: student.id, remark: v }), onSuccess: () => toast.success('Remark saved') });
  if (!canEdit) return <span className="text-xs">{student.remark ?? '—'}</span>;
  return <Input value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== (student.remark ?? '') && m.mutate()} placeholder="Teacher's remark" className="!h-8 min-w-[160px] text-xs" aria-label={`Remark for ${student.fullName}`} />;
}

function Results({ data, examId, sectionId }: { data: any; examId: string; sectionId: string }) {
  const s = data.summary;
  return (
    <div className="p-4">
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 print:hidden">
        <StatCard label="Results complete" value={`${s.complete} / ${s.students}`} />
        <StatCard label="Passed" value={s.passed} hint={s.complete ? `${Math.round((s.passed / s.complete) * 100)}% pass rate` : undefined} />
        <StatCard label="Class average" value={s.average != null ? `${s.average}%` : '—'} />
        <StatCard label="Highest" value={s.highest != null ? `${s.highest}%` : '—'} />
      </div>
      <div className="mb-3 flex flex-wrap gap-2 print:hidden">
        <Button variant="secondary" size="sm" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print result sheet</Button>
        <Button variant="secondary" size="sm" onClick={() => window.open(`/print/report-cards/${examId}/${sectionId}`, '_blank')}><FileText className="h-4 w-4" /> Print all report cards</Button>
      </div>
      <h2 className="mb-2 hidden text-lg font-semibold print:block">{data.exam.name} · {data.section.className}-{data.section.sectionName}</h2>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b text-xs text-fg-muted">
              <th className="px-2 py-2 text-left">Pos.</th><th className="px-2 py-2 text-left">Student</th>
              {data.subjects.map((sub: any) => <th key={sub.subjectId} className="px-2 py-2 text-right">{sub.name}<span className="block font-normal">/{sub.maxMarks}</span></th>)}
              <th className="px-2 py-2 text-right">Total<span className="block font-normal">/{data.maxTotal}</span></th><th className="px-2 py-2 text-right">%</th><th className="px-2 py-2">Grade</th><th className="px-2 py-2">Result</th>
              <th className="px-2 py-2 text-left print:hidden">Remark</th><th className="print:hidden" />
            </tr>
          </thead>
          <tbody>
            {[...data.students].sort((a: any, b: any) => (a.position ?? 999) - (b.position ?? 999)).map((st: any) => (
              <tr key={st.id} className="border-b">
                <td className="px-2 py-2 font-semibold">{st.position ?? '—'}</td>
                <td className="whitespace-nowrap px-2 py-2"><Link href={`/students/${st.id}`} className="font-medium hover:underline">{st.fullName}</Link><span className="block text-xs text-fg-muted">{st.rollNo ? `Roll ${st.rollNo}` : st.studentCode}</span></td>
                {data.subjects.map((sub: any) => {
                  const c = st.marks[sub.subjectId];
                  return <td key={sub.subjectId} className={cn('px-2 py-2 text-right tabular-nums', c?.passed === false && 'font-medium text-danger')}>{c?.absent ? 'Abs' : c?.marks ?? '—'}</td>;
                })}
                <td className="px-2 py-2 text-right font-semibold tabular-nums">{st.complete ? st.obtained : '—'}</td>
                <td className="px-2 py-2 text-right tabular-nums">{st.percent ?? '—'}</td>
                <td className="px-2 py-2 text-center font-semibold">{st.grade ?? '—'}</td>
                <td className="px-2 py-2 text-center">{st.result === 'incomplete' ? <span className="text-xs text-fg-muted">Incomplete</span> : <Badge tone={st.result === 'pass' ? 'active' : 'withdrawn'}>{st.result}</Badge>}</td>
                <td className="px-2 py-1.5 print:hidden"><Remark examId={examId} sectionId={sectionId} student={st} canEdit={data.canEnter || data.exam.status === 'draft'} /></td>
                <td className="px-2 print:hidden"><Button size="sm" variant="ghost" onClick={() => window.open(`/print/report-card/${examId}/${st.id}`, '_blank')} aria-label={`Report card for ${st.fullName}`}><FileText className="h-4 w-4" /></Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-fg-muted print:hidden">Red marks are below the pass marks. Position is by total marks among students with all subjects marked.</p>
    </div>
  );
}

export default function SectionMarksPage() {
  const { id, sectionId } = useParams<{ id: string; sectionId: string }>();
  const { data, isLoading, error } = useQuery({ queryKey: ['exam-sheet', id, sectionId], queryFn: () => api.get(`/exams/${id}/sections/${sectionId}`) });
  const [tab, setTab] = useState<'marks' | 'results'>('marks');
  useEffect(() => { if (data?.exam.status === 'published') setTab('results'); }, [data?.exam.status]);
  if (isLoading) return <PageLoader />;
  if (error || !data) return <EmptyState title="Could not open this class" description={errorMessage(error)} />;
  return (
    <>
      <Link href={`/exams/${id}`} className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg print:hidden"><ChevronLeft className="h-4 w-4" /> {data.exam.name}</Link>
      <h1 className="mb-4 text-xl font-semibold print:hidden">{data.section.className} – {data.section.sectionName} · {data.exam.name}</h1>
      <Card>
        <div className="px-4 print:hidden"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'marks', label: 'Enter marks' }, { value: 'results', label: 'Results & report cards' }]} /></div>
        {tab === 'marks' ? <MarksEntry data={data} examId={id} sectionId={sectionId} /> : <Results data={data} examId={id} sectionId={sectionId} />}
      </Card>
    </>
  );
}
