'use client';
import { BANKS } from '@school/shared';
import { BANK_GROUPS } from '@/lib/money';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Save } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { FEE_FREQUENCIES } from '@school/shared';
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Modal, PageHeader, PageLoader, Select, Table, Tabs, Td, Textarea, Th } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useCan, useClasses, useYears } from '@/lib/hooks';
import { fmtRs, toPaisa, toRupees } from '@/lib/money';

const FREQ: Record<string, string> = { monthly: 'Every month', one_time: 'Once (new admissions)', annual: 'Once a year (first month)' };

function HeadsTab() {
  const qc = useQueryClient();
  const can = useCan();
  const { data: heads } = useQuery({ queryKey: ['fee-heads'], queryFn: () => api.get('/fee-heads') });
  const [edit, setEdit] = useState<any>(null);
  const save = useMutation({
    mutationFn: (v: any) => (v.id ? api.put(`/fee-heads/${v.id}`, v) : api.post('/fee-heads', v)),
    onSuccess: () => { toast.success('Fee head saved'); qc.invalidateQueries({ queryKey: ['fee-heads'] }); setEdit(null); },
  });
  return (
    <>
      {can('fees.manage') && <div className="mb-4 flex justify-end"><Button size="sm" onClick={() => setEdit({ name: '', frequency: 'monthly', isActive: true, sortOrder: (heads?.length ?? 0) + 1 })}><Plus className="h-4 w-4" /> Add fee head</Button></div>}
      {!heads?.length ? (
        <EmptyState title="No fee heads yet" description="Start with Tuition fee (every month), Admission fee (once) and Annual charges (once a year)." />
      ) : (
        <Table>
          <thead><tr><Th>Fee head</Th><Th>Charged</Th><Th>Status</Th><Th /></tr></thead>
          <tbody>
            {heads.map((h: any) => (
              <tr key={h.id}>
                <Td className="font-medium">{h.name}</Td><Td>{FREQ[h.frequency]}</Td>
                <Td><Badge tone={h.isActive ? 'active' : 'cancelled'}>{h.isActive ? 'active' : 'off'}</Badge></Td>
                <Td className="text-right">{can('fees.manage') && <Button size="sm" variant="ghost" onClick={() => setEdit(h)}>Edit</Button>}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? `Edit ${edit.name}` : 'Add fee head'}
          footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button loading={save.isPending} disabled={!edit.name.trim()} onClick={() => save.mutate(edit)}>Save</Button></>}>
          <div className="space-y-4">
            <ErrorNote message={save.error ? errorMessage(save.error) : null} />
            <Field label="Name" required><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Tuition fee" /></Field>
            <Field label="Charged">
              <Select value={edit.frequency} onChange={(e) => setEdit({ ...edit, frequency: e.target.value })}>
                {FEE_FREQUENCIES.map((f) => <option key={f} value={f}>{FREQ[f]}</option>)}
              </Select>
            </Field>
            <Field label="Order on voucher"><Input type="number" value={edit.sortOrder} onChange={(e) => setEdit({ ...edit, sortOrder: Number(e.target.value) })} /></Field>
            <label className="inline-flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={edit.isActive} onChange={(e) => setEdit({ ...edit, isActive: e.target.checked })} /> Active (included in new vouchers)</label>
          </div>
        </Modal>
      )}
    </>
  );
}

function StructureTab() {
  const qc = useQueryClient();
  const can = useCan();
  const { data: years } = useYears();
  const { data: classes } = useClasses();
  const { data: heads } = useQuery({ queryKey: ['fee-heads'], queryFn: () => api.get('/fee-heads') });
  const [yearId, setYearId] = useState('');
  useEffect(() => { if (!yearId && years?.length) setYearId(years.find((y) => y.isCurrent)?.id ?? years[0].id); }, [years, yearId]);
  const { data: structure } = useQuery({ queryKey: ['fee-structure', yearId], queryFn: () => api.get(`/fee-structures?academicYearId=${yearId}`), enabled: !!yearId });
  const [grid, setGrid] = useState<Record<string, string>>({});
  const [loadedFor, setLoadedFor] = useState('');
  // Fill the grid once per academic year, so a later refetch never wipes what the user is typing.
  useEffect(() => {
    if (!structure || loadedFor === yearId || structure.academicYear?.id !== yearId) return;
    const g: Record<string, string> = {};
    for (const it of structure.items) g[`${it.classId}:${it.feeHeadId}`] = String(toRupees(it.amount));
    setGrid(g);
    setLoadedFor(yearId);
  }, [structure, yearId, loadedFor]);
  const ready = loadedFor === yearId;
  const save = useMutation({
    mutationFn: () => {
      const items = (classes ?? []).flatMap((c) => (heads ?? []).map((h: any) => ({ classId: c.id, feeHeadId: h.id, amount: grid[`${c.id}:${h.id}`] ? toPaisa(grid[`${c.id}:${h.id}`]) : 0 })));
      if (items.some((i) => !Number.isFinite(i.amount) || i.amount < 0)) throw new Error('Amounts must be numbers');
      return api.put('/fee-structures', { academicYearId: yearId, items });
    },
    onSuccess: () => { toast.success('Fee structure saved'); qc.invalidateQueries({ queryKey: ['fee-structure', yearId] }); setLoadedFor(''); },
  });
  const activeHeads = (heads ?? []).filter((h: any) => h.isActive);
  if (!years?.length || !classes?.length) return <EmptyState title="Add an academic year and classes first" action={<Link href="/settings/school"><Button size="sm" variant="secondary">School settings</Button></Link>} />;
  if (!activeHeads.length) return <EmptyState title="Add fee heads first" description="Open the Fee heads tab and add Tuition fee etc." />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field label="Academic year">
          <Select value={yearId} onChange={(e) => setYearId(e.target.value)} className="!w-auto">
            {years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.isCurrent ? ' (current)' : ''}</option>)}
          </Select>
        </Field>
        {can('fees.manage') && <Button loading={save.isPending} disabled={!ready} onClick={() => save.mutate()}><Save className="h-4 w-4" /> Save fee structure</Button>}
      </div>
      <ErrorNote message={save.error ? errorMessage(save.error) || (save.error as Error).message : null} />
      <p className="text-sm text-fg-muted">Amounts in rupees. Leave empty if a class does not pay that fee.</p>
      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead><tr><Th>Class</Th>{activeHeads.map((h: any) => <Th key={h.id} className="text-right">{h.name}<span className="block normal-case text-[10px]">{FREQ[h.frequency]}</span></Th>)}</tr></thead>
          <tbody>
            {classes.map((c) => (
              <tr key={c.id}>
                <Td className="font-medium">{c.name}</Td>
                {activeHeads.map((h: any) => (
                  <Td key={h.id} className="text-right">
                    <Input inputMode="decimal" className="ml-auto h-9 w-28 text-right" disabled={!can('fees.manage') || !ready} aria-label={`${c.name} ${h.name}`}
                      value={grid[`${c.id}:${h.id}`] ?? ''} onChange={(e) => setGrid({ ...grid, [`${c.id}:${h.id}`]: e.target.value })} placeholder="—" />
                  </Td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SettingsTab() {
  const qc = useQueryClient();
  const can = useCan();
  const { data } = useQuery({ queryKey: ['fee-settings'], queryFn: () => api.get('/fees/settings') });
  const [v, setV] = useState<any>(null);
  useEffect(() => { if (data && !v) setV({ ...data, lateFee: String(toRupees(data.lateFee)), voucherNote: data.voucherNote ?? '', bankKey: data.bankKey ?? '', bankAccountTitle: data.bankAccountTitle ?? '', bankAccountNo: data.bankAccountNo ?? '' }); }, [data, v]);
  const save = useMutation({
    mutationFn: () => api.put('/fees/settings', { dueDay: Number(v.dueDay), lateFee: toPaisa(v.lateFee || 0), receiptFormat: v.receiptFormat, voucherNote: v.voucherNote,
      bankKey: v.bankKey || null, bankAccountTitle: v.bankAccountTitle, bankAccountNo: v.bankAccountNo }),
    onSuccess: () => { toast.success('Fee settings saved'); qc.invalidateQueries({ queryKey: ['fee-settings'] }); },
  });
  if (!v) return <PageLoader />;
  const dis = !can('fees.manage');
  return (
    <div className="max-w-xl space-y-4">
      <ErrorNote message={save.error ? errorMessage(save.error) : null} />
      <div className="grid grid-cols-2 gap-4">
        <Field label="Due day of month" hint="Vouchers are due on this date"><Input type="number" min={1} max={28} value={v.dueDay} disabled={dis} onChange={(e) => setV({ ...v, dueDay: e.target.value })} /></Field>
        <Field label="Late fee (Rs.)" hint="Added once to an overdue voucher"><Input inputMode="decimal" value={v.lateFee} disabled={dis} onChange={(e) => setV({ ...v, lateFee: e.target.value })} /></Field>
      </div>
      <Field label="Receipt paper">
        <Select value={v.receiptFormat} disabled={dis} onChange={(e) => setV({ ...v, receiptFormat: e.target.value })}>
          <option value="a5">A5 (half page)</option><option value="thermal">Thermal printer (80 mm)</option><option value="a4">A4</option>
        </Select>
      </Field>
      <Field label="Note printed on vouchers" hint="e.g. bank account number, counter timings"><Textarea value={v.voucherNote} disabled={dis} onChange={(e) => setV({ ...v, voucherNote: e.target.value })} /></Field>
      <div className="rounded-xl border p-4">
        <p className="text-sm font-medium">School bank / wallet account</p>
        <p className="mb-3 text-xs text-fg-muted">Printed on vouchers. Parents are asked to write the Student ID in the reference, so deposits can be added automatically from your bank statement.</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Bank / wallet" className="sm:col-span-2">
            <Select value={v.bankKey} disabled={dis} onChange={(e) => setV({ ...v, bankKey: e.target.value })}>
              <option value="">— Not set —</option>
              {BANK_GROUPS.map(([label, kind]) => (
                <optgroup key={kind} label={label}>{BANKS.filter((b) => b.kind === kind).map((b) => <option key={b.key} value={b.key}>{b.name}</option>)}</optgroup>
              ))}
            </Select>
          </Field>
          <Field label="Account title"><Input value={v.bankAccountTitle} disabled={dis} onChange={(e) => setV({ ...v, bankAccountTitle: e.target.value })} placeholder="e.g. Al-Noor Public School" /></Field>
          <Field label="Account no. / IBAN / wallet no."><Input value={v.bankAccountNo} disabled={dis} onChange={(e) => setV({ ...v, bankAccountNo: e.target.value })} /></Field>
        </div>
      </div>
      {!dis && <Button loading={save.isPending} onClick={() => save.mutate()}>Save settings</Button>}
    </div>
  );
}

function OpeningTab() {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [res, setRes] = useState<any>(null);
  const run = useMutation({
    mutationFn: (dryRun: boolean) => { const fd = new FormData(); fd.append('file', file!); return api.upload(`/invoices/opening-balances?dryRun=${dryRun}`, fd); },
    onSuccess: (r) => { setRes(r); if (r.imported) { toast.success(`${r.imported} previous balances imported`); qc.invalidateQueries({ queryKey: ['invoices'] }); } },
  });
  const template = 'data:text/csv;charset=utf-8,' + encodeURIComponent('admission_no,amount,note\nADM-001,8000,Balance from last year\n');
  return (
    <div className="max-w-2xl space-y-4">
      <p className="text-sm text-fg-muted">Bring in each student’s unpaid fee from before Takhti. It becomes a “Previous balance” voucher, shown on the next voucher and paid first.</p>
      <a href={template} download="previous-balances.csv" className="inline-flex items-center gap-2 text-sm font-medium text-brand hover:underline"><Download className="h-4 w-4" /> Download template</a>
      <ErrorNote message={run.error ? errorMessage(run.error) : null} />
      <Input type="file" accept=".csv,text/csv" className="py-2" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setRes(null); }} />
      <div className="flex gap-2">
        <Button variant="secondary" disabled={!file} loading={run.isPending && run.variables} onClick={() => run.mutate(true)}>Check file</Button>
        <Button disabled={!res?.dryRun || res.errors.length > 0 || !res.valid} loading={run.isPending && run.variables === false} onClick={() => run.mutate(false)}>Import {res?.valid ? `${res.valid} balances (${fmtRs(res.total)})` : ''}</Button>
      </div>
      {res && (
        <div className="space-y-2 text-sm">
          {res.imported ? <p className="font-medium text-ok">Imported {res.imported} balances, total {fmtRs(res.total)}.</p> : <p>{res.rows} rows · {res.valid} valid · {res.errors.length} with problems</p>}
          {res.errors.length > 0 && <ul className="max-h-60 overflow-y-auto rounded-lg border p-3 text-danger">{res.errors.map((e: any, i: number) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

export default function FeeSetupPage() {
  const can = useCan();
  const [tab, setTab] = useState<'heads' | 'structure' | 'settings' | 'opening'>('heads');
  return (
    <>
      <PageHeader title="Fee setup" description="What each class pays, discounts rules and receipt settings" />
      <Card>
        <div className="px-3">
          <Tabs value={tab} onChange={setTab} tabs={[
            { value: 'heads', label: 'Fee heads' },
            { value: 'structure', label: 'Class fee structure' },
            { value: 'settings', label: 'Settings' },
            ...(can('fees.generate') ? [{ value: 'opening' as const, label: 'Previous balances' }] : []),
          ]} />
        </div>
        <div className="p-5">
          {tab === 'heads' && <HeadsTab />}
          {tab === 'structure' && <StructureTab />}
          {tab === 'settings' && <SettingsTab />}
          {tab === 'opening' && <OpeningTab />}
        </div>
      </Card>
    </>
  );
}
