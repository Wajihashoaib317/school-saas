'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, CalendarOff, ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Field, Input, PageHeader, PageLoader, StatCard } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { shiftDate } from '@/lib/attendance';

function Holidays() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['holidays'], queryFn: () => api.get('/holidays') });
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const add = useMutation({
    mutationFn: () => api.post('/holidays', { date, name }),
    onSuccess: () => { toast.success('Holiday added'); setDate(''); setName(''); qc.invalidateQueries({ queryKey: ['holidays'] }); qc.invalidateQueries({ queryKey: ['attendance'] }); },
  });
  const del = useMutation({ mutationFn: (d: string) => api.del(`/holidays/${d}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['holidays'] }) });
  return (
    <Card className="mt-6">
      <CardHeader title="Holidays" description="No attendance is taken on these days." />
      <div className="space-y-3 p-5">
        <ErrorNote message={add.error ? errorMessage(add.error) : null} />
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Date"><div><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!w-auto" /></div></Field>
          <Field label="Holiday name" className="min-w-[200px] flex-1"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Quaid Day, Eid ul Fitr" /></Field>
          <Button variant="secondary" disabled={!date || !name.trim()} loading={add.isPending} onClick={() => add.mutate()}>Add holiday</Button>
        </div>
        {data?.length > 0 && (
          <ul className="divide-y rounded-lg border text-sm">
            {data.slice(0, 15).map((h: any) => (
              <li key={h.date} className="flex items-center justify-between px-3 py-2">
                <span><b>{fmtDate(h.date)}</b> · {h.name}</span>
                <Button size="sm" variant="ghost" onClick={() => del.mutate(h.date)} aria-label={`Remove ${h.name}`}><Trash2 className="h-4 w-4" /></Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

export default function AttendancePage() {
  const [date, setDate] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({ queryKey: ['attendance', 'overview', date], queryFn: () => api.get(`/attendance${date ? `?date=${date}` : ''}`) });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <EmptyState title="Could not load attendance" description={errorMessage(error)} />;
  const d = data.date;
  return (
    <>
      <PageHeader title="Attendance" description="Mark daily attendance class by class"
        actions={data.access.manage && <Link href="/attendance/staff"><Button variant="secondary">Staff attendance</Button></Link>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={() => setDate(shiftDate(d, -1))} aria-label="Previous day"><ChevronLeft className="h-4 w-4" /></Button>
        <Input type="date" value={d} max={data.today} onChange={(e) => setDate(e.target.value)} className="!w-auto" aria-label="Date" />
        <Button variant="secondary" size="sm" disabled={d >= data.today} onClick={() => setDate(shiftDate(d, 1))} aria-label="Next day"><ChevronRight className="h-4 w-4" /></Button>
        {d !== data.today && <Button variant="ghost" size="sm" onClick={() => setDate(null)}>Today</Button>}
        <span className="text-sm text-fg-muted">{new Date(`${d}T00:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
      </div>
      {data.holiday && <div className="mb-4 flex items-center gap-2 rounded-lg border border-brand/30 bg-brand/5 px-4 py-3 text-sm"><CalendarOff className="h-4 w-4" /> Holiday: {data.holiday}</div>}
      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Classes marked" value={`${data.markedSections} / ${data.totalSections}`} icon={<CalendarCheck className="h-4 w-4" />} />
        <StatCard label="Present" value={data.totals.present + data.totals.late} hint={data.totals.late ? `incl. ${data.totals.late} late` : undefined} />
        <StatCard label="Absent" value={data.totals.absent} hint={data.totals.leave ? `${data.totals.leave} on leave` : undefined} />
        <StatCard label="Attendance" value={data.totals.percent != null ? `${data.totals.percent}%` : '—'} />
      </div>
      {data.sections.length === 0 ? (
        <EmptyState icon={<CalendarCheck className="h-5 w-5" />} title="No classes" description="No class is assigned to you yet. Ask the principal to assign your class in Settings → Classes & sections." />
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.sections.map((s: any) => (
            <Link key={s.id} href={`/attendance/${s.id}?date=${d}`} className="block">
              <Card className="p-4 transition-colors hover:border-brand/50">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{s.className} – {s.sectionName}</p>
                    <p className="text-xs text-fg-muted">{s.students} {s.students === 1 ? 'student' : 'students'}</p>
                  </div>
                  {s.marked ? <Badge tone="active" className="normal-case">Marked</Badge> : <Badge tone="inactive" className="normal-case">Not marked</Badge>}
                </div>
                {s.marked ? (
                  <p className="mt-3 text-sm"><span className="text-ok">{s.present + s.late} present</span> · <span className="text-danger">{s.absent} absent</span>{s.leave > 0 && ` · ${s.leave} leave`}
                    <span className="block text-xs text-fg-muted">by {s.markedBy} · {fmtDateTime(s.markedAt)}</span></p>
                ) : <p className="mt-3 text-sm text-brand">Mark attendance →</p>}
              </Card>
            </Link>
          ))}
        </div>
      )}
      {data.access.manage && <Holidays />}
    </>
  );
}
