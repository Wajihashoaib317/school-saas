'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Landmark, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { BANKS, STATEMENT_ROLES } from '@school/shared';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Field, Input, PageHeader, Select, Spinner, Table, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDate, fmtDateTime } from '@/lib/format';
import { useCan } from '@/lib/hooks';
import { BANK_GROUPS, fmtRs } from '@/lib/money';

const ROLE_LABELS: Record<string, string> = {
  date: 'Date *', description: 'Description / narration', reference: 'Reference / transaction ID',
  credit: 'Credit / deposit amount', debit: 'Debit / withdrawal amount', amount: 'Amount (if one column)', type: 'Cr / Dr type column',
};

export default function BankImportsPage() {
  const can = useCan();
  const router = useRouter();
  const { data: settings } = useQuery({ queryKey: ['fee-settings'], queryFn: () => api.get('/fees/settings') });
  const { data, isLoading } = useQuery({ queryKey: ['bank-imports'], queryFn: () => api.get('/bank-imports') });
  const [bank, setBank] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [mapping, setMapping] = useState<Record<string, string> | null>(null);
  const [needs, setNeeds] = useState<any>(null);
  useEffect(() => { if (settings?.bankKey && !bank) setBank(settings.bankKey); }, [settings, bank]);

  const up = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('bank', bank);
      fd.append('file', file!);
      if (mapping) fd.append('mapping', JSON.stringify(Object.fromEntries(Object.entries(mapping).filter(([, v]) => v))));
      return api.upload('/bank-imports', fd);
    },
    onSuccess: (r: any) => {
      if (r.needsMapping) {
        setNeeds(r);
        setMapping(r.mapping ?? {});
        return;
      }
      toast.success(`${r.deposits} deposits read · ${r.matched} matched to students`);
      router.push(`/fees/bank/${r.id}`);
    },
  });

  return (
    <>
      <PageHeader title="Bank statement" description="Upload your bank or wallet statement. Fee deposits are recognised by the Student ID or voucher number the parent wrote, then added as payments with receipts." />
      {can('payments.collect') && (
        <Card className="mb-6">
          <CardHeader title="Upload a statement" description="Download it from your internet banking as Excel (.xlsx) or CSV. Only deposits (credits) are used; withdrawals are skipped." />
          <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-3">
            <div className="md:col-span-3"><ErrorNote message={up.error ? errorMessage(up.error) : null} /></div>
            <Field label="Bank / wallet" required>
              <Select value={bank} onChange={(e) => { setBank(e.target.value); setNeeds(null); setMapping(null); }} aria-label="Bank">
                <option value="">Choose…</option>
                {BANK_GROUPS.map(([label, kind]) => (
                  <optgroup key={kind} label={label}>{BANKS.filter((b) => b.kind === kind).map((b) => <option key={b.key} value={b.key}>{b.name}</option>)}</optgroup>
                ))}
              </Select>
            </Field>
            <Field label="Statement file" required className="md:col-span-2">
              <Input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="py-2" aria-label="Statement file"
                onChange={(e) => { setFile(e.target.files?.[0] ?? null); setNeeds(null); setMapping(null); }} />
            </Field>
            {needs && mapping && (
              <div className="space-y-4 rounded-xl border border-warn/40 bg-warn/5 p-4 md:col-span-3">
                <p className="text-sm font-medium">{needs.message ?? 'Please tell us which column is which (only needed once for this bank).'}</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {STATEMENT_ROLES.map((role) => (
                    <Field key={role} label={ROLE_LABELS[role]}>
                      <Select value={mapping[role] ?? ''} onChange={(e) => setMapping({ ...mapping, [role]: e.target.value })} aria-label={`Column for ${role}`}>
                        <option value="">—</option>
                        {needs.headers.map((h: string) => <option key={h} value={h}>{h}</option>)}
                      </Select>
                    </Field>
                  ))}
                </div>
                <div className="overflow-x-auto rounded-lg border bg-surface">
                  <Table>
                    <thead><tr>{needs.headers.map((h: string) => <Th key={h}>{h}</Th>)}</tr></thead>
                    <tbody>{needs.sample.map((r: any, i: number) => <tr key={i}>{needs.headers.map((h: string) => <Td key={h} className="whitespace-nowrap text-xs">{r[h]}</Td>)}</tr>)}</tbody>
                  </Table>
                </div>
              </div>
            )}
            <div className="md:col-span-3">
              <Button disabled={!bank || !file} loading={up.isPending} onClick={() => up.mutate()}><Upload className="h-4 w-4" /> {needs ? 'Read statement with these columns' : 'Read statement'}</Button>
            </div>
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Uploaded statements" />
        {isLoading ? <div className="flex h-32 items-center justify-center"><Spinner /></div> : !data?.items.length ? (
          <EmptyState icon={<Landmark className="h-5 w-5" />} title="No statements uploaded yet" />
        ) : (
          <Table>
            <thead><tr><Th>Bank</Th><Th>Period</Th><Th className="text-right">Deposits</Th><Th className="text-right">Posted</Th><Th>Status</Th><Th>Uploaded</Th></tr></thead>
            <tbody>
              {data.items.map((b: any) => (
                <tr key={b.id} className="hover:bg-muted/50">
                  <Td><Link href={`/fees/bank/${b.id}`} className="font-medium hover:underline">{b.bankName}</Link><span className="block text-xs text-fg-muted">{b.fileName}</span></Td>
                  <Td>{fmtDate(b.fromDate)} – {fmtDate(b.toDate)}</Td>
                  <Td className="text-right tabular-nums">{b.deposits}<span className="block text-xs text-fg-muted">{fmtRs(b.total)}</span></Td>
                  <Td className="text-right tabular-nums">{b.posted}<span className="block text-xs text-fg-muted">{fmtRs(b.postedAmount)}</span></Td>
                  <Td>
                    {b.ready > 0 && <Badge tone="promoted" className="mr-1 normal-case">{b.ready} ready</Badge>}
                    {b.attention > 0 && <Badge tone="inactive" className="normal-case">{b.attention} need attention</Badge>}
                    {!b.ready && !b.attention && <Badge tone="active" className="normal-case">Done</Badge>}
                  </Td>
                  <Td className="text-xs">{fmtDateTime(b.createdAt)}<span className="block text-fg-muted">{b.createdBy}</span></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
