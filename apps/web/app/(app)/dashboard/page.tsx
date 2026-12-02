'use client';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, BookOpenCheck, Receipt, CalendarCheck, CreditCard, GraduationCap, Info, UserPlus, Users, Wallet } from 'lucide-react';
import Link from 'next/link';
import { Button, Card, CardHeader, EmptyState, PageHeader, PageLoader, StatCard } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { fmtRs, periodLabel } from '@/lib/money';
import { useCan, useMe } from '@/lib/hooks';
import { RUN_LABEL } from '@/lib/payroll';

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

      {data.fees && (
        <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Today's collection" value={fmtRs(data.fees.today)} icon={<Wallet className="h-4 w-4" />} />
          <StatCard label="This month" value={fmtRs(data.fees.month)} hint={data.fees.monthBilled ? `${Math.round((data.fees.monthBilledPaid / data.fees.monthBilled) * 100)}% of this month's vouchers paid` : undefined} />
          <StatCard label="Outstanding fees" value={fmtRs(data.fees.outstanding)} />
          <StatCard label="Overdue students" value={data.fees.overdueStudents} hint={<Link href="/reports" className="text-brand hover:underline">Send reminders</Link>} />
        </div>
      )}
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data.payroll ? (
          <StatCard
            label={`Payroll · ${periodLabel(data.payroll.period)}`}
            value={data.payroll.current ? fmtRs(data.payroll.current.net) : 'Not prepared'}
            icon={<CreditCard className="h-4 w-4" />}
            hint={
              <>
                {data.payroll.current ? RUN_LABEL[data.payroll.current.status] : `${data.payroll.activeStaff} staff`}
                {data.payroll.advancesDue > 0 && ` · Advances due ${fmtRs(data.payroll.advancesDue)}`}
                {' · '}<Link href={data.payroll.current ? `/payroll/${data.payroll.current.id}` : '/payroll'} className="text-brand hover:underline">Open payroll</Link>
              </>
            }
          />
        ) : (
          <StatCard label="Staff" value={data.staffActive} hint="Active user accounts" />
        )}
        {data.expenses && (
          <StatCard label="Expenses this month" value={fmtRs(data.expenses.monthExpenses)} icon={<Receipt className="h-4 w-4" />} hint={<Link href="/expenses" className="text-brand hover:underline">Open expenses</Link>} />
        )}
        {data.exam && (
          <StatCard
            label={data.exam.name}
            value={data.exam.status === 'published' ? 'Results published' : data.exam.expected ? `${Math.min(100, Math.round((data.exam.entered / data.exam.expected) * 100))}% marks entered` : 'Set up subjects'}
            icon={<BookOpenCheck className="h-4 w-4" />}
            hint={<Link href={`/exams/${data.exam.id}`} className="text-brand hover:underline">Open exam</Link>}
          />
        )}
        {data.attendance ? (
          <StatCard
            label="Attendance today"
            value={data.attendance.holiday ? `Holiday` : data.attendance.percent != null ? `${data.attendance.percent}%` : 'Not marked'}
            icon={<CalendarCheck className="h-4 w-4" />}
            hint={
              <>
                {data.attendance.holiday ?? `${data.attendance.markedSections}/${data.attendance.totalSections} classes marked · ${data.attendance.absent} absent`}
                {' · '}<Link href="/attendance" className="text-brand hover:underline">Open</Link>
              </>
            }
          />
        ) : (
          <StatCard label="Attendance" value={<Link href="/attendance" className="text-brand hover:underline">Mark attendance</Link>} />
        )}
      </div>

      {data.fees && (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader title="Fee collection" description="Last 6 months" />
            <div className="flex h-48 items-end gap-3 px-5 pb-4 pt-6">
              {data.fees.trend.map((t: any) => {
                const max = Math.max(1, ...data.fees.trend.map((x: any) => x.amount));
                return (
                  <div key={t.month} className="flex flex-1 flex-col items-center gap-1.5">
                    <span className="text-[11px] tabular-nums text-fg-muted">{t.amount ? fmtRs(t.amount).replace('Rs. ', '') : ''}</span>
                    <div className="w-full rounded-t-md bg-brand" style={{ height: `${Math.max(2, (t.amount / max) * 120)}px` }} title={fmtRs(t.amount)} />
                    <span className="text-xs text-fg-muted">{periodLabel(t.month)}</span>
                  </div>
                );
              })}
            </div>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader title="Highest overdue balances" action={<Link href="/fees/invoices?status=overdue" className="text-xs text-brand hover:underline">All overdue</Link>} />
            {data.fees.defaulters.length === 0 ? <EmptyState title="No overdue fees" /> : (
              <ul className="divide-y">
                {data.fees.defaulters.map((d: any) => (
                  <li key={d.id}>
                    <Link href={`/students/${d.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-muted/50">
                      <span className="min-w-0"><span className="block truncate text-sm font-medium">{d.fullName}</span><span className="block text-xs text-fg-muted">{d.studentCode} · {d.months} voucher{d.months > 1 ? 's' : ''}</span></span>
                      <span className="shrink-0 text-sm font-semibold tabular-nums text-danger">{fmtRs(d.balance)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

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
