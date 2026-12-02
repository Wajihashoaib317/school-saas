'use client';
import { useQuery } from '@tanstack/react-query';
import { Download, MessageCircle, Printer } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { bankByKey } from '@school/shared';
import { Button, Card, EmptyState, ErrorNote, Input, PageHeader, Select, Spinner, StatCard, Table, Tabs, Td, Th, cn } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { waLink } from '@/lib/attendance';
import { downloadCsv } from '@/lib/csv';
import { fmtDate, today } from '@/lib/format';
import { useCan, useClasses } from '@/lib/hooks';
import { METHOD_LABELS, fmtRs, periodLabel } from '@/lib/money';

const yearStart = () => {
  const t = today();
  const y = Number(t.slice(0, 4));
  return Number(t.slice(5, 7)) >= 4 ? `${y}-04-01` : `${y - 1}-04-01`; // Pakistani school year starts in April
};

function Range({ from, to, setFrom, setTo, children }: any) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-b p-3 print:hidden">
      <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="!w-auto" aria-label="From" />
      <span className="text-sm text-fg-muted">to</span>
      <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="!w-auto" aria-label="To" />
      {children}
      <Button variant="secondary" size="sm" onClick={() => window.print()}><Printer className="h-4 w-4" /> Print</Button>
    </div>
  );
}

function FinanceTab() {
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(today());
  const { data, isLoading, error } = useQuery({ queryKey: ['report-finance', from, to], queryFn: () => api.get(`/reports/finance?from=${from}&to=${to}`), enabled: to >= from });
  const max = data ? Math.max(1, ...data.months.flatMap((m: any) => [m.fees, m.expenses + m.salaries])) : 1;
  return (
    <>
      <Range {...{ from, to, setFrom, setTo }}>
        {data?.months.length > 0 && (
          <Button variant="secondary" size="sm" onClick={() => downloadCsv(`income-expenses-${from}-${to}.csv`, ['Month', 'Fees received', 'Expenses', 'Salaries', 'Balance'], data.months.map((m: any) => [m.month, m.fees / 100, m.expenses / 100, m.salaries / 100, m.net / 100]))}>
            <Download className="h-4 w-4" /> Excel
          </Button>
        )}
      </Range>
      <ErrorNote message={error ? errorMessage(error) : null} />
      {isLoading || !data ? <div className="flex h-40 items-center justify-center"><Spinner /></div> : (
        <div className="space-y-5 p-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Fees received" value={fmtRs(data.totals.fees)} />
            <StatCard label="Expenses" value={fmtRs(data.totals.expenses)} />
            <StatCard label="Salaries paid" value={fmtRs(data.totals.salaries)} />
            <StatCard label={data.totals.net >= 0 ? 'Saving (bachat)' : 'Loss (nuqsan)'} value={<span className={data.totals.net < 0 ? 'text-danger' : 'text-ok'}>{fmtRs(Math.abs(data.totals.net))}</span>} hint={`Fees still to collect: ${fmtRs(data.outstandingFees)}`} />
          </div>
          {data.months.length === 0 ? <EmptyState title="No money in or out in this period" /> : (
            <>
              <div className="space-y-2">
                {data.months.map((m: any) => (
                  <div key={m.month} className="grid grid-cols-[70px_1fr] items-center gap-3 text-xs">
                    <span className="text-fg-muted">{periodLabel(m.month)}</span>
                    <div className="space-y-1">
                      <div className="h-3 rounded bg-ok/70" style={{ width: `${(m.fees / max) * 100}%` }} title={`Fees ${fmtRs(m.fees)}`} />
                      <div className="h-3 rounded bg-danger/60" style={{ width: `${((m.expenses + m.salaries) / max) * 100}%` }} title={`Spent ${fmtRs(m.expenses + m.salaries)}`} />
                    </div>
                  </div>
                ))}
                <p className="text-xs text-fg-muted"><span className="mr-1 inline-block h-2 w-3 rounded bg-ok/70" /> Fees received <span className="ml-3 mr-1 inline-block h-2 w-3 rounded bg-danger/60" /> Expenses + salaries</p>
              </div>
              <Table>
                <thead><tr><Th>Month</Th><Th className="text-right">Fees received</Th><Th className="text-right">Expenses</Th><Th className="text-right">Salaries</Th><Th className="text-right">Balance</Th></tr></thead>
                <tbody>
                  {data.months.map((m: any) => (
                    <tr key={m.month}><Td>{periodLabel(m.month)}</Td><Td className="text-right tabular-nums">{fmtRs(m.fees)}</Td><Td className="text-right tabular-nums">{fmtRs(m.expenses)}</Td>
                      <Td className="text-right tabular-nums">{fmtRs(m.salaries)}</Td><Td className={cn('text-right font-semibold tabular-nums', m.net < 0 && 'text-danger')}>{m.net < 0 ? '−' : ''}{fmtRs(Math.abs(m.net))}</Td></tr>
                  ))}
                </tbody>
              </Table>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div><p className="mb-2 text-sm font-medium">Fees by payment method</p>
                  <Table><tbody>{data.feesByMethod.map((x: any) => <tr key={x.method}><Td>{METHOD_LABELS[x.method] ?? x.method}</Td><Td className="text-right tabular-nums">{fmtRs(x.amount)}</Td></tr>)}</tbody></Table></div>
                <div><p className="mb-2 text-sm font-medium">Expenses by category</p>
                  {data.expensesByCategory.length ? <Table><tbody>{data.expensesByCategory.map((x: any) => <tr key={x.category}><Td>{x.category}</Td><Td className="text-right tabular-nums">{fmtRs(x.amount)}</Td></tr>)}</tbody></Table> : <p className="text-sm text-fg-muted">No expenses.</p>}</div>
              </div>
            </>
          )}
        </div>
      )}
    </>
  );
}

