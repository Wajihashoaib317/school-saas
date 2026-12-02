'use client';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Receipt, Search } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PAYMENT_METHODS } from '@school/shared';
import { fieldError } from '@/components/staff-dialogs';
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, StatCard, Table, Td, Textarea, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';
import { fmtDate, today } from '@/lib/format';
import { useCan } from '@/lib/hooks';
import { METHOD_LABELS, fmtRs, toPaisa } from '@/lib/money';

function AddExpense({ categories, onClose }: { categories: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState({ categoryId: categories[0]?.id ?? '', spentOn: today(), amount: '', paidTo: '', method: 'cash', reference: '', description: '' });
  const [newCat, setNewCat] = useState('');
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const addCat = useMutation({
    mutationFn: () => api.post('/expense-categories', { name: newCat }),
    onSuccess: (r: any) => { qc.invalidateQueries({ queryKey: ['expense-categories'] }); setV({ ...v, categoryId: r.id }); setNewCat(''); },
  });
  const m = useMutation({
    mutationFn: () => api.post('/expenses', { ...v, amount: toPaisa(v.amount) }),
    onSuccess: (r: any) => { toast.success(`Expense saved (${r.voucherNo})`); qc.invalidateQueries({ queryKey: ['expenses'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); onClose(); },
  });
  return (
    <Modal open onClose={onClose} title="Add expense" description="Money spent by the school. Salaries come from Payroll automatically, don't add them here."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Save expense</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorNote message={m.error && !(m.error as any).errors?.length ? errorMessage(m.error) : addCat.error ? errorMessage(addCat.error) : null} /></div>
        <Field label="Category" required className="sm:col-span-2">
          <div className="flex gap-2">
            <Select value={v.categoryId} onChange={set('categoryId')} aria-label="Category">{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
            <Input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="or new category" className="!w-44" aria-label="New category" />
            <Button variant="secondary" disabled={!newCat.trim()} loading={addCat.isPending} onClick={() => addCat.mutate()}>Add</Button>
          </div>
        </Field>
        <Field label="Amount (Rs.)" required error={fieldError(m.error, 'amount')}><Input inputMode="decimal" value={v.amount} onChange={set('amount')} /></Field>
        <Field label="Date" required error={fieldError(m.error, 'spentOn')}><Input type="date" value={v.spentOn} onChange={set('spentOn')} /></Field>
        <Field label="Paid to"><Input value={v.paidTo} onChange={set('paidTo')} placeholder="e.g. LESCO, Ali Stationers" /></Field>
        <Field label="Paid by"><Select value={v.method} onChange={set('method')}>{PAYMENT_METHODS.map((x) => <option key={x} value={x}>{METHOD_LABELS[x]}</option>)}</Select></Field>
        <Field label="Bill / cheque no."><Input value={v.reference} onChange={set('reference')} /></Field>
        <Field label="Details" required className="sm:col-span-2" error={fieldError(m.error, 'description')}><Textarea rows={2} value={v.description} onChange={set('description')} placeholder="e.g. Electricity bill for November" /></Field>
      </div>
    </Modal>
  );
}

function VoidDialog({ e, onClose }: { e: any; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => api.post(`/expenses/${e.id}/void`, { reason }), onSuccess: () => { toast.success('Expense cancelled'); qc.invalidateQueries({ queryKey: ['expenses'] }); onClose(); } });
  return (
    <Modal open onClose={onClose} title={`Cancel ${e.voucherNo}?`} description={`${fmtRs(e.amount)} · ${e.description}. It stays in the list marked cancelled.`}
      footer={<><Button variant="secondary" onClick={onClose}>Keep</Button><Button variant="danger" disabled={reason.trim().length < 3} loading={m.isPending} onClick={() => m.mutate()}>Cancel expense</Button></>}>
      <div className="space-y-3"><ErrorNote message={m.error ? errorMessage(m.error) : null} /><Field label="Reason" required><Textarea value={reason} onChange={(x) => setReason(x.target.value)} /></Field></div>
    </Modal>
  );
}

export default function ExpensesPage() {
  const can = useCan();
  const monthStart = today().slice(0, 8) + '01';
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(today());
  const [categoryId, setCategoryId] = useState('');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<any>(null);
  const { data: categories } = useQuery({ queryKey: ['expense-categories'], queryFn: () => api.get('/expense-categories') });
  const params = new URLSearchParams({ from, to });
  if (categoryId) params.set('categoryId', categoryId);
  if (q.trim()) params.set('q', q.trim());
  const { data, isLoading, isFetching, error } = useQuery({ queryKey: ['expenses', params.toString()], queryFn: () => api.get(`/expenses?${params}`), placeholderData: keepPreviousData, enabled: !!from && !!to && to >= from });
  const manage = can('expenses.manage');
  const exportCsv = () => downloadCsv(`expenses-${from}-to-${to}.csv`, ['Voucher', 'Date', 'Category', 'Details', 'Paid to', 'Method', 'Reference', 'Amount (Rs.)', 'Status'],
    data.items.map((e: any) => [e.voucherNo, e.spentOn, e.category, e.description, e.paidTo, METHOD_LABELS[e.method], e.reference, e.amount / 100, e.status]));
  return (
    <>
      <PageHeader title="Expenses" description="Bills and other money spent by the school"
        actions={manage && categories && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add expense</Button>} />
      {data && (
        <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Total spent" value={fmtRs(data.total)} hint={`${fmtDate(from)} – ${fmtDate(to)}`} icon={<Receipt className="h-4 w-4" />} />
          {data.byCategory.slice(0, 3).map((c: any) => <StatCard key={c.category} label={c.category} value={fmtRs(c.amount)} />)}
        </div>
      )}
      <Card>
        <div className="flex flex-wrap items-end gap-2 border-b p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Details, paid to or voucher no." className="pl-9" aria-label="Search expenses" />
          </div>
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="!w-auto" aria-label="From" />
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="!w-auto" aria-label="To" />
          <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="!w-auto" aria-label="Category filter">
            <option value="">All categories</option>{categories?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          {data?.items.length > 0 && <Button variant="secondary" onClick={exportCsv}><Download className="h-4 w-4" /> Excel</Button>}
          {isFetching && <Spinner className="h-4 w-4" />}
        </div>
        <ErrorNote message={error ? errorMessage(error) : null} />
        {isLoading ? <div className="flex h-40 items-center justify-center"><Spinner /></div> : !data?.items.length ? (
          <EmptyState icon={<Receipt className="h-5 w-5" />} title="No expenses in this period" action={manage && categories && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add expense</Button>} />
        ) : (
          <Table>
            <thead><tr><Th>Voucher</Th><Th>Date</Th><Th>Category</Th><Th>Details</Th><Th>Method</Th><Th className="text-right">Amount</Th><Th /></tr></thead>
            <tbody>
              {data.items.map((e: any) => (
                <tr key={e.id} className={e.status === 'void' ? 'text-fg-muted line-through decoration-danger/50' : ''}>
                  <Td className="font-mono text-xs">{e.voucherNo}</Td>
                  <Td>{fmtDate(e.spentOn)}</Td>
                  <Td>{e.category}</Td>
                  <Td>{e.description}{e.paidTo && <span className="block text-xs text-fg-muted">To: {e.paidTo}</span>}{e.voidReason && <span className="block text-xs no-underline">Cancelled: {e.voidReason}</span>}</Td>
                  <Td>{METHOD_LABELS[e.method]}{e.reference && <span className="block text-xs text-fg-muted">{e.reference}</span>}</Td>
                  <Td className="whitespace-nowrap text-right font-medium tabular-nums">{fmtRs(e.amount)}</Td>
                  <Td className="text-right">{manage && e.status === 'posted' ? <Button size="sm" variant="ghost" className="text-danger" onClick={() => setVoiding(e)}>Cancel</Button> : e.status === 'void' && <Badge tone="cancelled">cancelled</Badge>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {adding && categories && <AddExpense categories={categories.filter((c: any) => c.isActive)} onClose={() => setAdding(false)} />}
      {voiding && <VoidDialog e={voiding} onClose={() => setVoiding(null)} />}
    </>
  );
}
