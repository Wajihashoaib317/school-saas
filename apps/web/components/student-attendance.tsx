'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { ATT } from '@/lib/attendance';
import { EmptyState, Input, Spinner, StatCard, cn } from './ui';

/** Attendance tab on the student 360° profile: year summary and a month calendar. */
export function StudentAttendanceTab({ studentId }: { studentId: string }) {
  const [month, setMonth] = useState(new Date().toLocaleDateString('en-CA').slice(0, 7));
  const { data, isLoading, error } = useQuery({ queryKey: ['attendance', 'student', studentId, month], queryFn: () => api.get(`/students/${studentId}/attendance?month=${month}`) });
  if (isLoading) return <div className="flex h-32 items-center justify-center"><Spinner /></div>;
  if (error || !data) return <EmptyState title="Attendance not available" description={errorMessage(error)} />;
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7; // Monday first
  const byDate = Object.fromEntries(data.days.map((d: any) => [d.date, d]));
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="This year" value={data.percent != null ? `${data.percent}%` : '—'} hint={`${data.total} days marked`} />
        <StatCard label="Present" value={data.present} />
        <StatCard label="Absent" value={data.absent} />
        <StatCard label="Late" value={data.late} />
        <StatCard label="Leave" value={data.leave} />
      </div>
      <div>
        <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="mb-3 !w-auto" aria-label="Month" />
        <div className="grid max-w-md grid-cols-7 gap-1 text-center text-xs">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-1 text-fg-muted">{d}</div>)}
          {Array.from({ length: firstDow }).map((_, i) => <div key={`e${i}`} />)}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const iso = `${month}-${String(i + 1).padStart(2, '0')}`;
            const rec = byDate[iso];
            return (
              <div key={iso} title={rec ? `${ATT[rec.status].label}${rec.note ? ' — ' + rec.note : ''}` : undefined}
                className={cn('rounded-md border py-1.5', rec ? ATT[rec.status].cls : 'border-transparent bg-muted/40 text-fg-muted')}>
                {i + 1}{rec && <span className="block text-[10px] font-semibold">{ATT[rec.status].short}</span>}
              </div>
            );
          })}
        </div>
      </div>
      {data.recentAbsences.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-medium">Recent absences / late</p>
          <ul className="divide-y rounded-lg border text-sm">
            {data.recentAbsences.map((a: any) => <li key={a.date} className="flex justify-between px-3 py-2"><span>{fmtDate(a.date)}</span><span>{ATT[a.status].label}{a.note ? ` · ${a.note}` : ''}</span></li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
