'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { GENDERS } from '@school/shared';
import { ApiError, api, errorMessage } from '@/lib/api';
import { titleCase, today } from '@/lib/format';
import { fmtRs, toPaisa, toRupees } from '@/lib/money';
import { Button, ErrorNote, Field, Input, Modal, Select, Textarea } from './ui';

/** Field-level message from a 422 response, if the API flagged this field. */
export const fieldError = (e: unknown, path: string) =>
  e instanceof ApiError ? e.errors.find((x) => x.path === path)?.message : undefined;
const topError = (e: unknown) => (e ? (e instanceof ApiError && e.errors.some((x) => x.path) ? 'Please fix the highlighted fields.' : errorMessage(e)) : null);

type StaffForm = Record<string, string>;
const blank: StaffForm = {
  fullName: '', gender: '', phone: '', email: '', cnic: '', designation: '', department: '', joiningDate: today(),
  bankName: '', bankAccount: '', address: '', notes: '', basic: '',
};

export function StaffDialog({ staff, onClose }: { staff?: any; onClose: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const editing = !!staff;
  const [v, setV] = useState<StaffForm>(
    editing
      ? Object.fromEntries(Object.keys(blank).map((k) => [k, staff[k] ?? ''])) as StaffForm
      : blank,
  );
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const m = useMutation({
    mutationFn: () => {
      const body: any = { ...v };
      delete body.basic;
      if (editing) {
        // Leave CNIC / account unchanged unless the user typed a new one.
        if (!v.cnic) delete body.cnic;
        if (!v.bankAccount) delete body.bankAccount;
        return api.put(`/staff/${staff.id}`, body);
      }
      return api.post('/staff', { ...body, basic: toPaisa(v.basic || '0') });
    },
    onSuccess: (r: any) => {
      qc.invalidateQueries({ queryKey: ['staff'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success(editing ? 'Saved' : `Staff added (${r.employeeCode})`);
      onClose();
      if (!editing) router.push(`/staff/${r.id}`);
    },
  });
  const e = m.error;
  return (
    <Modal open wide onClose={onClose} title={editing ? `Edit ${staff.fullName}` : 'Add staff member'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>{editing ? 'Save' : 'Add staff'}</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorNote message={topError(e)} /></div>
        <Field label="Full name" required error={fieldError(e, 'fullName')}><Input value={v.fullName} onChange={set('fullName')} /></Field>
        <Field label="Designation" required error={fieldError(e, 'designation')} hint="e.g. Teacher, Clerk, Driver"><Input value={v.designation} onChange={set('designation')} /></Field>
        <Field label="Department" error={fieldError(e, 'department')}><Input value={v.department} onChange={set('department')} placeholder="e.g. Science, Admin" /></Field>
        <Field label="Joining date" required error={fieldError(e, 'joiningDate')}><Input type="date" value={v.joiningDate} onChange={set('joiningDate')} /></Field>
        {!editing && (
          <Field label="Basic salary (Rs. per month)" required error={fieldError(e, 'basic')} hint="Allowances and deductions can be added after saving">
            <Input inputMode="decimal" value={v.basic} onChange={set('basic')} placeholder="35000" />
          </Field>
        )}
        <Field label="Gender"><Select value={v.gender} onChange={set('gender')}><option value="">—</option>{GENDERS.map((g) => <option key={g} value={g}>{titleCase(g)}</option>)}</Select></Field>
        <Field label="Phone" error={fieldError(e, 'phone')}><Input value={v.phone} onChange={set('phone')} placeholder="03001234567" /></Field>
        <Field label="Email" error={fieldError(e, 'email')}><Input value={v.email} onChange={set('email')} /></Field>
        <Field label="CNIC" error={fieldError(e, 'cnic')} hint={editing && staff.cnicLast4 ? `Saved: ••••${staff.cnicLast4}. Type to replace.` : 'Stored encrypted'}>
          <Input value={v.cnic} onChange={set('cnic')} placeholder="35202-1234567-1" />
        </Field>
        <Field label="Bank name"><Input value={v.bankName} onChange={set('bankName')} placeholder="e.g. HBL, Meezan" /></Field>
        <Field label="Account no. / IBAN" error={fieldError(e, 'bankAccount')} hint={editing && staff.bankLast4 ? `Saved: ••••${staff.bankLast4}. Type to replace.` : 'Stored encrypted'}>
          <Input value={v.bankAccount} onChange={set('bankAccount')} />
        </Field>
        <Field label="Address" className="sm:col-span-2"><Input value={v.address} onChange={set('address')} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea value={v.notes} onChange={set('notes')} rows={2} /></Field>
      </div>
    </Modal>
  );
}

export function StaffStatusDialog({ staff, onClose }: { staff: any; onClose: () => void }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState(staff.status === 'active' ? 'left' : 'active');
  const [leavingDate, setLeavingDate] = useState(today());
  const m = useMutation({
    mutationFn: () => api.put(`/staff/${staff.id}`, { status, leavingDate: status === 'left' ? leavingDate : null }),
    onSuccess: () => { toast.success('Status updated'); qc.invalidateQueries({ queryKey: ['staff'] }); onClose(); },
  });
  return (
    <Modal open onClose={onClose} title="Change status" description="Staff who have left are paid up to their leaving date and not included in later payrolls."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button></>}>
      <div className="space-y-4">
        <ErrorNote message={m.error ? errorMessage(m.error) : null} />
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Active</option><option value="on_leave">On leave</option><option value="left">Left the school</option>
          </Select>
        </Field>
        {status === 'left' && <Field label="Leaving date" required><Input type="date" value={leavingDate} onChange={(e) => setLeavingDate(e.target.value)} /></Field>}
      </div>
    </Modal>
  );
}

export function SalaryRevisionDialog({ staffId, current, onClose }: { staffId: string; current: number; onClose: () => void }) {
  const qc = useQueryClient();
  const [basic, setBasic] = useState(String(toRupees(current)));
  const [from, setFrom] = useState(today().slice(0, 8) + '01');
  const [reason, setReason] = useState('');
  const m = useMutation({
    mutationFn: () => api.post(`/staff/${staffId}/salary`, { basic: toPaisa(basic), effectiveFrom: from, reason }),
    onSuccess: () => { toast.success('Salary updated'); qc.invalidateQueries({ queryKey: ['staff'] }); onClose(); },
  });
  return (
    <Modal open onClose={onClose} title="Change basic salary" description={`Current: ${fmtRs(current)}. Old months keep their old salary.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!basic || reason.trim().length < 2} onClick={() => m.mutate()}>Save</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorNote message={topError(m.error)} /></div>
        <Field label="New basic salary (Rs.)" required error={fieldError(m.error, 'basic')}><Input inputMode="decimal" value={basic} onChange={(e) => setBasic(e.target.value)} /></Field>
        <Field label="From date" required error={fieldError(m.error, 'effectiveFrom')}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Reason" required className="sm:col-span-2"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Annual increment" /></Field>
      </div>
    </Modal>
  );
}

export function ComponentsDialog({ staffId, components, onClose }: { staffId: string; components: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [rows, setRows] = useState(components.map((c) => ({ kind: c.kind, name: c.name, amount: String(toRupees(c.amount)) })));
  const add = (kind: string) => setRows([...rows, { kind, name: '', amount: '' }]);
  const upd = (i: number, k: string, val: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: val } : r)));
  const m = useMutation({
    mutationFn: () => api.put(`/staff/${staffId}/components`, { components: rows.filter((r) => r.name.trim() || r.amount).map((r) => ({ kind: r.kind, name: r.name, amount: toPaisa(r.amount) })) }),
    onSuccess: () => { toast.success('Saved. Applies to payrolls prepared from now on.'); qc.invalidateQueries({ queryKey: ['staff'] }); onClose(); },
  });
  const section = (kind: 'allowance' | 'deduction', title: string, ph: string) => (
    <div>
      <div className="mb-2 flex items-center justify-between"><p className="text-sm font-medium">{title}</p><Button size="sm" variant="ghost" onClick={() => add(kind)}><Plus className="h-4 w-4" /> Add</Button></div>
      <div className="space-y-2">
        {rows.map((r, i) => r.kind !== kind ? null : (
          <div key={i} className="flex gap-2">
            <Input value={r.name} onChange={(e) => upd(i, 'name', e.target.value)} placeholder={ph} aria-label={`${title} name`} />
            <Input value={r.amount} onChange={(e) => upd(i, 'amount', e.target.value)} inputMode="decimal" placeholder="Rs." className="!w-32" aria-label={`${title} amount`} />
            <Button variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove"><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
        {!rows.some((r) => r.kind === kind) && <p className="text-xs text-fg-muted">None</p>}
      </div>
    </div>
  );
  return (
    <Modal open onClose={onClose} title="Monthly allowances & deductions" description="Fixed amounts added to or taken from the salary every month."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Save</Button></>}>
      <div className="space-y-5">
        <ErrorNote message={m.error ? errorMessage(m.error) : null} />
        {section('allowance', 'Allowances', 'e.g. House rent, Conveyance')}
        {section('deduction', 'Deductions', 'e.g. EOBI, Provident fund')}
      </div>
    </Modal>
  );
}

export function AdvanceDialog({ staffId, onClose }: { staffId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState({ amount: '', monthlyRecovery: '', issuedOn: today(), reason: '' });
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const m = useMutation({
    mutationFn: () => api.post(`/staff/${staffId}/advances`, { amount: toPaisa(v.amount), monthlyRecovery: toPaisa(v.monthlyRecovery), issuedOn: v.issuedOn, reason: v.reason }),
    onSuccess: () => { toast.success('Advance recorded. It will be recovered from salary each month.'); qc.invalidateQueries({ queryKey: ['staff'] }); onClose(); },
  });
  const months = toPaisa(v.amount) > 0 && toPaisa(v.monthlyRecovery) > 0 ? Math.ceil(toPaisa(v.amount) / toPaisa(v.monthlyRecovery)) : null;
  return (
    <Modal open onClose={onClose} title="Give salary advance / loan"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={m.isPending} disabled={!v.amount || !v.monthlyRecovery || v.reason.trim().length < 2} onClick={() => m.mutate()}>Save advance</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorNote message={topError(m.error)} /></div>
        <Field label="Amount (Rs.)" required error={fieldError(m.error, 'amount')}><Input inputMode="decimal" value={v.amount} onChange={set('amount')} /></Field>
        <Field label="Recover per month (Rs.)" required error={fieldError(m.error, 'monthlyRecovery')} hint={months ? `About ${months} month(s)` : undefined}>
          <Input inputMode="decimal" value={v.monthlyRecovery} onChange={set('monthlyRecovery')} />
        </Field>
        <Field label="Date given" required><Input type="date" value={v.issuedOn} onChange={set('issuedOn')} /></Field>
        <Field label="Reason" required><Input value={v.reason} onChange={set('reason')} placeholder="e.g. Medical, Wedding" /></Field>
      </div>
    </Modal>
  );
}
