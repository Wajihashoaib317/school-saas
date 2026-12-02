'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CreditCard, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Spinner, Table, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { useCan } from '@/lib/hooks';
import { currentPeriod, fmtRs, periodLabel } from '@/lib/money';
import { RUN_LABEL, RUN_TONE } from '@/lib/payroll';


function PrepareDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [period, setPeriod] = useState(currentPeriod());
  const m = useMutation({
    mutationFn: () => api.post('/payroll-runs', { period }),
    onSuccess: (r: any) => { toast.success('Payroll prepared'); qc.invalidateQueries({ queryKey: ['payroll'] }); router.push(`/payroll/${r.id}`); },
  });
  return (
    <Modal open onClose={onClose} title="Prepare monthly payroll"
      description="Salaries are calculated for every staff member working in that month: basic + allowances − deductions − advance recovery. Staff who joined or left mid-month are paid for their days."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!period} onClick={() => m.mutate()}>Prepare</Button></>}>
      <div className="space-y-4">
        <ErrorNote message={m.error ? errorMessage(m.error) : null} />
        <Field label="Month" required><Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}

export default function PayrollPage() {
  const can = useCan();
  const [preparing, setPreparing] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ['payroll', 'list'], queryFn: () => api.get('/payroll-runs') });
  return (
    <>
      <PageHeader title="Payroll" description="Monthly salaries. Each payroll is prepared, approved by a second person, then marked paid."
        actions={can('payroll.prepare') && <Button onClick={() => setPreparing(true)}><Plus className="h-4 w-4" /> Prepare payroll</Button>} />
      <Card>
        {isLoading ? <div className="flex h-40 items-center justify-center"><Spinner /></div> : !data?.items.length ? (
          <EmptyState icon={<CreditCard className="h-5 w-5" />} title="No payroll yet" description="Add staff with their salaries first, then prepare this month's payroll."
            action={can('payroll.prepare') && <Button onClick={() => setPreparing(true)}><Plus className="h-4 w-4" /> Prepare payroll</Button>} />
        ) : (
          <Table>
            <thead><tr><Th>Month</Th><Th className="text-right">Staff</Th><Th className="text-right">Gross</Th><Th className="text-right">Deductions</Th><Th className="text-right">Net pay</Th><Th>Status</Th><Th>Prepared / approved by</Th></tr></thead>
            <tbody>
              {data.items.map((r: any) => (
                <tr key={r.id} className={r.status === 'cancelled' ? 'text-fg-muted' : 'hover:bg-muted/50'}>
                  <Td><Link href={`/payroll/${r.id}`} className="font-medium hover:underline">{periodLabel(r.period)}</Link></Td>
                  <Td className="text-right tabular-nums">{r.staff}</Td>
                  <Td className="text-right tabular-nums">{fmtRs(r.totalGross)}</Td>
                  <Td className="text-right tabular-nums">{fmtRs(r.totalDeductions)}</Td>
                  <Td className="text-right font-semibold tabular-nums">{fmtRs(r.totalNet)}</Td>
                  <Td><Badge tone={RUN_TONE[r.status]} className="normal-case">{RUN_LABEL[r.status]}</Badge>{r.paidOn && <span className="block text-xs text-fg-muted">{fmtDate(r.paidOn)}</span>}</Td>
                  <Td className="text-xs">{r.preparedBy ?? '—'}{r.approvedBy && <span className="block text-fg-muted">✓ {r.approvedBy}</span>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {preparing && <PrepareDialog onClose={() => setPreparing(false)} />}
    </>
  );
}
