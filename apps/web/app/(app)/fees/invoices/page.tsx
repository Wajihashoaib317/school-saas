'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, FilePlus2, Printer, Receipt as ReceiptIcon, Search, TimerReset } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, StatCard, Table, Td, Textarea, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { today } from '@/lib/format';
import { useCan, useClasses } from '@/lib/hooks';
import { FEE_STATUS_TONE, currentPeriod, fmtRs, periodLabel } from '@/lib/money';

function GenerateDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const { data: classes } = useClasses();
  const [period, setPeriod] = useState(currentPeriod());
  const [classId, setClassId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const body = () => ({ period, classId: classId || undefined, dueDate: dueDate || undefined });
  const dry = useMutation({ mutationFn: () => api.post('/invoices/generate', { ...body(), dryRun: true }), onSuccess: setPreview });
  const run = useMutation({
    mutationFn: () => api.post('/invoices/generate', body()),
    onSuccess: (r) => {
      toast.success(`${r.created} vouchers created for ${periodLabel(r.period)}`);
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    },
  });
  const err = dry.error || run.error;
  return (
    <Modal open onClose={onClose} wide title="Generate monthly fee vouchers" description="Uses each class's fee structure and every student's discounts. Running it again for the same month skips students who already have a voucher."
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        {!preview ? <Button loading={dry.isPending} onClick={() => dry.mutate()}>Preview</Button>
          : <Button loading={run.isPending} disabled={!preview.created} onClick={() => run.mutate()}>Create {preview.created} vouchers</Button>}
      </>}>
      <div className="space-y-4">
        <ErrorNote message={err ? errorMessage(err) : null} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field label="Fee month" required><Input type="month" value={period} onChange={(e) => { setPeriod(e.target.value); setPreview(null); }} /></Field>
          <Field label="Class" hint="Leave empty for all classes">
            <Select value={classId} onChange={(e) => { setClassId(e.target.value); setPreview(null); }}>
              <option value="">All classes</option>
              {classes?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Due date" hint="Default: due day from Fee settings"><Input type="date" value={dueDate} onChange={(e) => { setDueDate(e.target.value); setPreview(null); }} /></Field>
        </div>
        {preview && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard label="New vouchers" value={preview.created} />
              <StatCard label="Total amount" value={fmtRs(preview.totalAmount)} />
              <StatCard label="Already had one" value={preview.skippedExisting} />
              <StatCard label="No fee set" value={preview.skippedNoFees} hint={preview.skippedNoFees ? 'Set fees in Fee setup' : undefined} />
            </div>
            {preview.preview?.length > 0 && (
              <div className="max-h-72 overflow-y-auto rounded-lg border">
                <Table>
                  <thead><tr><Th>Student</Th><Th>Class</Th><Th className="text-right">Fee</Th><Th className="text-right">Concession</Th><Th className="text-right">Payable</Th></tr></thead>
                  <tbody>
                    {preview.preview.map((p: any) => (
                      <tr key={p.studentId}><Td>{p.name} <span className="text-xs text-fg-muted">{p.studentCode}</span></Td><Td>{p.class}</Td>
                        <Td className="text-right tabular-nums">{fmtRs(p.gross)}</Td><Td className="text-right tabular-nums">{p.concession ? fmtRs(p.concession) : '—'}</Td>
                        <Td className="text-right font-medium tabular-nums">{fmtRs(p.total)}</Td></tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

function VoidDialog({ invoice, onClose }: { invoice: any; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => api.post(`/invoices/${invoice.id}/void`, { reason }),
    onSuccess: () => { toast.success('Voucher voided'); qc.invalidateQueries({ queryKey: ['invoices'] }); onClose(); },
  });
  return (
    <Modal open onClose={onClose} title={`Void ${invoice.invoiceNo}?`} description="The voucher stays in history marked VOID and the amount is removed from the student's balance."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" disabled={reason.trim().length < 3} loading={m.isPending} onClick={() => m.mutate()}>Void voucher</Button></>}>
      <div className="space-y-3"><ErrorNote message={m.error ? errorMessage(m.error) : null} /><Field label="Reason" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
    </Modal>
  );
}

function InvoicesList() {
  const router = useRouter();
  const sp = useSearchParams();
  const can = useCan();
  const qc = useQueryClient();
  const { data: classes } = useClasses();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const [dialog, setDialog] = useState<null | 'generate'>(null);
  const [voiding, setVoiding] = useState<any>(null);
  const params = new URLSearchParams(sp.toString());
  if (!params.has('period') && !params.has('status')) params.set('period', currentPeriod());
  const page = Number(sp.get('page') ?? 1);
  const set = (k: string, v: string | null) => {
    const p = new URLSearchParams(params.toString());
    v ? p.set(k, v) : p.delete(k);
    if (k !== 'page') p.delete('page');
    router.replace(`/fees/invoices?${p.toString()}`);
  };
  useEffect(() => {
    const t = setTimeout(() => (sp.get('q') ?? '') !== q.trim() && set('q', q.trim() || null), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const { data, isLoading, isFetching } = useQuery({ queryKey: ['invoices', params.toString()], queryFn: () => api.get(`/invoices?${params.toString()}`), placeholderData: keepPreviousData });
  const late = useMutation({
    mutationFn: () => api.post('/invoices/late-fees', { asOf: today() }),
    onSuccess: (r) => { toast.success(r.applied ? `Late fee added to ${r.applied} overdue vouchers` : 'No overdue vouchers without a late fee'); qc.invalidateQueries({ queryKey: ['invoices'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const period = params.get('period');
  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <PageHeader title="Fee vouchers" description="Monthly vouchers, what is paid and what is still due"
        actions={<>
          {period && <Button variant="secondary" onClick={() => window.open(`/print/invoices?period=${period}${params.get('classId') ? `&classId=${params.get('classId')}` : ''}`, '_blank')}><Printer className="h-4 w-4" /> Print unpaid</Button>}
          {can('fees.generate') && <Button variant="secondary" loading={late.isPending} onClick={() => confirm('Add the late fee to every overdue voucher that does not have one yet?') && late.mutate()}><TimerReset className="h-4 w-4" /> Apply late fee</Button>}
          {can('fees.generate') && <Button onClick={() => setDialog('generate')}><FilePlus2 className="h-4 w-4" /> Generate vouchers</Button>}
        </>} />
      {data && (
        <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-3">
          <StatCard label="Vouchers" value={data.total} />
          <StatCard label="Billed" value={fmtRs(data.sumTotal)} />
          <StatCard label="Still due" value={fmtRs(data.sumBalance)} />
        </div>
      )}
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Student, Student ID or voucher no." className="pl-9" aria-label="Search" />
          </div>
          <Input type="month" value={period ?? ''} onChange={(e) => set('period', e.target.value || null)} className="!w-auto" aria-label="Fee month" />
          <Select value={params.get('status') ?? ''} onChange={(e) => set('status', e.target.value || null)} className="!w-auto" aria-label="Status">
            <option value="">Any status</option><option value="open">Unpaid + partial</option><option value="overdue">Overdue</option>
            <option value="unpaid">Unpaid</option><option value="partial">Partial</option><option value="paid">Paid</option><option value="void">Void</option>
          </Select>
          <Select value={params.get('classId') ?? ''} onChange={(e) => set('classId', e.target.value || null)} className="!w-auto" aria-label="Class">
            <option value="">All classes</option>
            {classes?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          {isFetching && <Spinner className="h-4 w-4" />}
        </div>
        {isLoading ? <div className="flex h-40 items-center justify-center"><Spinner /></div> : !data?.data.length ? (
          <EmptyState icon={<ReceiptIcon className="h-5 w-5" />} title="No vouchers" description={can('fees.generate') ? 'Set fees in Fee setup, then generate this month’s vouchers.' : undefined}
            action={can('fees.generate') && <Button size="sm" onClick={() => setDialog('generate')}>Generate vouchers</Button>} />
        ) : (
          <>
            <Table>
              <thead><tr><Th>Student</Th><Th>Month</Th><Th>Voucher</Th><Th>Due</Th><Th className="text-right">Amount</Th><Th className="text-right">Paid</Th><Th className="text-right">Balance</Th><Th>Status</Th><Th /></tr></thead>
              <tbody>
                {data.data.map((i: any) => (
                  <tr key={i.id} className="hover:bg-muted/40">
                    <Td><Link href={`/students/${i.studentId}`} className="font-medium hover:underline">{i.studentName}</Link><span className="block text-xs text-fg-muted">{i.studentCode} · {i.className ?? '—'}</span></Td>
                    <Td>{periodLabel(i.period, i.kind)}</Td>
                    <Td className="font-mono text-xs">{i.invoiceNo}</Td>
                    <Td className={i.overdue ? 'font-medium text-danger' : ''}>{i.dueDate}</Td>
                    <Td className="text-right tabular-nums">{fmtRs(i.total)}{i.concession > 0 && <span className="block text-xs text-fg-muted">− {fmtRs(i.concession)} conc.</span>}</Td>
                    <Td className="text-right tabular-nums">{fmtRs(i.paid)}</Td>
                    <Td className="text-right font-medium tabular-nums">{fmtRs(i.balance)}</Td>
                    <Td><Badge tone={FEE_STATUS_TONE[i.overdue ? 'overdue' : i.status]}>{i.overdue ? 'overdue' : i.status}</Badge></Td>
                    <Td className="whitespace-nowrap text-right">
                      <Button size="sm" variant="ghost" onClick={() => window.open(`/print/invoice/${i.id}`, '_blank')} aria-label="Print voucher"><Printer className="h-4 w-4" /></Button>
                      {can('payments.collect') && (i.status === 'unpaid' || i.status === 'partial') && <Link href={`/fees/collect?studentId=${i.studentId}`}><Button size="sm" variant="ghost">Collect</Button></Link>}
                      {can('fees.generate') && i.status === 'unpaid' && <Button size="sm" variant="ghost" className="text-danger" onClick={() => setVoiding(i)}>Void</Button>}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="flex items-center justify-between px-4 py-3 text-sm text-fg-muted">
              <span>Page {page} of {totalPages}</span>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => set('page', String(page - 1))}><ChevronLeft className="h-4 w-4" /></Button>
                <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => set('page', String(page + 1))}><ChevronRight className="h-4 w-4" /></Button>
              </div>
            </div>
          </>
        )}
      </Card>
      {dialog === 'generate' && <GenerateDialog onClose={() => setDialog(null)} />}
      {voiding && <VoidDialog invoice={voiding} onClose={() => setVoiding(null)} />}
    </>
  );
}

export default function Page() {
  return <Suspense><InvoicesList /></Suspense>;
}
