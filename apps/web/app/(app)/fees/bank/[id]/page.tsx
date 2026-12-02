'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ChevronLeft, Printer, Search, UserRoundSearch } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Avatar, Badge, Button, Card, EmptyState, ErrorNote, Input, Modal, PageLoader, Spinner, StatCard, Table, Tabs, Td, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { useCan } from '@/lib/hooks';
import { fmtRs } from '@/lib/money';

const STATUS: Record<string, { label: string; tone: string }> = {
  matched: { label: 'Ready', tone: 'promoted' },
  review: { label: 'Check', tone: 'inactive' },
  unmatched: { label: 'Not recognised', tone: 'withdrawn' },
  posted: { label: 'Posted', tone: 'active' },
  ignored: { label: 'Ignored', tone: 'cancelled' },
  duplicate: { label: 'Already posted', tone: 'cancelled' },
};
const REASON: Record<string, string> = { student_id: 'by Student ID', voucher: 'by voucher no.', admission_no: 'by admission no.', manual: 'chosen by hand' };

function PickStudent({ row, importId, onClose }: { row: any; importId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [d, setD] = useState('');
  useEffect(() => { const t = setTimeout(() => setD(q.trim()), 180); return () => clearTimeout(t); }, [q]);
  const { data, isFetching } = useQuery({ queryKey: ['bank-pick', d], queryFn: () => api.get(`/students?q=${encodeURIComponent(d)}&pageSize=8`), enabled: d.length >= 2 });
  const m = useMutation({
    mutationFn: (studentId: string | null) => api.put(`/bank-imports/${importId}/rows/${row.id}`, { studentId }),
    onSuccess: (r: any) => {
      toast.success(r.status === 'matched' ? 'Student set — ready to post' : r.message ?? 'Saved');
      qc.invalidateQueries({ queryKey: ['bank-import', importId] });
      onClose();
    },
  });
  const results: any[] = d.length >= 2 ? data?.data ?? [] : [];
  return (
    <Modal open onClose={onClose} title="Whose fee is this?" description={`${fmtRs(row.amount)} on ${fmtDate(row.date)} · ${row.description || row.reference || ''}`}
      footer={row.studentId ? <Button variant="secondary" onClick={() => m.mutate(null)}>Remove student</Button> : undefined}>
      <div className="space-y-3">
        <ErrorNote message={m.error ? errorMessage(m.error) : null} />
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
          <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Student name, Student ID, admission no or parent phone" className="pl-9" aria-label="Find student" />
          {isFetching && <Spinner className="absolute right-3 top-2.5 h-5 w-5" />}
        </div>
        {results.length > 0 && (
          <ul className="divide-y overflow-hidden rounded-xl border">
            {results.map((s) => (
              <li key={s.id}>
                <button disabled={m.isPending} onClick={() => m.mutate(s.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/60">
                  <Avatar name={s.fullName} src={s.hasPhoto ? `/api/v1/students/${s.id}/photo` : null} size={32} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{s.fullName}</span>
                    <span className="block text-xs text-fg-muted">{s.studentCode} · {s.className ? `${s.className}-${s.sectionName}` : '—'} · {s.guardianName}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

export default function BankImportReview() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const can = useCan();
  const { data, isLoading, error } = useQuery({ queryKey: ['bank-import', id], queryFn: () => api.get(`/bank-imports/${id}`) });
  const [tab, setTab] = useState<'all' | 'ready' | 'attention' | 'posted' | 'other'>('all');
  const [picking, setPicking] = useState<any>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['bank-import', id] });
    qc.invalidateQueries({ queryKey: ['bank-imports'] });
    qc.invalidateQueries({ queryKey: ['payments'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const post = useMutation({
    mutationFn: (rowIds?: string[]) => api.post(`/bank-imports/${id}/post`, rowIds ? { rowIds } : {}),
    onSuccess: (r: any) => {
      if (r.posted) toast.success(`${r.posted} payment(s) added · ${fmtRs(r.amount)}`);
      if (r.failed) toast.error(`${r.failed} could not be posted — see “Need attention”`);
      refresh();
    },
  });
  const ignore = useMutation({
    mutationFn: ({ rowId, on }: { rowId: string; on: boolean }) => api.post(`/bank-imports/${id}/rows/${rowId}/ignore`, { ignore: on }),
    onSuccess: refresh,
  });
  if (isLoading) return <PageLoader />;
  if (error || !data) return <EmptyState title="Could not load this statement" description={errorMessage(error)} />;
  const { import: imp, rows, counts } = data;
  const editable = can('payments.collect');
  const filter: Record<string, (r: any) => boolean> = {
    all: () => true,
    ready: (r) => r.status === 'matched',
    attention: (r) => r.status === 'review' || r.status === 'unmatched',
    posted: (r) => r.status === 'posted',
    other: (r) => r.status === 'ignored' || r.status === 'duplicate',
  };
  const shown = rows.filter(filter[tab]);

  return (
    <>
      <Link href="/fees/bank" className="mb-3 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg"><ChevronLeft className="h-4 w-4" /> Bank statements</Link>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold">{imp.bankName}</h1>
          <p className="text-sm text-fg-muted">{imp.fileName} · {fmtDate(imp.fromDate)} – {fmtDate(imp.toDate)} · uploaded by {imp.createdBy ?? '—'}</p>
        </div>
        {editable && counts.matched > 0 && (
          <Button loading={post.isPending} onClick={() => post.mutate(undefined)}>
            <CheckCircle2 className="h-4 w-4" /> Add {counts.matched} payment{counts.matched > 1 ? 's' : ''} ({fmtRs(data.readyAmount)})
          </Button>
        )}
      </div>
      <ErrorNote message={post.error ? errorMessage(post.error) : ignore.error ? errorMessage(ignore.error) : null} />
      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Ready to add" value={counts.matched} hint={fmtRs(data.readyAmount)} />
        <StatCard label="Need attention" value={counts.review + counts.unmatched} hint="Not recognised or more than due" />
        <StatCard label="Added as payments" value={counts.posted} hint={fmtRs(data.postedAmount)} />
        <StatCard label="Ignored / already added" value={counts.ignored + counts.duplicate} />
      </div>
      <Card>
        <div className="px-4">
          <Tabs value={tab} onChange={setTab} tabs={[
            { value: 'all', label: 'All', count: rows.length },
            { value: 'ready', label: 'Ready', count: counts.matched },
            { value: 'attention', label: 'Need attention', count: counts.review + counts.unmatched },
            { value: 'posted', label: 'Posted', count: counts.posted },
            { value: 'other', label: 'Ignored / duplicate', count: counts.ignored + counts.duplicate },
          ]} />
        </div>
        {shown.length === 0 ? <EmptyState title="Nothing here" /> : (
          <Table>
            <thead><tr><Th>Date</Th><Th>Bank description</Th><Th className="text-right">Amount</Th><Th>Student</Th><Th>Status</Th><Th /></tr></thead>
            <tbody>
              {shown.map((r: any) => (
                <tr key={r.id} className={r.status === 'ignored' || r.status === 'duplicate' ? 'text-fg-muted' : ''}>
                  <Td className="whitespace-nowrap">{fmtDate(r.date)}</Td>
                  <Td className="max-w-[320px]"><span className="block break-words text-sm">{r.description || '—'}</span>{r.reference && <span className="block font-mono text-xs text-fg-muted">{r.reference}</span>}</Td>
                  <Td className="whitespace-nowrap text-right font-medium tabular-nums">{fmtRs(r.amount)}</Td>
                  <Td>
                    {r.studentId ? (
                      <>
                        <Link href={`/students/${r.studentId}`} className="font-medium hover:underline">{r.studentName}</Link>
                        <span className="block text-xs text-fg-muted">{r.studentCode}{r.className ? ` · ${r.className}-${r.sectionName}` : ''} · {REASON[r.matchReason] ?? ''}</span>
                        {r.status !== 'posted' && <span className="block text-xs text-fg-muted">Due now: {fmtRs(r.outstanding)}</span>}
                      </>
                    ) : <span className="text-fg-muted">—</span>}
                  </Td>
                  <Td><Badge tone={STATUS[r.status].tone} className="normal-case">{STATUS[r.status].label}</Badge>{r.message && <span className="mt-0.5 block max-w-[220px] text-xs text-fg-muted">{r.message}</span>}</Td>
                  <Td className="whitespace-nowrap text-right">
                    {r.status === 'posted' && r.paymentId && (
                      <Button size="sm" variant="ghost" onClick={() => window.open(`/print/receipt/${r.paymentId}`, '_blank')} aria-label={`Print receipt ${r.receiptNo}`}><Printer className="h-4 w-4" /> {r.receiptNo}</Button>
                    )}
                    {editable && ['matched', 'review', 'unmatched'].includes(r.status) && (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => setPicking(r)} aria-label={`Choose student for ${r.reference ?? r.description}`}>
                          <UserRoundSearch className="h-4 w-4" /> {r.studentId ? 'Change' : 'Choose student'}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => ignore.mutate({ rowId: r.id, on: true })}>Ignore</Button>
                      </>
                    )}
                    {editable && r.status === 'ignored' && <Button size="sm" variant="ghost" onClick={() => ignore.mutate({ rowId: r.id, on: false })}>Undo</Button>}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {picking && <PickStudent row={picking} importId={id} onClose={() => setPicking(null)} />}
    </>
  );
}
