'use client';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, HandCoins, Pencil, Printer, SlidersHorizontal, TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { AdvanceDialog, ComponentsDialog, SalaryRevisionDialog, StaffDialog, StaffStatusDialog } from '@/components/staff-dialogs';
import { Avatar, Badge, Button, Card, CardHeader, DL, EmptyState, PageLoader, StatCard, Table, Tabs, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDate, titleCase } from '@/lib/format';
import { fmtRs, periodLabel } from '@/lib/money';
import { RUN_TONE } from '@/lib/payroll';


export default function StaffProfile() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error } = useQuery({ queryKey: ['staff', id], queryFn: () => api.get(`/staff/${id}`) });
  const [tab, setTab] = useState<'profile' | 'salary' | 'payslips'>('profile');
  const [dialog, setDialog] = useState<null | 'edit' | 'status' | 'salary' | 'components' | 'advance'>(null);
  if (isLoading) return <PageLoader />;
  if (error || !data) return <EmptyState title="Could not load this staff member" description={errorMessage(error)} />;
  const s = data.staff;
  const sal = data.salary;
  const manage = data.access.canManage;
  const allowances = sal?.components.filter((c: any) => c.kind === 'allowance') ?? [];
  const deductions = sal?.components.filter((c: any) => c.kind === 'deduction') ?? [];
  const sum = (xs: any[]) => xs.reduce((a, c) => a + c.amount, 0);
  const advanceDue = sal?.advances.filter((a: any) => a.status === 'open').reduce((a: number, x: any) => a + x.remaining, 0) ?? 0;

  return (
    <>
      <Link href="/staff" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ChevronLeft className="h-4 w-4" /> Staff</Link>
      <Card className="mb-4 p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="w-fit self-start"><Avatar name={s.fullName} size={64} /></div>
          <div className="flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold">{s.fullName}</h1>
              <Badge tone={s.status === 'on_leave' ? 'inactive' : s.status}>{titleCase(s.status)}</Badge>
            </div>
            <p className="text-sm text-fg-muted">{s.designation}{s.department ? ` · ${s.department}` : ''} · <span className="font-mono">{s.employeeCode}</span></p>
            <p className="text-sm text-fg-muted">Joined {fmtDate(s.joiningDate)}{s.leavingDate ? ` · Left ${fmtDate(s.leavingDate)}` : ''}</p>
          </div>
          {manage && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setDialog('edit')}><Pencil className="h-4 w-4" /> Edit</Button>
              <Button variant="secondary" onClick={() => setDialog('status')}>Change status</Button>
            </div>
          )}
        </div>
      </Card>

      {sal && (
        <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Basic salary" value={fmtRs(sal.basic)} />
          <StatCard label="Allowances" value={fmtRs(sum(allowances))} hint={`${allowances.length} item(s)`} />
          <StatCard label="Fixed deductions" value={fmtRs(sum(deductions))} hint={`${deductions.length} item(s)`} />
          <StatCard label="Advance to recover" value={fmtRs(advanceDue)} />
        </div>
      )}

      <Card>
        <div className="px-4">
          <Tabs value={tab} onChange={setTab} tabs={[
            { value: 'profile', label: 'Profile' },
            ...(sal ? [{ value: 'salary' as const, label: 'Salary & advances' }, { value: 'payslips' as const, label: 'Payslips', count: sal.payslips.length }] : []),
          ]} />
        </div>
        <div className="p-5">
          {tab === 'profile' && (
            <DL items={[
              ['Phone', s.phone], ['Email', s.email], ['Gender', s.gender ? titleCase(s.gender) : null],
              ['CNIC', s.cnic ? s.cnic.replace(/^(\d{5})(\d{7})(\d)$/, '$1-$2-$3') : s.cnicLast4 ? `Ends in ${s.cnicLast4}` : null],
              ['Bank', s.bankName], ['Account / IBAN', s.bankAccount ?? (s.bankLast4 ? `Ends in ${s.bankLast4}` : null)],
              ['Address', s.address], ['Notes', s.notes],
            ]} />
          )}

          {tab === 'salary' && sal && (
            <div className="space-y-6">
              <div>
                <CardHeader title="Allowances & deductions" description="Added to / taken from salary every month"
                  action={manage && <Button size="sm" variant="secondary" onClick={() => setDialog('components')}><SlidersHorizontal className="h-4 w-4" /> Edit</Button>} />
                {sal.components.length === 0 ? <p className="text-sm text-fg-muted">None. Salary is the basic amount only.</p> : (
                  <Table>
                    <thead><tr><Th>Item</Th><Th>Type</Th><Th className="text-right">Per month</Th></tr></thead>
                    <tbody>{sal.components.map((c: any) => (
                      <tr key={c.id}><Td>{c.name}</Td><Td><Badge tone={c.kind === 'allowance' ? 'active' : 'withdrawn'}>{c.kind}</Badge></Td><Td className="text-right tabular-nums">{c.kind === 'deduction' ? '−' : '+'}{fmtRs(c.amount)}</Td></tr>
                    ))}</tbody>
                  </Table>
                )}
              </div>
              <div>
                <CardHeader title="Advances / loans" action={manage && s.status !== 'left' && <Button size="sm" variant="secondary" onClick={() => setDialog('advance')}><HandCoins className="h-4 w-4" /> Give advance</Button>} />
                {sal.advances.length === 0 ? <p className="text-sm text-fg-muted">No advances.</p> : (
                  <Table>
                    <thead><tr><Th>Date</Th><Th>Reason</Th><Th className="text-right">Amount</Th><Th className="text-right">Per month</Th><Th className="text-right">Recovered</Th><Th className="text-right">Remaining</Th><Th>Status</Th></tr></thead>
                    <tbody>{sal.advances.map((a: any) => (
                      <tr key={a.id}><Td>{fmtDate(a.issuedOn)}</Td><Td>{a.reason}</Td><Td className="text-right tabular-nums">{fmtRs(a.amount)}</Td><Td className="text-right tabular-nums">{fmtRs(a.monthlyRecovery)}</Td>
                        <Td className="text-right tabular-nums">{fmtRs(a.recovered)}</Td><Td className="text-right font-medium tabular-nums">{fmtRs(a.remaining)}</Td>
                        <Td><Badge tone={a.status === 'open' ? 'inactive' : 'active'}>{a.status === 'open' ? 'Recovering' : 'Cleared'}</Badge></Td></tr>
                    ))}</tbody>
                  </Table>
                )}
              </div>
              <div>
                <CardHeader title="Salary history" action={manage && <Button size="sm" variant="secondary" onClick={() => setDialog('salary')}><TrendingUp className="h-4 w-4" /> Change salary</Button>} />
                <Table>
                  <thead><tr><Th>From</Th><Th className="text-right">Basic</Th><Th>Reason</Th><Th>By</Th></tr></thead>
                  <tbody>{sal.revisions.map((r: any) => (
                    <tr key={r.id}><Td>{fmtDate(r.effectiveFrom)}</Td><Td className="text-right tabular-nums">{fmtRs(r.basic)}</Td><Td>{r.reason}</Td><Td>{r.createdBy ?? '—'}</Td></tr>
                  ))}</tbody>
                </Table>
              </div>
            </div>
          )}

          {tab === 'payslips' && sal && (sal.payslips.length === 0 ? <EmptyState title="No payslips yet" description="Payslips appear here after a payroll is prepared." /> : (
            <Table>
              <thead><tr><Th>Month</Th><Th className="text-right">Basic</Th><Th className="text-right">Allowances</Th><Th className="text-right">Deductions</Th><Th className="text-right">Advance</Th><Th className="text-right">Net pay</Th><Th>Status</Th><Th /></tr></thead>
              <tbody>{sal.payslips.map((p: any) => (
                <tr key={p.id}>
                  <Td><Link href={`/payroll/${p.runId}`} className="font-medium hover:underline">{periodLabel(p.period)}</Link></Td>
                  <Td className="text-right tabular-nums">{fmtRs(p.basic)}</Td><Td className="text-right tabular-nums">{fmtRs(p.allowances + p.bonus)}</Td>
                  <Td className="text-right tabular-nums">{fmtRs(p.deductions)}</Td><Td className="text-right tabular-nums">{fmtRs(p.advanceRecovery)}</Td>
                  <Td className="text-right font-semibold tabular-nums">{fmtRs(p.net)}</Td>
                  <Td><Badge tone={RUN_TONE[p.status]}>{p.status}</Badge></Td>
                  <Td><Button size="sm" variant="ghost" onClick={() => window.open(`/print/payslip/${p.id}`, '_blank')} aria-label="Print payslip"><Printer className="h-4 w-4" /></Button></Td>
                </tr>
              ))}</tbody>
            </Table>
          ))}
        </div>
      </Card>

      {dialog === 'edit' && <StaffDialog staff={s} onClose={() => setDialog(null)} />}
      {dialog === 'status' && <StaffStatusDialog staff={s} onClose={() => setDialog(null)} />}
      {dialog === 'salary' && <SalaryRevisionDialog staffId={id} current={sal.basic} onClose={() => setDialog(null)} />}
      {dialog === 'components' && <ComponentsDialog staffId={id} components={sal.components} onClose={() => setDialog(null)} />}
      {dialog === 'advance' && <AdvanceDialog staffId={id} onClose={() => setDialog(null)} />}
    </>
  );
}
