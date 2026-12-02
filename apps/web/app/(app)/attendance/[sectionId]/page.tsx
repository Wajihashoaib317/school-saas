'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, ChevronLeft, MessageCircle, Printer } from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Avatar, Button, Card, EmptyState, ErrorNote, Input, PageLoader, Table, Tabs, Td, Th, cn } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { ATT, waLink } from '@/lib/attendance';

const STATUSES = ['present', 'absent', 'late', 'leave'] as const;

function Register({ sectionId }: { sectionId: string }) {
  const [month, setMonth] = useState(new Date().toLocaleDateString('en-CA').slice(0, 7));
  const { data, isLoading } = useQuery({ queryKey: ['attendance', 'report', sectionId, month], queryFn: () => api.get(`/attendance/sections/${sectionId}/report?month=${month}`) });
  return (
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="!w-auto" aria-label="Month" />
        <Button variant="secondary" size="sm" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
      </div>
      {isLoading || !data ? <PageLoader /> : data.days.length === 0 ? <EmptyState title="No attendance marked in this month" /> : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b">
                <th className="sticky left-0 bg-surface px-2 py-2 text-left font-medium">Student</th>
                {data.days.map((d: string) => <th key={d} className="px-1 py-2 text-center font-medium text-fg-muted">{Number(d.slice(8))}</th>)}
                <th className="px-2 py-2 text-right">P</th><th className="px-2 py-2 text-right">A</th><th className="px-2 py-2 text-right">L</th><th className="px-2 py-2 text-right">%</th>
              </tr>
            </thead>
            <tbody>
              {data.students.map((s: any) => (
                <tr key={s.id} className="border-b">
                  <td className="sticky left-0 whitespace-nowrap bg-surface px-2 py-1.5"><Link href={`/students/${s.id}`} className="hover:underline">{s.rollNo ? `${s.rollNo}. ` : ''}{s.fullName}</Link></td>
                  {data.days.map((d: string) => {
                    const v = s.days[d];
                    return <td key={d} className="px-0.5 py-1 text-center">{v ? <span className={cn('inline-block w-6 rounded border py-0.5 font-semibold', ATT[v].cls)}>{ATT[v].short}</span> : <span className="text-fg-muted">·</span>}</td>;
                  })}
                  <td className="px-2 text-right tabular-nums">{s.present}</td>
                  <td className="px-2 text-right tabular-nums text-danger">{s.absent}</td>
                  <td className="px-2 text-right tabular-nums">{s.late}</td>
                  <td className={cn('px-2 text-right font-semibold tabular-nums', s.percent != null && s.percent < 75 && 'text-danger')}>{s.percent ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-fg-muted">P present · A absent · L late · Lv leave. Below 75% is shown in red.</p>
        </div>
      )}
    </div>
  );
}

export default function MarkAttendance() {
  const { sectionId } = useParams<{ sectionId: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const date = search.get('date') ?? '';
  const [tab, setTab] = useState<'mark' | 'register'>('mark');
  const { data, isLoading, error } = useQuery({
    queryKey: ['attendance', 'section', sectionId, date],
    queryFn: () => api.get(`/attendance/sections/${sectionId}${date ? `?date=${date}` : ''}`),
  });
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!data) return;
    // Unmarked days start with everyone present: the teacher only taps the absentees.
    setMarks(Object.fromEntries(data.students.map((s: any) => [s.id, s.status ?? 'present'])));
    setSaved(!!data.session);
  }, [data]);
  const save = useMutation({
    mutationFn: () => api.put(`/attendance/sections/${sectionId}`, { date: data.date, entries: data.students.map((s: any) => ({ studentId: s.id, status: marks[s.id] })) }),
    onSuccess: () => {
      toast.success('Attendance saved');
      setSaved(true);
      qc.invalidateQueries({ queryKey: ['attendance'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <EmptyState title="Could not open this class" description={errorMessage(error)} />;
  const counts = STATUSES.reduce((a, k) => ({ ...a, [k]: Object.values(marks).filter((v) => v === k).length }), {} as Record<string, number>);
  const absentees = data.students.filter((s: any) => marks[s.id] === 'absent');
  const msg = (s: any) =>
    `Assalam o Alaikum. ${s.fullName} (${s.studentCode}) aaj ${fmtDate(data.date)} ko school ${s.gender === 'female' ? 'nahi aayi' : 'nahi aaya'}. Baraye meherbani wajah batayein. — ${data.schoolName}`;

  return (
    <>
      <Link href="/attendance" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg print:hidden"><ChevronLeft className="h-4 w-4" /> Attendance</Link>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold">{data.section.className} – {data.section.sectionName}</h1>
          <p className="text-sm text-fg-muted">
            {new Date(`${data.date}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
            {data.session && <> · marked by {data.session.markedBy} at {fmtDateTime(data.session.markedAt)}</>}
          </p>
        </div>
        <Input type="date" value={data.date} max={data.today} onChange={(e) => router.replace(`/attendance/${sectionId}?date=${e.target.value}`)} className="!w-auto print:hidden" aria-label="Date" />
      </div>
      <Card>
        <div className="px-4 print:hidden"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'mark', label: 'Mark attendance' }, { value: 'register', label: 'Monthly register' }]} /></div>
        {tab === 'register' ? <Register sectionId={sectionId} /> : (
          <div className="p-4">
            {data.lockedReason && <div className="mb-3 rounded-lg border border-warn/30 bg-warn/5 px-4 py-2.5 text-sm">{data.lockedReason}</div>}
            <ErrorNote message={save.error ? errorMessage(save.error) : null} />
            {data.students.length === 0 ? <EmptyState title="No students in this class" /> : (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
                  {STATUSES.map((k) => <span key={k} className={cn('rounded-full border px-2.5 py-0.5 font-medium', ATT[k].cls)}>{ATT[k].label}: {counts[k]}</span>)}
                  {data.canEdit && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => { setMarks(Object.fromEntries(data.students.map((s: any) => [s.id, 'present']))); setSaved(false); }}><CheckCheck className="h-4 w-4" /> All present</Button>}
                </div>
                <ul className="divide-y rounded-xl border">
                  {data.students.map((s: any) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                      <span className="w-7 text-right text-xs text-fg-muted">{s.rollNo ?? ''}</span>
                      <Avatar name={s.fullName} src={s.hasPhoto ? `/api/v1/students/${s.id}/photo` : null} size={32} />
                      <span className="min-w-[140px] flex-1"><span className="block text-sm font-medium">{s.fullName}</span><span className="block text-xs text-fg-muted">{s.studentCode}</span></span>
                      <div className="flex gap-1" role="radiogroup" aria-label={`Attendance for ${s.fullName}`}>
                        {STATUSES.map((k) => (
                          <button key={k} type="button" role="radio" aria-checked={marks[s.id] === k} aria-label={`${ATT[k].label} ${s.fullName}`} disabled={!data.canEdit}
                            onClick={() => { setMarks({ ...marks, [s.id]: k }); setSaved(false); }}
                            className={cn('h-9 min-w-9 rounded-lg border px-2 text-sm font-semibold disabled:cursor-not-allowed', marks[s.id] === k ? ATT[k].cls : 'border-transparent bg-muted text-fg-muted hover:text-fg')}>
                            {ATT[k].short}
                          </button>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
                {data.canEdit && (
                  <div className="sticky bottom-0 mt-4 flex items-center justify-between gap-3 border-t bg-surface py-3">
                    <span className="text-sm text-fg-muted">{saved ? 'Saved' : 'Not saved yet'}</span>
                    <Button loading={save.isPending} onClick={() => save.mutate()}>{data.session ? 'Update attendance' : 'Save attendance'}</Button>
                  </div>
                )}
                {saved && absentees.length > 0 && (
                  <div className="mt-4 rounded-xl border p-4">
                    <p className="mb-2 text-sm font-medium">Inform parents of absent students</p>
                    <ul className="space-y-2">
                      {absentees.map((s: any) => (
                        <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                          <span>{s.fullName} · {s.guardianName ?? 'Parent'} {s.guardianPhone && <span className="text-fg-muted">({s.guardianPhone})</span>}</span>
                          {s.guardianPhone ? (
                            <a href={waLink(s.guardianPhone, msg(s))} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium text-ok hover:bg-ok/5">
                              <MessageCircle className="h-4 w-4" /> WhatsApp
                            </a>
                          ) : <span className="text-xs text-fg-muted">No phone saved</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </Card>
    </>
  );
}
