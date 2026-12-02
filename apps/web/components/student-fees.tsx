'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Printer, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { CONCESSION_KINDS } from '@school/shared';
import { api, errorMessage } from '@/lib/api';
import { fmtDate, titleCase, today } from '@/lib/format';
import { FEE_STATUS_TONE, METHOD_LABELS, fmtRs, periodLabel, toPaisa } from '@/lib/money';
import { Badge, Button, EmptyState, ErrorNote, Field, Input, Modal, Select, Spinner, Table, Td, Th } from './ui';

function ConcessionDialog({ studentId, onClose }: { studentId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: heads } = useQuery({ queryKey: ['fee-heads'], queryFn: () => api.get('/fee-heads') });
  const [v, setV] = useState({ feeHeadId: '', kind: 'discount', mode: 'percent', value: '', reason: '', validFrom: today(), validTo: '' });
  const m = useMutation({
    mutationFn: () =>
      api.post(`/students/${studentId}/concessions`, {
        feeHeadId: v.feeHeadId || null,
        kind: v.kind,
        mode: v.mode,
        value: v.mode === 'percent' ? Math.round(Number(v.value) * 100) : toPaisa(v.value),
        reason: v.reason,
        validFrom: v.validFrom,
        validTo: v.validTo || null,
      }),
    onSuccess: () => { toast.success('Concession added. It applies to vouchers generated from now on.'); qc.invalidateQueries({ queryKey: ['student-fees', studentId] }); onClose(); },
  });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  return (
    <Modal open onClose={onClose} title="Add discount / scholarship" description="Applied automatically when new vouchers are generated. Existing vouchers do not change."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!v.value || !v.reason.trim()} onClick={() => m.mutate()}>Add</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorNote message={m.error ? errorMessage(m.error) : null} /></div>
        <Field label="Type"><Select value={v.kind} onChange={set('kind')}>{CONCESSION_KINDS.map((k) => <option key={k} value={k}>{titleCase(k)}</option>)}</Select></Field>
        <Field label="Applies to">
          <Select value={v.feeHeadId} onChange={set('feeHeadId')}>
            <option value="">All fee heads</option>
            {heads?.map((h: any) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </Select>
        </Field>
        <Field label="Discount as"><Select value={v.mode} onChange={set('mode')}><option value="percent">Percent (%)</option><option value="fixed">Fixed amount (Rs.)</option></Select></Field>
        <Field label={v.mode === 'percent' ? 'Percent' : 'Rs. per voucher'} required><Input inputMode="decimal" value={v.value} onChange={set('value')} placeholder={v.mode === 'percent' ? '25' : '1000'} /></Field>
        <Field label="From" required><Input type="date" value={v.validFrom} onChange={set('validFrom')} /></Field>
        <Field label="Until" hint="Empty = no end"><Input type="date" value={v.validTo} onChange={set('validTo')} /></Field>
        <Field label="Reason" required className="sm:col-span-2"><Input value={v.reason} onChange={set('reason')} placeholder="e.g. Sibling discount, Merit scholarship" /></Field>
      </div>
    </Modal>
  );
}

export function StudentFeesTab({ studentId, canCollect, canConcession }: { studentId: string; canCollect: boolean; canConcession: boolean }) {
  const qc = useQueryClient();
  const [view, setView] = useState<'vouchers' | 'payments' | 'ledger'>('vouchers');
  const [addConcession, setAddConcession] = useState(false);
  const { data: f, isLoading } = useQuery({ queryKey: ['student-fees', studentId], queryFn: () => api.get(`/students/${studentId}/fees`) });
  const revoke = useMutation({
    mutationFn: (id: string) => api.post(`/concessions/${id}/revoke`),
    onSuccess: () => { toast.success('Concession revoked'); qc.invalidateQueries({ queryKey: ['student-fees', studentId] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (isLoading || !f) return <div className="flex h-40 items-center justify-center"><Spinner /></div>;
  const monthly = f.feeStructure.filter((s: any) => s.frequency === 'monthly').reduce((a: number, s: any) => a + s.amount, 0);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border p-4">
          <p className="text-xs font-medium uppercase text-fg-muted">Status</p>
          <p className="mt-2"><Badge tone={FEE_STATUS_TONE[f.status]}>{f.status === 'none' ? 'no vouchers' : f.status}</Badge></p>
        </div>
        <div className="rounded-xl border p-4"><p className="text-xs font-medium uppercase text-fg-muted">Outstanding</p><p className={`mt-1 text-xl font-semibold ${f.outstanding ? 'text-danger' : ''}`}>{fmtRs(f.outstanding)}</p>{f.overdue > 0 && <p className="text-xs text-danger">{fmtRs(f.overdue)} overdue</p>}</div>
        <div className="rounded-xl border p-4"><p className="text-xs font-medium uppercase text-fg-muted">Total paid</p><p className="mt-1 text-xl font-semibold">{fmtRs(f.totalPaid)}</p>{f.lastPaymentOn && <p className="text-xs text-fg-muted">Last: {fmtDate(f.lastPaymentOn)}</p>}</div>
        <div className="rounded-xl border p-4"><p className="text-xs font-medium uppercase text-fg-muted">Monthly fee</p><p className="mt-1 text-xl font-semibold">{monthly ? fmtRs(monthly) : '—'}</p>{f.nextDue && <p className="text-xs text-fg-muted">Next due: {fmtDate(f.nextDue)}</p>}</div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border p-0.5 text-sm">
          {(['vouchers', 'payments', 'ledger'] as const).map((v) => (
            <button key={v} onClick={() => setView(v)} className={`rounded-md px-3 py-1.5 capitalize ${view === v ? 'bg-brand text-brand-fg' : 'text-fg-muted hover:text-fg'}`}>
              {v === 'ledger' ? 'Ledger' : v === 'vouchers' ? `Vouchers (${f.invoices.length})` : `Payments (${f.payments.length})`}
            </button>
          ))}
        </div>
        {canCollect && f.outstanding > 0 && <Link href={`/fees/collect?studentId=${studentId}`}><Button size="sm"><Wallet className="h-4 w-4" /> Collect fee</Button></Link>}
      </div>

      {view === 'vouchers' && (f.invoices.length === 0 ? <EmptyState title="No vouchers yet" description="Vouchers appear after they are generated in Fees → Vouchers." /> : (
        <Table>
          <thead><tr><Th>Month</Th><Th>Voucher</Th><Th>Due</Th><Th className="text-right">Amount</Th><Th className="text-right">Paid</Th><Th className="text-right">Balance</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>
            {f.invoices.map((i: any) => (
              <tr key={i.id}>
                <Td className="font-medium">{periodLabel(i.period, i.kind)}</Td>
                <Td className="font-mono text-xs">{i.invoiceNo}</Td>
                <Td>{i.dueDate}</Td>
                <Td className="text-right tabular-nums">{fmtRs(i.total)}{(i.concession > 0 || i.lateFee > 0) && <span className="block text-xs text-fg-muted">{i.concession > 0 ? `− ${fmtRs(i.concession)} conc.` : ''}{i.lateFee > 0 ? ` + ${fmtRs(i.lateFee)} late` : ''}</span>}</Td>
                <Td className="text-right tabular-nums">{fmtRs(i.paid)}</Td>
                <Td className="text-right font-medium tabular-nums">{fmtRs(i.balance)}</Td>
                <Td><Badge tone={FEE_STATUS_TONE[i.overdue ? 'overdue' : i.status]}>{i.overdue ? 'overdue' : i.status}</Badge></Td>
                <Td className="text-right"><Button size="sm" variant="ghost" aria-label="Print voucher" onClick={() => window.open(`/print/invoice/${i.id}`, '_blank')}><Printer className="h-4 w-4" /></Button></Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ))}

      {view === 'payments' && (f.payments.length === 0 ? <EmptyState title="No payments yet" /> : (
        <Table>
          <thead><tr><Th>Date</Th><Th>Receipt</Th><Th>For</Th><Th>Method</Th><Th className="text-right">Amount</Th><Th>Received by</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>
            {f.payments.map((p: any) => (
              <tr key={p.id} className={p.status === 'reversed' ? 'text-fg-muted line-through' : ''}>
                <Td>{fmtDate(p.paidOn)}</Td>
                <Td className="font-mono text-xs">{p.receiptNo}</Td>
                <Td className="text-xs">{p.months ? p.months.split(', ').map((m: string) => periodLabel(m)).join(', ') : '—'}</Td>
                <Td>{METHOD_LABELS[p.method] ?? p.method}{p.reference && <span className="block text-xs text-fg-muted">{p.reference}</span>}</Td>
                <Td className="text-right font-medium tabular-nums">{fmtRs(p.amount)}</Td>
                <Td>{p.collectedBy ?? '—'}</Td>
                <Td><Badge tone={p.status === 'posted' ? 'active' : 'withdrawn'}>{p.status}</Badge></Td>
                <Td className="text-right"><Button size="sm" variant="ghost" aria-label="Print receipt" onClick={() => window.open(`/print/receipt/${p.id}`, '_blank')}><Printer className="h-4 w-4" /></Button></Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ))}

      {view === 'ledger' && (f.ledger.length === 0 ? <EmptyState title="No entries" /> : (
        <Table>
          <thead><tr><Th>Date</Th><Th>Entry</Th><Th className="text-right">Charged</Th><Th className="text-right">Received</Th><Th className="text-right">Balance</Th></tr></thead>
          <tbody>
            {f.ledger.map((l: any) => (
              <tr key={l.id}>
                <Td className="whitespace-nowrap">{fmtDate(l.date)}</Td>
                <Td>{l.description}</Td>
                <Td className="text-right tabular-nums">{l.debit ? fmtRs(l.debit) : ''}</Td>
                <Td className="text-right tabular-nums text-ok">{l.credit ? fmtRs(l.credit) : ''}</Td>
                <Td className="text-right font-medium tabular-nums">{fmtRs(l.balance)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ))}

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold">Discounts & scholarships</h3>
          {canConcession && <Button size="sm" variant="secondary" onClick={() => setAddConcession(true)}><Plus className="h-4 w-4" /> Add</Button>}
        </div>
        {f.concessions.length === 0 ? <p className="text-sm text-fg-muted">None.</p> : (
          <ul className="space-y-2">
            {f.concessions.map((c: any) => (
              <li key={c.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${c.status === 'revoked' ? 'opacity-60' : ''}`}>
                <span>
                  <span className="font-medium">{c.mode === 'percent' ? `${c.value / 100}%` : fmtRs(c.value)}</span> {titleCase(c.kind)} on {c.feeHead ?? 'all fees'}
                  <span className="block text-xs text-fg-muted">{c.reason} · from {fmtDate(c.validFrom)}{c.validTo ? ` to ${fmtDate(c.validTo)}` : ''}{c.createdBy ? ` · by ${c.createdBy}` : ''}</span>
                </span>
                {c.status === 'active' ? (canConcession && <Button size="sm" variant="ghost" className="text-danger" onClick={() => confirm('Revoke this concession? Future vouchers will charge the full amount.') && revoke.mutate(c.id)}>Revoke</Button>) : <Badge>revoked</Badge>}
              </li>
            ))}
          </ul>
        )}
      </section>
      {addConcession && <ConcessionDialog studentId={studentId} onClose={() => setAddConcession(false)} />}
    </div>
  );
}
