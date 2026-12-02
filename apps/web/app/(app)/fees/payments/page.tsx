'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Printer, Search, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { PAYMENT_METHODS } from '@school/shared';
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, StatCard, Table, Td, Textarea, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDate, today } from '@/lib/format';
import { useCan } from '@/lib/hooks';
import { METHOD_LABELS, fmtRs } from '@/lib/money';

function ReverseDialog({ payment, onClose }: { payment: any; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => api.post(`/payments/${payment.id}/reverse`, { reason }),
    onSuccess: () => { toast.success(`${payment.receiptNo} reversed`); qc.invalidateQueries({ queryKey: ['payments'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); onClose(); },
  });
  return (
    <Modal open onClose={onClose} title={`Reverse ${payment.receiptNo}?`} description={`${fmtRs(payment.amount)} from ${payment.studentName}. The vouchers it paid become due again. The receipt stays in history marked REVERSED.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" disabled={reason.trim().length < 3} loading={m.isPending} onClick={() => m.mutate()}>Reverse payment</Button></>}>
      <div className="space-y-3"><ErrorNote message={m.error ? errorMessage(m.error) : null} /><Field label="Reason" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
    </Modal>
  );
}

export default function PaymentsPage() {
  const can = useCan();
  const monthStart = today().slice(0, 8) + '01';
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [method, setMethod] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [reversing, setReversing] = useState<any>(null);
  const params = new URLSearchParams({ from, to, page: String(page), pageSize: '50' });
  if (method) params.set('method', method);
  if (q.trim()) params.set('q', q.trim());
  const { data, isLoading, isFetching } = useQuery({ queryKey: ['payments', params.toString()], queryFn: () => api.get(`/payments?${params.toString()}`), placeholderData: keepPreviousData });
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <PageHeader title="Payments" description="Every fee received, with receipts"
        actions={can('payments.collect') && <Link href="/fees/collect"><Button><Wallet className="h-4 w-4" /> Collect fee</Button></Link>} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Button size="sm" variant={from === today() && to === today() ? 'primary' : 'secondary'} onClick={() => { setFrom(today()); setTo(today()); setPage(1); }}>Today</Button>
        <Button size="sm" variant={from === monthStart && to === today() ? 'primary' : 'secondary'} onClick={() => { setFrom(monthStart); setTo(today()); setPage(1); }}>This month</Button>
      </div>
      {data && (
        <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Collected" value={fmtRs(data.sumPosted)} hint={`${fmtDate(from)} – ${fmtDate(to)}`} />
          {data.byMethod.slice(0, 3).map((m: any) => <StatCard key={m.method} label={METHOD_LABELS[m.method] ?? m.method} value={fmtRs(m.amount)} />)}
        </div>
      )}
      <Card>
        <div className="flex flex-wrap items-end gap-2 border-b p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
            <Input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Student, Student ID or receipt no." className="pl-9" aria-label="Search" />
          </div>
          <Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="!w-auto" aria-label="From" />
          <Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="!w-auto" aria-label="To" />
          <Select value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }} className="!w-auto" aria-label="Method">
            <option value="">All methods</option>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
          </Select>
          {isFetching && <Spinner className="h-4 w-4" />}
        </div>
        {isLoading ? <div className="flex h-40 items-center justify-center"><Spinner /></div> : !data?.data.length ? (
          <EmptyState icon={<Wallet className="h-5 w-5" />} title="No payments in this period" />
        ) : (
          <>
            <Table>
              <thead><tr><Th>Receipt</Th><Th>Date</Th><Th>Student</Th><Th>Method</Th><Th className="text-right">Amount</Th><Th>Received by</Th><Th>Status</Th><Th /></tr></thead>
              <tbody>
                {data.data.map((p: any) => (
                  <tr key={p.id} className={p.status === 'reversed' ? 'text-fg-muted line-through decoration-danger/50' : ''}>
                    <Td className="font-mono text-xs">{p.receiptNo}</Td>
                    <Td>{fmtDate(p.paidOn)}</Td>
                    <Td><Link href={`/students/${p.studentId}`} className="font-medium hover:underline">{p.studentName}</Link><span className="block text-xs text-fg-muted">{p.studentCode}</span></Td>
                    <Td>{METHOD_LABELS[p.method] ?? p.method}{p.reference && <span className="block text-xs text-fg-muted">{p.reference}</span>}</Td>
                    <Td className="text-right font-medium tabular-nums">{fmtRs(p.amount)}</Td>
                    <Td>{p.collectedBy ?? '—'}</Td>
                    <Td><Badge tone={p.status === 'posted' ? 'active' : 'withdrawn'}>{p.status}</Badge></Td>
                    <Td className="whitespace-nowrap text-right">
                      <Button size="sm" variant="ghost" onClick={() => window.open(`/print/receipt/${p.id}`, '_blank')} aria-label="Print receipt"><Printer className="h-4 w-4" /></Button>
                      {can('payments.reverse') && p.status === 'posted' && <Button size="sm" variant="ghost" className="text-danger" onClick={() => setReversing(p)}>Reverse</Button>}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="flex items-center justify-between px-4 py-3 text-sm text-fg-muted">
              <span>{data.total} payments · page {page} of {totalPages}</span>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
                <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
              </div>
            </div>
          </>
        )}
      </Card>
      {reversing && <ReverseDialog payment={reversing} onClose={() => setReversing(null)} />}
    </>
  );
}
