'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Printer, Search, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { PAYMENT_METHODS } from '@school/shared';
import { Avatar, Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Field, Input, PageHeader, Select, Spinner, Table, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { today } from '@/lib/format';
import { METHOD_LABELS, fmtRs, periodLabel, toPaisa, toRupees } from '@/lib/money';

function StudentPicker({ onPick }: { onPick: (s: any) => void }) {
  const [q, setQ] = useState('');
  const [d, setD] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  useEffect(() => {
    const t = setTimeout(() => setD(q.trim()), 180);
    return () => clearTimeout(t);
  }, [q]);
  const { data, isFetching } = useQuery({
    queryKey: ['collect-search', d],
    queryFn: () => api.get(`/students?q=${encodeURIComponent(d)}&status=active&pageSize=8`),
    enabled: d.length >= 2,
  });
  const results: any[] = d.length >= 2 ? data?.data ?? [] : [];
  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
        <Input
          ref={ref}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && results[0] && onPick(results[0])}
          placeholder="Student name, Student ID, admission no or parent phone"
          className="h-12 pl-9 text-base"
          aria-label="Find student"
        />
        {isFetching && <Spinner className="absolute right-3 top-3.5 h-5 w-5" />}
      </div>
      {results.length > 0 && (
        <ul className="mt-2 divide-y overflow-hidden rounded-xl border">
          {results.map((s) => (
            <li key={s.id}>
              <button onClick={() => onPick(s)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/60">
                <Avatar name={s.fullName} src={s.hasPhoto ? `/api/v1/students/${s.id}/photo` : null} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{s.fullName}</span>
                  <span className="block text-xs text-fg-muted">{s.studentCode} · {s.className ? `${s.className}-${s.sectionName}` : '—'} · {s.guardianName}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {d.length >= 2 && !isFetching && results.length === 0 && <p className="mt-3 text-sm text-fg-muted">No active student matches “{d}”.</p>}
    </div>
  );
}

function CollectForm({ student, onDone }: { student: any; onDone: (receipt: any) => void }) {
  const qc = useQueryClient();
  const { data: fees, isLoading } = useQuery({ queryKey: ['student-fees', student.id], queryFn: () => api.get(`/students/${student.id}/fees`) });
  const open = useMemo(() => (fees?.invoices ?? []).filter((i: any) => i.status === 'unpaid' || i.status === 'partial').reverse(), [fees]);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<string>('cash');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const [notes, setNotes] = useState('');
  const idemKey = useMemo(() => `pay-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`, []);
  useEffect(() => {
    if (fees) setAmount(String(toRupees(fees.outstanding)));
  }, [fees]);

  const pay = useMutation({
    mutationFn: () =>
      fetch('/api/v1/payments', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'Idempotency-Key': idemKey },
        body: JSON.stringify({ studentId: student.id, amount: toPaisa(amount), method, reference: reference || null, paidOn, notes: notes || null }),
      }).then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw Object.assign(new Error(body.detail ?? body.title), { detail: body.detail, title: body.title, errors: body.errors ?? [] });
        return body;
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['student-fees', student.id] });
      qc.invalidateQueries({ queryKey: ['student', student.id] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['payments'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      onDone(r);
    },
  });

  if (isLoading || !fees) return <div className="flex h-40 items-center justify-center"><Spinner /></div>;
  const paisa = toPaisa(amount);
  const invalid = !Number.isFinite(paisa) || paisa <= 0 || paisa > fees.outstanding;

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
      <Card className="lg:col-span-3">
        <CardHeader title="Open vouchers" description="Payment is applied to the oldest voucher first." />
        {open.length === 0 ? (
          <EmptyState icon={<CheckCircle2 className="h-5 w-5" />} title="Nothing due" description="This student has no outstanding fee." />
        ) : (
          <Table>
            <thead><tr><Th>Month</Th><Th>Voucher</Th><Th>Due</Th><Th className="text-right">Amount</Th><Th className="text-right">Paid</Th><Th className="text-right">Balance</Th></tr></thead>
            <tbody>
              {open.map((i: any) => (
                <tr key={i.id}>
                  <Td className="font-medium">{periodLabel(i.period, i.kind)}{i.overdue && <Badge tone="withdrawn" className="ml-2">Overdue</Badge>}</Td>
                  <Td className="font-mono text-xs">{i.invoiceNo}</Td>
                  <Td>{i.dueDate}</Td>
                  <Td className="text-right tabular-nums">{fmtRs(i.total)}</Td>
                  <Td className="text-right tabular-nums">{fmtRs(i.paid)}</Td>
                  <Td className="text-right font-medium tabular-nums">{fmtRs(i.balance)}</Td>
                </tr>
              ))}
              <tr className="bg-muted/40">
                <Td className="font-semibold" >Total outstanding</Td><Td /><Td /><Td /><Td />
                <Td className="text-right text-base font-semibold tabular-nums">{fmtRs(fees.outstanding)}</Td>
              </tr>
            </tbody>
          </Table>
        )}
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader title="Receive payment" />
        <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); if (!invalid) pay.mutate(); }}>
          <ErrorNote message={pay.error ? errorMessage(pay.error) || (pay.error as any).detail : null} />
          <Field label="Amount (Rs.)" required error={paisa > fees.outstanding ? `More than outstanding ${fmtRs(fees.outstanding)}` : undefined}>
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="h-12 text-lg font-semibold" disabled={!open.length} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Method">
              <Select value={method} onChange={(e) => setMethod(e.target.value)}>
                {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
              </Select>
            </Field>
            <Field label="Date"><Input type="date" value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} /></Field>
          </div>
          {method !== 'cash' && <Field label="Reference / transaction no."><Input value={reference} onChange={(e) => setReference(e.target.value)} /></Field>}
          <Field label="Note"><Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" /></Field>
          <Button type="submit" className="h-12 w-full text-base" disabled={!open.length || invalid} loading={pay.isPending}>
            <Wallet className="h-5 w-5" /> Receive {Number.isFinite(paisa) && paisa > 0 ? fmtRs(paisa) : ''}
          </Button>
        </form>
      </Card>
    </div>
  );
}

