'use client';
import { useQuery } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { api } from '@/lib/api';
import { Badge, Button, Spinner, cn } from './ui';

/** Exam results on the student 360° profile (Academics tab). */
export function StudentResults({ studentId }: { studentId: string }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['student-results', studentId], queryFn: () => api.get(`/students/${studentId}/results`), retry: false });
  if (isLoading) return <div className="flex h-20 items-center justify-center"><Spinner /></div>;
  if (error) return null;
  if (!data?.results.length) return <p className="rounded-xl border border-dashed p-4 text-sm text-fg-muted">No exam results yet.</p>;
  return (
    <div className="space-y-4">
      {data.results.map((r: any) => (
        <div key={r.examId} className="rounded-xl border">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div>
              <p className="font-medium">{r.name} <span className="text-sm font-normal text-fg-muted">· {r.className}</span></p>
              <p className="text-sm text-fg-muted">
                {r.percent != null ? <>{r.obtained}/{r.maxTotal} · <b>{r.percent}%</b> · Grade <b>{r.grade}</b>{r.position ? ` · Position ${r.position} of ${r.classSize}` : ''}</> : 'Marks not complete yet'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {r.status !== 'published' && <Badge tone="inactive" className="normal-case">Not published</Badge>}
              {r.result !== 'incomplete' && <Badge tone={r.result === 'pass' ? 'active' : 'withdrawn'}>{r.result}</Badge>}
              <Button size="sm" variant="ghost" onClick={() => window.open(`/print/report-card/${r.examId}/${studentId}`, '_blank')} aria-label={`Report card ${r.name}`}><FileText className="h-4 w-4" /> Report card</Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 p-3">
            {r.subjects.map((s: any) => (
              <span key={s.name} className={cn('rounded-lg border px-2.5 py-1 text-xs', s.passed === false && 'border-danger/40 text-danger')}>
                {s.name}: <b>{s.absent ? 'Abs' : s.marks ?? '—'}</b>/{s.maxMarks}{s.grade ? ` (${s.grade})` : ''}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
