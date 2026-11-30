'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDownUp, ChevronLeft, ChevronRight, GraduationCap, Search, Upload, UserPlus } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { STUDENT_STATUSES } from '@school/shared';
import { Avatar, Badge, Button, Card, EmptyState, Input, PageHeader, Select, Spinner, Table, Td, Th } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { useCan, useClasses } from '@/lib/hooks';

function StudentsList() {
  const router = useRouter();
  const sp = useSearchParams();
  const can = useCan();
  const { data: classes } = useClasses();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const params = new URLSearchParams(sp.toString());
  const classId = sp.get('classId') ?? '';
  const page = Number(sp.get('page') ?? 1);
  const sort = sp.get('sort') ?? 'name';

  const setParam = (k: string, v: string | null, resetPage = true) => {
    const p = new URLSearchParams(sp.toString());
    if (v) p.set(k, v);
    else p.delete(k);
    if (k === 'classId') p.delete('sectionId');
    if (resetPage) p.delete('page');
    router.replace(`/students?${p.toString()}`);
  };

  useEffect(() => {
    const t = setTimeout(() => {
      if ((sp.get('q') ?? '') !== q.trim()) setParam('q', q.trim() || null);
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  if (!params.has('pageSize')) params.set('pageSize', '25');
  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['students', params.toString()],
    queryFn: () => api.get(`/students?${params.toString()}`),
    placeholderData: keepPreviousData,
  });
  const sections = classes?.find((c) => c.id === classId)?.sections ?? [];
  const toggleSort = (field: string) => setParam('sort', sort === field ? `-${field}` : field, false);

  return (
    <>
      <PageHeader
        title="Students"
        description={data ? `${data.total.toLocaleString()} student${data.total === 1 ? '' : 's'}` : ' '}
        actions={
          can('students.write') && (
            <>
              <Link href="/students/import">
                <Button variant="secondary">
                  <Upload className="h-4 w-4" /> Import
                </Button>
              </Link>
              <Link href="/students/new">
                <Button>
                  <UserPlus className="h-4 w-4" /> New admission
                </Button>
              </Link>
            </>
          )
        }
      />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-muted" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, Student ID, admission no, 8-A or parent phone" className="pl-9" aria-label="Search" />
          </div>
          <Select value={classId} onChange={(e) => setParam('classId', e.target.value || null)} className="!w-auto min-w-[130px]" aria-label="Class">
            <option value="">All classes</option>
            {classes?.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
          <Select value={sp.get('sectionId') ?? ''} onChange={(e) => setParam('sectionId', e.target.value || null)} disabled={!classId} className="!w-auto min-w-[110px]" aria-label="Section">
            <option value="">All sections</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>Section {s.name}</option>
            ))}
          </Select>
          <Select value={sp.get('status') ?? ''} onChange={(e) => setParam('status', e.target.value || null)} className="!w-auto min-w-[120px]" aria-label="Status">
            <option value="">Any status</option>
            {STUDENT_STATUSES.map((s) => (
              <option key={s} value={s} className="capitalize">{s[0].toUpperCase() + s.slice(1)}</option>
            ))}
          </Select>
          <Select value={sp.get('gender') ?? ''} onChange={(e) => setParam('gender', e.target.value || null)} className="!w-auto min-w-[110px]" aria-label="Gender">
            <option value="">Any gender</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
            <option value="other">Other</option>
          </Select>
          {isFetching && <Spinner className="h-4 w-4" />}
        </div>

        {isLoading ? (
          <div className="flex h-48 items-center justify-center"><Spinner /></div>
        ) : !data?.data.length ? (
          <EmptyState
            icon={<GraduationCap className="h-5 w-5" />}
            title={params.toString().replace(/&?pageSize=25/, '') ? 'No students match these filters' : 'No students yet'}
            description={can('students.write') ? 'Admit a student or import a list to get started.' : undefined}
            action={can('students.write') && <Link href="/students/new"><Button size="sm">New admission</Button></Link>}
          />
        ) : (
          <>
            <div className="hidden md:block">
              <Table>
                <thead>
                  <tr>
                    <Th><button className="inline-flex items-center gap-1 uppercase" onClick={() => toggleSort('name')}>Student <ArrowDownUp className="h-3 w-3" /></button></Th>
                    <Th><button className="inline-flex items-center gap-1 uppercase" onClick={() => toggleSort('code')}>Student ID <ArrowDownUp className="h-3 w-3" /></button></Th>
                    <Th>Class</Th>
                    <Th>Roll</Th>
                    <Th>Parent / Guardian</Th>
                    <Th><button className="inline-flex items-center gap-1 uppercase" onClick={() => toggleSort('admission_date')}>Admitted <ArrowDownUp className="h-3 w-3" /></button></Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.data.map((s: any) => (
                    <tr key={s.id} className="cursor-pointer hover:bg-muted/40" onClick={() => router.push(`/students/${s.id}`)}>
                      <Td>
                        <Link href={`/students/${s.id}`} className="flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
                          <Avatar name={s.fullName} src={s.hasPhoto ? `/api/v1/students/${s.id}/photo` : null} size={34} />
                          <span>
                            <span className="block font-medium">{s.fullName}</span>
                            <span className="block text-xs text-fg-muted">Adm. {s.admissionNo}</span>
                          </span>
                        </Link>
                      </Td>
                      <Td className="font-mono text-xs">{s.studentCode}</Td>
                      <Td>{s.className ? `${s.className} - ${s.sectionName}` : '—'}</Td>
                      <Td>{s.rollNo ?? '—'}</Td>
                      <Td>
                        <span className="block">{s.guardianName ?? '—'}</span>
                        <span className="block text-xs text-fg-muted">{s.guardianPhone}</span>
                      </Td>
                      <Td className="whitespace-nowrap text-fg-muted">{fmtDate(s.admissionDate)}</Td>
                      <Td><Badge>{s.status}</Badge></Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <ul className="divide-y md:hidden">
              {data.data.map((s: any) => (
                <li key={s.id}>
                  <Link href={`/students/${s.id}`} className="flex items-center gap-3 px-4 py-3">
                    <Avatar name={s.fullName} src={s.hasPhoto ? `/api/v1/students/${s.id}/photo` : null} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{s.fullName}</span>
                      <span className="block truncate text-xs text-fg-muted">
                        {s.studentCode} · {s.className ? `${s.className}-${s.sectionName}` : '—'}
                      </span>
                    </span>
                    <Badge>{s.status}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-fg-muted">
              <span>
                Page {data.page} of {data.totalPages}
              </span>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setParam('page', String(page - 1), false)}>
                  <ChevronLeft className="h-4 w-4" /> Previous
                </Button>
                <Button variant="secondary" size="sm" disabled={page >= data.totalPages} onClick={() => setParam('page', String(page + 1), false)}>
                  Next <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </>
  );
}

export default function StudentsPage() {
  return (
    <Suspense>
      <StudentsList />
    </Suspense>
  );
}
