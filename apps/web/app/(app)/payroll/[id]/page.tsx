'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Banknote, ChevronLeft, Pencil, Printer, RefreshCw, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { fieldError } from '@/components/staff-dialogs';
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, PageLoader, Select, StatCard, Table, Td, Textarea, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDate, fmtDateTime, today } from '@/lib/format';
import { METHOD_LABELS, fmtRs, periodLabel, toPaisa, toRupees } from '@/lib/money';
import { RUN_LABEL, RUN_TONE } from '@/lib/payroll';

function useRunMutation(id: string, fn: (body?: any) => Promise<any>, done: string, onDone?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      toast.success(done);
      qc.invalidateQueries({ queryKey: ['payroll'] });
      qc.invalidateQueries({ queryKey: ['staff'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      onDone?.();
    },
  });
}

function AdjustDialog({ runId, slip, onClose }: { runId: string; slip: any; onClose: () => void }) {
  const [v, setV] = useState({
    daysPayable: String(slip.daysPayable),
    bonus: slip.bonus ? String(toRupees(slip.bonus)) : '',
    extraDeduction: slip.extraDeduction ? String(toRupees(slip.extraDeduction)) : '',
    advanceRecovery: String(toRupees(slip.advanceRecovery)),
    note: slip.note ?? '',
  });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const m = useRunMutation(runId, () => {
    const body: any = { bonus: toPaisa(v.bonus || '0'), extraDeduction: toPaisa(v.extraDeduction || '0'), note: v.note };
    if (Number(v.daysPayable) !== slip.daysPayable) body.daysPayable = Number(v.daysPayable);
    if (toPaisa(v.advanceRecovery || '0') !== slip.advanceRecovery) body.advanceRecovery = toPaisa(v.advanceRecovery || '0');
    return api.put(`/payroll-runs/${runId}/payslips/${slip.id}`, body);
  }, 'Payslip updated', onClose);
  return (
    <Modal open onClose={onClose} title={`Adjust ${slip.fullName}`} description="Changes apply to this month only. Basic and allowances are paid for the days you enter."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate(undefined)}>Save</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorNote message={m.error ? errorMessage(m.error) : null} /></div>
        <Field label={`Days to pay (of ${slip.daysInMonth})`} hint="Reduce for unpaid leave / absence" error={fieldError(m.error, 'daysPayable')}>
          <Input type="number" min={0} max={slip.daysInMonth} value={v.daysPayable} onChange={set('daysPayable')} />
        </Field>
        <Field label="Bonus (Rs.)" error={fieldError(m.error, 'bonus')}><Input inputMode="decimal" value={v.bonus} onChange={set('bonus')} placeholder="0" /></Field>
        <Field label="Extra deduction (Rs.)" hint="e.g. fine, late arrivals" error={fieldError(m.error, 'extraDeduction')}><Input inputMode="decimal" value={v.extraDeduction} onChange={set('extraDeduction')} placeholder="0" /></Field>
        <Field label="Advance recovery (Rs.)" hint="Set 0 to skip this month" error={fieldError(m.error, 'advanceRecovery')}><Input inputMode="decimal" value={v.advanceRecovery} onChange={set('advanceRecovery')} /></Field>
        <Field label="Note (shown on payslip)" className="sm:col-span-2"><Input value={v.note} onChange={set('note')} /></Field>
      </div>
    </Modal>
  );
}