function CollectPage() {
  const sp = useSearchParams();
  const router = useRouter();
  const [student, setStudent] = useState<any>(null);
  const [receipt, setReceipt] = useState<any>(null);
  const preset = sp.get('studentId');
  const { data: presetStudent } = useQuery({ queryKey: ['student', preset], queryFn: () => api.get(`/students/${preset}`), enabled: !!preset && !student });
  useEffect(() => {
    if (presetStudent && !student) {
      const s = presetStudent.student;
      const c = presetStudent.currentEnrollment;
      setStudent({ id: s.id, fullName: s.fullName, studentCode: s.studentCode, hasPhoto: s.hasPhoto, className: c?.className, sectionName: c?.sectionName });
    }
  }, [presetStudent, student]);
  const reset = () => { setStudent(null); setReceipt(null); router.replace('/fees/collect'); };

  return (
    <>
      <PageHeader title="Fee counter" description="Find the student, receive the fee, print the receipt." actions={<Link href="/fees/payments"><Button variant="secondary">Today’s collection</Button></Link>} />
      {receipt ? (
        <Card className="mx-auto max-w-lg p-8 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-ok" />
          <p className="mt-3 text-lg font-semibold">{fmtRs(receipt.amount)} received</p>
          <p className="mt-1 text-sm text-fg-muted">Receipt <span className="font-mono">{receipt.receiptNo}</span> · {receipt.studentName}</p>
          <p className="mt-1 text-sm text-fg-muted">Remaining balance: {fmtRs(receipt.balanceAfter)}</p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button onClick={() => window.open(`/print/receipt/${receipt.id}`, '_blank')}><Printer className="h-4 w-4" /> Print receipt</Button>
            <Button variant="secondary" onClick={reset}>Next student</Button>
          </div>
        </Card>
      ) : !student ? (
        <Card className="mx-auto max-w-2xl p-6"><StudentPicker onPick={setStudent} /></Card>
      ) : (
        <div className="space-y-4">
          <Card className="flex flex-wrap items-center gap-4 p-4">
            <Avatar name={student.fullName} src={student.hasPhoto ? `/api/v1/students/${student.id}/photo` : null} size={48} />
            <div className="min-w-0 flex-1">
              <Link href={`/students/${student.id}`} className="text-lg font-semibold hover:underline">{student.fullName}</Link>
              <p className="text-sm text-fg-muted">{student.studentCode} · {student.className ? `${student.className}-${student.sectionName}` : '—'}</p>
            </div>
            <Button variant="secondary" onClick={reset}>Change student</Button>
          </Card>
          <CollectForm key={student.id} student={student} onDone={setReceipt} />
        </div>
      )}
    </>
  );
}

export default function Page() {
  return <Suspense><CollectPage /></Suspense>;
}

