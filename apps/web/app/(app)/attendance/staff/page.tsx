'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button, Card, EmptyState, ErrorNote, Input, PageHeader, PageLoader, Table, Tabs, Td, Th, cn } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { ATT } from '@/lib/attendance';

const STATUSES = ['present', 'absent', 'late', 'leave', 'half_day'] as const;

function MonthReport() {
  const [month, setMonth] = useState(new Date().toLocaleDateString('en-CA').slice(0, 7));
  const { data } = useQuery({ queryKey: ['attendance', 'staff-report', month], queryFn: () => api.get(`/attendance/staff/report?month=${month}`) });
  return (
    <div className="space-y-3 p-4">
      <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="!w-auto" aria-label="Month" />
      {!data ? <PageLoader /> : (
        <Table>
          <thead><tr><Th>Staff</Th><Th className="text-right">Present</Th><Th className="text-right">Absent</Th><Th className="text-right">Late</Th><Th className="text-right">Leave</Th><Th className="text-right">Half day</Th></tr></thead>
          <tbody>{data.staff.map((s: any) => (
            <tr key={s.id}><Td><Link href={`/staff/${s.id}`} className="font-medium hover:underline">{s.fullName}</Link><span className="block text-xs text-fg-muted">{s.designation}</span></Td>
              <Td className="text-right">{s.present}</Td><Td className="text-right text-danger">{s.absent}</Td><Td className="text-right">{s.late}</Td><Td className="text-right">{s.leave}</Td><Td className="text-right">{s.halfDay}</Td></tr>
          ))}</tbody>
        </Table>
      )}
      <p className="text-xs text-fg-muted">Use these numbers to adjust “Days to pay” when preparing payroll.</p>
    </div>
  );
}

export default function StaffAttendancePage() {
  const qc = useQueryClient();
  const [date, setDate] = useState<string | null>(null);
  const [tab, setTab] = useState<'day' | 'month'>('day');
  const { data, isLoading, error } = useQuery({ queryKey: ['attendance', 'staff', date], queryFn: () => api.get(`/attendance/staff${date ? `?date=${date}` : ''}`) });
  const [marks, setMarks] = useState<Record<string, string>>({});
  useEffect(() => { if (data) setMarks(Object.fromEntries(data.staff.map((s: any) => [s.id, s.status ?? 'present']))); }, [data]);
  const save = useMutation({
    mutationFn: () => api.put('/attendance/staff', { date: data.date, entries: data.staff.map((s: any) => ({ staffId: s.id, status: marks[s.id] })) }),
    onSuccess: () => { toast.success('Staff attendance saved'); qc.invalidateQueries({ queryKey: ['attendance'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); },
  });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <EmptyState title="Could not load staff attendance" description={errorMessage(error)} />;
  return (
    <>
      <Link href="/attendance" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ChevronLeft className="h-4 w-4" /> Attendance</Link>
      <PageHeader title="Staff attendance" />
      <Card>
        <div className="px-4"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'day', label: 'Daily' }, { value: 'month', label: 'Monthly summary' }]} /></div>
        {tab === 'month' ? <MonthReport /> : (
          <div className="p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Input type="date" value={data.date} max={data.today} onChange={(e) => setDate(e.target.value)} className="!w-auto" aria-label="Date" />
              {data.canEdit && <Button size="sm" variant="ghost" onClick={() => setMarks(Object.fromEntries(data.staff.map((s: any) => [s.id, 'present'])))}><CheckCheck className="h-4 w-4" /> All present</Button>}
            </div>
            {data.holiday && <div className="mb-3 rounded-lg border border-brand/30 bg-brand/5 px-4 py-2.5 text-sm">Holiday: {data.holiday}</div>}
            <ErrorNote message={save.error ? errorMessage(save.error) : null} />
            {data.staff.length === 0 ? <EmptyState title="No staff" description="Add staff first in Staff → All staff." /> : (
              <ul className="divide-y rounded-xl border">
                {data.staff.map((s: any) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                    <span className="min-w-[160px] flex-1"><span className="block text-sm font-medium">{s.fullName}</span><span className="block text-xs text-fg-muted">{s.employeeCode} · {s.designation}</span></span>
                    <div className="flex gap-1" role="radiogroup" aria-label={`Attendance for ${s.fullName}`}>
                      {STATUSES.map((k) => (
                        <button key={k} type="button" role="radio" aria-checked={marks[s.id] === k} aria-label={`${ATT[k].label} ${s.fullName}`} disabled={!data.canEdit}
                          onClick={() => setMarks({ ...marks, [s.id]: k })}
                          className={cn('h-9 min-w-9 rounded-lg border px-2 text-sm font-semibold', marks[s.id] === k ? ATT[k].cls : 'border-transparent bg-muted text-fg-muted hover:text-fg')}>
                          {ATT[k].short}
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {data.canEdit && data.staff.length > 0 && <div className="mt-4 flex justify-end"><Button loading={save.isPending} onClick={() => save.mutate()}>Save staff attendance</Button></div>}
          </div>
        )}
      </Card>
    </>
  );
}