function PaidDialog({ runId, net, onClose }: { runId: string; net: number; onClose: () => void }) {
  const [paidOn, setPaidOn] = useState(today());
  const [method, setMethod] = useState('bank');
  const m = useRunMutation(runId, () => api.post(`/payroll-runs/${runId}/paid`, { paidOn, method }), 'Payroll marked as paid', onClose);
  return (
    <Modal open onClose={onClose} title="Mark salaries as paid" description={`Total ${fmtRs(net)}. After this the payroll is final and cannot be changed.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate(undefined)}>Mark paid</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorNote message={m.error ? errorMessage(m.error) : null} /></div>
        <Field label="Paid on" required><Input type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></Field>
        <Field label="Paid by"><Select value={method} onChange={(e) => setMethod(e.target.value)}><option value="bank">Bank transfer</option><option value="cash">Cash</option><option value="cheque">Cheque</option></Select></Field>
      </div>
    </Modal>
  );
}

function CancelDialog({ runId, approved, onClose }: { runId: string; approved: boolean; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const m = useRunMutation(runId, () => api.post(`/payroll-runs/${runId}/cancel`, { reason }), 'Payroll cancelled', onClose);
  return (
    <Modal open onClose={onClose} title="Cancel this payroll?"
      description={approved ? 'Advance amounts recovered by this payroll are given back. You can prepare the month again afterwards.' : 'You can prepare the month again afterwards.'}
      footer={<><Button variant="secondary" onClick={onClose}>Keep</Button><Button variant="danger" disabled={reason.trim().length < 3} loading={m.isPending} onClick={() => m.mutate(undefined)}>Cancel payroll</Button></>}>
      <div className="space-y-3"><ErrorNote message={m.error ? errorMessage(m.error) : null} /><Field label="Reason" required><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field></div>
    </Modal>
  );
}

export default function PayrollRunPage() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error } = useQuery({ queryKey: ['payroll', id], queryFn: () => api.get(`/payroll-runs/${id}`) });
  const [adjusting, setAdjusting] = useState<any>(null);
  const [dialog, setDialog] = useState<null | 'paid' | 'cancel'>(null);
  const refresh = useRunMutation(id, () => api.post(`/payroll-runs/${id}/refresh`), 'Recalculated with latest salaries');
  const approve = useRunMutation(id, () => api.post(`/payroll-runs/${id}/approve`), 'Payroll approved');
  if (isLoading) return <PageLoader />;
  if (error || !data) return <EmptyState title="Could not load this payroll" description={errorMessage(error)} />;
  const { run, payslips, access } = data;
  const actionError = refresh.error ?? approve.error;

  return (
    <>
      <Link href="/payroll" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ChevronLeft className="h-4 w-4" /> Payroll</Link>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold">Payroll · {periodLabel(run.period)}</h1>
            <Badge tone={RUN_TONE[run.status]} className="normal-case">{RUN_LABEL[run.status]}</Badge>
          </div>
          <p className="mt-1 text-sm text-fg-muted">
            Prepared by {run.preparedBy ?? '—'} on {fmtDateTime(run.createdAt)}
            {run.approvedBy && <> · Approved by {run.approvedBy} on {fmtDateTime(run.approvedAt)}</>}
            {run.paidOn && <> · Paid {fmtDate(run.paidOn)} by {METHOD_LABELS[run.paymentMethod] ?? run.paymentMethod}</>}
            {run.cancelReason && <> · Cancelled: {run.cancelReason}</>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {run.status !== 'cancelled' && <Button variant="secondary" onClick={() => window.open(`/print/payroll/${id}`, '_blank')}><Printer className="h-4 w-4" /> Print all payslips</Button>}
          {access.canEdit && <Button variant="secondary" loading={refresh.isPending} onClick={() => refresh.mutate(undefined)}><RefreshCw className="h-4 w-4" /> Recalculate</Button>}
          {access.canApprove && <Button loading={approve.isPending} onClick={() => approve.mutate(undefined)}><BadgeCheck className="h-4 w-4" /> Approve</Button>}
          {access.canMarkPaid && <Button onClick={() => setDialog('paid')}><Banknote className="h-4 w-4" /> Mark paid</Button>}
          {access.canCancel && <Button variant="ghost" className="text-danger" onClick={() => setDialog('cancel')}><XCircle className="h-4 w-4" /> Cancel</Button>}
        </div>
      </div>
      {access.approveBlockedReason && <div className="mb-4 rounded-lg border border-warn/30 bg-warn/5 px-4 py-3 text-sm">{access.approveBlockedReason}</div>}
      {run.status === 'draft' && !access.canApprove && !access.approveBlockedReason && (
        <div className="mb-4 rounded-lg border border-brand/30 bg-brand/5 px-4 py-3 text-sm">This payroll is waiting for the principal or owner to approve it. Salaries are not final until approved.</div>
      )}
      <ErrorNote message={actionError ? errorMessage(actionError) : null} />

      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Staff" value={run.staff} />
        <StatCard label="Gross pay" value={fmtRs(run.totalGross)} />
        <StatCard label="Deductions" value={fmtRs(run.totalDeductions)} hint="Including advance recovery" />
        <StatCard label="Net pay" value={fmtRs(run.totalNet)} />
      </div>

      <Card>
        <Table>
          <thead><tr><Th>Staff</Th><Th className="text-right">Days</Th><Th className="text-right">Basic</Th><Th className="text-right">Allowances</Th><Th className="text-right">Bonus</Th><Th className="text-right">Deductions</Th><Th className="text-right">Advance</Th><Th className="text-right">Net pay</Th><Th>Bank</Th><Th /></tr></thead>
          <tbody>
            {payslips.map((p: any) => (
              <tr key={p.id}>
                <Td><Link href={`/staff/${p.staffId}`} className="font-medium hover:underline">{p.fullName}</Link><span className="block text-xs text-fg-muted">{p.employeeCode} · {p.designation}</span>{p.note && <span className="block text-xs text-warn">{p.note}</span>}</Td>
                <Td className={`text-right tabular-nums ${p.daysPayable < p.daysInMonth ? 'text-warn' : ''}`}>{p.daysPayable}/{p.daysInMonth}</Td>
                <Td className="text-right tabular-nums">{fmtRs(p.basic)}</Td>
                <Td className="text-right tabular-nums">{fmtRs(p.allowances)}</Td>
                <Td className="text-right tabular-nums">{p.bonus ? fmtRs(p.bonus) : '—'}</Td>
                <Td className="text-right tabular-nums">{fmtRs(p.deductions + p.extraDeduction)}</Td>
                <Td className="text-right tabular-nums">{p.advanceRecovery ? fmtRs(p.advanceRecovery) : '—'}</Td>
                <Td className="text-right font-semibold tabular-nums">{fmtRs(p.net)}</Td>
                <Td className="text-xs">{p.bankName ? `${p.bankName} ••${p.bankLast4 ?? ''}` : 'Cash'}</Td>
                <Td className="whitespace-nowrap text-right">
                  {access.canEdit && <Button size="sm" variant="ghost" onClick={() => setAdjusting(p)} aria-label={`Adjust ${p.fullName}`}><Pencil className="h-4 w-4" /></Button>}
                  <Button size="sm" variant="ghost" onClick={() => window.open(`/print/payslip/${p.id}`, '_blank')} aria-label={`Print payslip for ${p.fullName}`}><Printer className="h-4 w-4" /></Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      {adjusting && <AdjustDialog runId={id} slip={adjusting} onClose={() => setAdjusting(null)} />}
      {dialog === 'paid' && <PaidDialog runId={id} net={run.totalNet} onClose={() => setDialog(null)} />}
      {dialog === 'cancel' && <CancelDialog runId={id} approved={run.status === 'approved'} onClose={() => setDialog(null)} />}
    </>
  );
}
