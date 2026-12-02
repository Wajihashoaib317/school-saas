'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Briefcase, Plus, Search, Upload } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { StaffDialog } from '@/components/staff-dialogs';
import { Badge, Button, Card, EmptyState, Input, PageHeader, Select, Spinner, StatCard, Table, Td, Th } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate, titleCase } from '@/lib/format';
import { useCan } from '@/lib/hooks';
import { fmtRs } from '@/lib/money';

export default function StaffPage() {
  const can = useCan();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [department, setDepartment] = useState('');
  const [adding, setAdding] = useState(false);
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (status) params.set('status', status);
  if (department) params.set('department', department);
  const { data, isLoading, isFetching } = useQuery({ queryKey: ['staff', 'list', params.toString()], queryFn: () => api.get(`/staff?${params}`), placeholderData: keepPreviousData });
  const salary = data?.canSeeSalary;
  const monthly = data?.items.filter((s: any) => s.status !== 'left').reduce((a: number, s: any) => a + (s.basic ?? 0), 0);

  return (
    <>
      <PageHeader title="Staff" description="Teachers and other employees"
        actions={can('staff.manage') && (
          <div className="flex gap-2">
            <Link href="/staff/import"><Button variant="secondary"><Upload className="h-4 w-4" /> Import</Button></Link>
            <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add staff</Button>
          </div>
        )} />
      {data && (
        <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Active" value={data.counts.active} icon={<Briefcase className="h-4 w-4" />} />
          <StatCard label="On leave" value={data.counts.onLeave} />
          <StatCard label="Left" value={data.counts.left} />
          {salary && <StatCard label="Basic salaries / month" value={fmtRs(monthly)} hint="Shown staff, before allowances" />}
        </div>
      )}
      <Card>
        <div className="flex flex-wrap items-end gap-2 border-b p-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, employee code or phone" className="pl-9" aria-label="Search staff" />
          </div>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="!w-auto" aria-label="Status">
            <option value="">Current staff</option><option value="active">Active</option><option value="on_leave">On leave</option><option value="left">Left</option><option value="all">Everyone</option>
          </Select>
          {data?.departments.length > 0 && (
            <Select value={department} onChange={(e) => setDepartment(e.target.value)} className="!w-auto" aria-label="Department">
              <option value="">All departments</option>
              {data.departments.map((d: string) => <option key={d}>{d}</option>)}
            </Select>
          )}
          {isFetching && <Spinner className="h-4 w-4" />}
        </div>
        {isLoading ? <div className="flex h-40 items-center justify-center"><Spinner /></div> : !data?.items.length ? (
          <EmptyState icon={<Briefcase className="h-5 w-5" />} title="No staff yet" description="Add your teachers and other employees to run payroll."
            action={can('staff.manage') && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add staff</Button>} />
        ) : (
          <Table>
            <thead><tr><Th>Name</Th><Th>Designation</Th><Th>Phone</Th><Th>Joined</Th>{salary && <Th className="text-right">Basic</Th>}{salary && <Th className="text-right">Advance due</Th>}<Th>Status</Th></tr></thead>
            <tbody>
              {data.items.map((s: any) => (
                <tr key={s.id} className="hover:bg-muted/50">
                  <Td><Link href={`/staff/${s.id}`} className="font-medium hover:underline">{s.fullName}</Link><span className="block font-mono text-xs text-fg-muted">{s.employeeCode}</span></Td>
                  <Td>{s.designation}{s.department && <span className="block text-xs text-fg-muted">{s.department}</span>}</Td>
                  <Td>{s.phone ?? '—'}</Td>
                  <Td>{fmtDate(s.joiningDate)}</Td>
                  {salary && <Td className="text-right tabular-nums">{fmtRs(s.basic)}</Td>}
                  {salary && <Td className="text-right tabular-nums">{s.advanceDue ? fmtRs(s.advanceDue) : '—'}</Td>}
                  <Td><Badge tone={s.status === 'on_leave' ? 'inactive' : s.status}>{titleCase(s.status)}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {adding && <StaffDialog onClose={() => setAdding(false)} />}
    </>
  );
}