function CollectionTab() {
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(today());
  const { data, isLoading } = useQuery({ queryKey: ['report-collection', from, to], queryFn: () => api.get(`/reports/fee-collection?from=${from}&to=${to}`), enabled: to >= from });
  return (
    <>
      <Range {...{ from, to, setFrom, setTo }}>
        {data?.items.length > 0 && <Button variant="secondary" size="sm" onClick={() => downloadCsv(`fee-collection-${from}-${to}.csv`, ['Class', 'Students', 'Billed', 'Discounts', 'Collected', 'Outstanding', 'Collected %'], data.items.map((x: any) => [x.className, x.students, x.billed / 100, x.concession / 100, x.collected / 100, x.outstanding / 100, x.percent]))}><Download className="h-4 w-4" /> Excel</Button>}
      </Range>
      {isLoading || !data ? <div className="flex h-40 items-center justify-center"><Spinner /></div> : !data.items.length ? <EmptyState title="No vouchers for these months" /> : (
        <div className="p-4">
          <p className="mb-3 text-sm text-fg-muted">Monthly vouchers of {periodLabel(from.slice(0, 7))} – {periodLabel(to.slice(0, 7))}.</p>
          <Table>
            <thead><tr><Th>Class</Th><Th className="text-right">Students</Th><Th className="text-right">Billed</Th><Th className="text-right">Discounts</Th><Th className="text-right">Collected</Th><Th className="text-right">Outstanding</Th><Th className="text-right">Collected %</Th></tr></thead>
            <tbody>
              {data.items.map((x: any) => (
                <tr key={x.className}><Td className="font-medium">{x.className}</Td><Td className="text-right">{x.students}</Td><Td className="text-right tabular-nums">{fmtRs(x.billed)}</Td><Td className="text-right tabular-nums">{fmtRs(x.concession)}</Td>
                  <Td className="text-right tabular-nums">{fmtRs(x.collected)}</Td><Td className="text-right tabular-nums text-danger">{fmtRs(x.outstanding)}</Td><Td className="text-right font-semibold">{x.percent ?? '—'}%</Td></tr>
              ))}
              <tr className="font-semibold"><Td>Total</Td><Td /><Td className="text-right">{fmtRs(data.totals.billed)}</Td><Td className="text-right">{fmtRs(data.totals.concession)}</Td><Td className="text-right">{fmtRs(data.totals.collected)}</Td><Td className="text-right text-danger">{fmtRs(data.totals.outstanding)}</Td><Td className="text-right">{data.totals.percent ?? '—'}%</Td></tr>
            </tbody>
          </Table>
        </div>
      )}
    </>
  );
}

