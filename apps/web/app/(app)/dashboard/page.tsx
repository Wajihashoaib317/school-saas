'use client';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, GraduationCap, Info, UserPlus, Users, Wallet } from 'lucide-react';
import Link from 'next/link';
import { Button, Card, CardHeader, EmptyState, PageHeader, PageLoader, StatCard } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { useCan, useMe } from '@/lib/hooks';

export default function DashboardPage() {
  const { data: me } = useMe();
  const can = useCan();
  const { data, isLoading } = useQuery({ queryKey: ['dashboard'], queryFn: () => api.get('/dashboard') });
  if (isLoading || !data) return <PageLoader />;
  const s = data.students;
  const maxClass = Math.max(1, ...data.byClass.map((c: any) => c.students));
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <>
      <PageHeader
        title={`${greet}, ${me?.user.name.split(' ')[0]}`}
        description={new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        actions={
          can('students.write') && (
            <Link href="/students/new">
              <Button>
                <UserPlus className="h-4 w-4" /> New admission
              </Button>
            </Link>
          )
        }
      />

      {data.alerts.length > 0 && (
        <div className="mb-6 space-y-2">
          {data.alerts.map((a: any, i: number) => (
            <div key={i} className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-sm ${a.level === 'warning' ? 'border-warn/30 bg-warn/5' : 'border-border bg-surface'}`}>
              {a.level === 'warning' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" /> : <Info className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />}
              {a.message}
            </div>
          ))}
        </div>
      )}

      {s && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Total students" value={s.total} hint={`${s.male} boys · ${s.female} girls active`} icon={<GraduationCap className="h-4 w-4" />} />
          <StatCard label="Active students" value={s.active} hint={`${s.inactive} inactive · ${s.withdrawn} withdrawn · ${s.graduated} graduated`} />
          <StatCard label="New admissions" value={s.newThisMonth} hint="This month" icon={<UserPlus className="h-4 w-4" />} />
          <StatCard
            label="Staff accounts"
            value={data.staffActive}
            hint={data.plan?.maxStudents ? `Plan: ${data.plan.name} · ${s.active}/${data.plan.maxStudents} seats` : data.plan?.name}
            icon={<Users className="h-4 w-4" />}
          />
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        {['Fee collected', 'Outstanding fees', 'Payroll'].map((l) => (
          <StatCard key={l} label={l} value="Available after Fee & Payroll modules" muted icon={<Wallet className="h-4 w-4" />} />
        ))}
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title="Students by class" description="Active enrolments in the current year" />
          {data.byClass.length === 0 ? (
            <EmptyState title="No classes yet" description="Create classes and sections in School settings." action={<Link href="/settings/school"><Button variant="secondary" size="sm">Open settings</Button></Link>} />
          ) : (
            <ul className="space-y-3 px-5 py-4">
              {data.byClass.map((c: any) => (
                <li key={c.className} className="grid grid-cols-[96px_1fr_40px] items-center gap-3 text-sm">
                  <span className="truncate text-fg-muted">{c.className}</span>
                  <span className="h-2.5 overflow-hidden rounded-full bg-muted">
                    <span className="block h-full rounded-full bg-brand" style={{ width: `${(c.students / maxClass) * 100}%` }} />
                  </span>
                  <span className="text-right font-medium tabular-nums">{c.students}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Recent admissions" action={<Link href="/students?sort=-admission_date" className="text-xs text-brand hover:underline">View all</Link>} />
          {data.recentAdmissions.length === 0 ? (
            <EmptyState title="No students yet" description="Admitted students will appear here." />
          ) : (
            <ul className="divide-y">
              {data.recentAdmissions.map((r: any) => (
                <li key={r.id}>
                  <Link href={`/students/${r.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-muted/50">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{r.fullName}</span>
                      <span className="block text-xs text-fg-muted">
                        {r.studentCode} · {r.className ? `${r.className}-${r.sectionName}` : '—'}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-fg-muted">{fmtDate(r.admissionDate)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