function DefaultersTab() {
  const { data: classes } = useClasses();
  const [classId, setClassId] = useState('');
  const [overdue, setOverdue] = useState(true);
  const [sent, setSent] = useState<Set<string>>(new Set());
  const { data, isLoading } = useQuery({ queryKey: ['report-defaulters', classId, overdue], queryFn: () => api.get(`/reports/defaulters?overdue=${overdue}${classId ? `&classId=${classId}` : ''}`) });
  const bank = data?.bank?.bankKey ? `${bankByKey(data.bank.bankKey)?.name}${data.bank.bankAccountNo ? ` A/C ${data.bank.bankAccountNo}` : ''}` : null;
  const msg = (s: any) =>
    `Assalam o Alaikum ${s.guardianName ?? ''}. ${s.fullName} (${s.studentCode}) ki fees ${fmtRs(s.outstanding)} baqaya hai${s.oldestDue ? ` (due ${fmtDate(s.oldestDue)} se)` : ''}. Baraye meherbani jald ada karein.` +
    (bank ? ` Bank: ${bank}, reference mein ${s.studentCode} likhein.` : '') + ` Shukriya — ${data.school?.name}`;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <Select value={classId} onChange={(e) => setClassId(e.target.value)} className="!w-auto" aria-label="Class">
          <option value="">All classes</option>{classes?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        <Select value={overdue ? 'overdue' : 'all'} onChange={(e) => setOverdue(e.target.value === 'overdue')} className="!w-auto" aria-label="Which students">
          <option value="overdue">Overdue only (due date passed)</option><option value="all">All with unpaid fees</option>
        </Select>
        {data?.items.length > 0 && <Button variant="secondary" size="sm" onClick={() => downloadCsv('fee-defaulters.csv', ['Student', 'Student ID', 'Class', 'Parent', 'Phone', 'Outstanding', 'Overdue', 'Oldest due'], data.items.map((s: any) => [s.fullName, s.studentCode, s.className ? `${s.className}-${s.sectionName}` : '', s.guardianName, s.guardianPhone, s.outstanding / 100, s.overdue / 100, s.oldestDue]))}><Download className="h-4 w-4" /> Excel</Button>}
      </div>
      {isLoading || !data ? <div className="flex h-40 items-center justify-center"><Spinner /></div> : !data.items.length ? <EmptyState title="No fee defaulters 🎉" /> : (
        <div className="p-4">
          <p className="mb-3 text-sm">{data.items.length} students · <b>{fmtRs(data.total)}</b> unpaid. Tap WhatsApp to send each parent a reminder (it opens with the message ready).</p>
          <Table>
            <thead><tr><Th>Student</Th><Th>Class</Th><Th>Parent</Th><Th className="text-right">Unpaid</Th><Th>Oldest due</Th><Th /></tr></thead>
            <tbody>
              {data.items.map((s: any) => (
                <tr key={s.id}>
                  <Td><Link href={`/students/${s.id}`} className="font-medium hover:underline">{s.fullName}</Link><span className="block text-xs text-fg-muted">{s.studentCode}</span></Td>
                  <Td>{s.className ? `${s.className}-${s.sectionName}` : '—'}</Td>
                  <Td>{s.guardianName ?? '—'}<span className="block text-xs text-fg-muted">{s.guardianPhone}</span></Td>
                  <Td className="whitespace-nowrap text-right font-semibold tabular-nums text-danger">{fmtRs(s.outstanding)}</Td>
                  <Td>{fmtDate(s.oldestDue)}</Td>
                  <Td className="text-right">
                    {s.guardianPhone ? (
                      <a href={waLink(s.guardianPhone, msg(s))} target="_blank" rel="noopener noreferrer" onClick={() => setSent(new Set(sent).add(s.id))}
                        className={cn('inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium', sent.has(s.id) ? 'text-fg-muted' : 'text-ok hover:bg-ok/5')}
                        aria-label={`WhatsApp reminder to ${s.guardianName ?? s.fullName}`}>
                        <MessageCircle className="h-4 w-4" /> {sent.has(s.id) ? 'Opened' : 'WhatsApp'}
                      </a>
                    ) : <span className="text-xs text-fg-muted">No phone</span>}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </>
  );
}

export default function ReportsPage() {
  const can = useCan();
  const tabs = [
    ...(can('reports.finance') ? [{ value: 'finance' as const, label: 'Income & expenses' }] : []),
    ...(can('reports.finance', 'fees.read') ? [{ value: 'collection' as const, label: 'Fee collection by class' }] : []),
    ...(can('fees.read', 'payments.collect') ? [{ value: 'defaulters' as const, label: 'Fee defaulters & reminders' }] : []),
  ];
  const [tab, setTab] = useState<'finance' | 'collection' | 'defaulters' | null>(null);
  const current = tab ?? tabs[0]?.value ?? null;
  return (
    <>
      <PageHeader title="Reports" description="Where the money comes from and where it goes" />
      {!current ? <EmptyState title="No reports available for your role" /> : (
        <Card>
          <div className="px-4 print:hidden"><Tabs value={current} onChange={setTab} tabs={tabs} /></div>
          {current === 'finance' ? <FinanceTab /> : current === 'collection' ? <CollectionTab /> : <DefaultersTab />}
        </Card>
      )}
    </>
  );
}
