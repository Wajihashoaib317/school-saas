'use client';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck, FileText, Landmark, LogOut, Star, Wallet } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { TakhtiMark } from '@/components/logo';
import { Avatar, Badge, Button, Card, EmptyState, PageLoader, Tabs, cn } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { ATT } from '@/lib/attendance';
import { fmtDate } from '@/lib/format';
import { METHOD_LABELS, fmtRs, periodLabel } from '@/lib/money';

function Child({ id }: { id: string }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['parent-child', id], queryFn: () => api.get(`/parent/children/${id}`) });
  const [tab, setTab] = useState<'fees' | 'attendance' | 'results'>('fees');
  if (isLoading) return <PageLoader />;
  if (error || !data) return <EmptyState title="Could not load" description={errorMessage(error)} />;
  const { student: s, fees, attendance: att, results } = data;
  const latest = results.find((r: any) => r.percent != null);
  const open = fees.invoices.filter((i: any) => i.status === 'unpaid' || i.status === 'partial');
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2">
        <button onClick={() => setTab('fees')} className="text-left"><Card className={cn('p-3', fees.outstanding > 0 && 'border-danger/40')}>
          <p className="flex items-center gap-1 text-[11px] uppercase text-fg-muted"><Wallet className="h-3 w-3" /> Fees due</p>
          <p className={cn('mt-1 text-base font-semibold', fees.outstanding > 0 ? 'text-danger' : 'text-ok')}>{fees.outstanding ? fmtRs(fees.outstanding) : 'Paid'}</p>
        </Card></button>
        <button onClick={() => setTab('attendance')} className="text-left"><Card className="p-3">
          <p className="flex items-center gap-1 text-[11px] uppercase text-fg-muted"><CalendarCheck className="h-3 w-3" /> Attendance</p>
          <p className="mt-1 text-base font-semibold">{att.percent != null ? `${att.percent}%` : '—'}</p>
        </Card></button>
        <button onClick={() => setTab('results')} className="text-left"><Card className="p-3">
          <p className="flex items-center gap-1 text-[11px] uppercase text-fg-muted"><Star className="h-3 w-3" /> Result</p>
          <p className="mt-1 text-base font-semibold">{latest ? `${latest.grade} · ${latest.percent}%` : '—'}</p>
        </Card></button>
      </div>
      <Card>
        <div className="px-3"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'fees', label: 'Fees' }, { value: 'attendance', label: 'Attendance' }, { value: 'results', label: 'Results' }]} /></div>
        <div className="space-y-4 p-4 text-sm">
          {tab === 'fees' && (
            <>
              {fees.outstanding > 0 && fees.bank && (
                <div className="rounded-xl border border-brand/30 bg-brand/5 p-3">
                  <p className="flex items-center gap-1.5 font-medium"><Landmark className="h-4 w-4" /> Pay by bank / mobile wallet</p>
                  <p className="mt-1">{fees.bank.name}{fees.bank.accountNo && <> · A/C <b className="font-mono">{fees.bank.accountNo}</b></>}{fees.bank.title && <> ({fees.bank.title})</>}</p>
                  <p className="mt-1">Write <b className="font-mono">{s.studentCode}</b> in the reference / remarks so the school adds it automatically.</p>
                </div>
              )}
              <div>
                <p className="mb-2 font-medium">Vouchers</p>
                {fees.invoices.length === 0 ? <p className="text-fg-muted">No vouchers yet.</p> : (
                  <ul className="divide-y rounded-xl border">
                    {fees.invoices.map((i: any) => (
                      <li key={i.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                        <span><b>{periodLabel(i.period, i.kind)}</b><span className="block text-xs text-fg-muted">{i.invoiceNo}{i.dueDate ? ` · due ${fmtDate(i.dueDate)}` : ''}</span></span>
                        <span className="text-right">
                          <span className="block font-medium tabular-nums">{fmtRs(i.total - i.paid > 0 ? i.total - i.paid : i.total)}</span>
                          <Badge tone={i.status === 'paid' ? 'active' : i.status === 'partial' ? 'inactive' : 'withdrawn'}>{i.status === 'paid' ? 'paid' : i.status === 'partial' ? 'part paid' : 'unpaid'}</Badge>
                        </span>
                        {(i.status === 'unpaid' || i.status === 'partial') && (
                          <Button size="sm" variant="ghost" onClick={() => window.open(`/parent/voucher/${s.id}/${i.id}`, '_blank')} aria-label={`Voucher ${periodLabel(i.period, i.kind)}`}><FileText className="h-4 w-4" /></Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {open.length > 0 && <p className="mt-1 text-xs text-fg-muted">Tap the page icon to see or download a voucher.</p>}
              </div>
              {fees.payments.length > 0 && (
                <div>
                  <p className="mb-2 font-medium">Payments received</p>
                  <ul className="divide-y rounded-xl border">
                    {fees.payments.map((p: any) => (
                      <li key={p.id} className="flex justify-between px-3 py-2"><span>{fmtDate(p.paidOn)}<span className="block text-xs text-fg-muted">{p.receiptNo} · {METHOD_LABELS[p.method] ?? p.method}</span></span><b className="tabular-nums">{fmtRs(p.amount)}</b></li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
          {tab === 'attendance' && (
            <>
              <div className="grid grid-cols-4 gap-2 text-center">
                {[['Present', att.present], ['Absent', att.absent], ['Late', att.late], ['Leave', att.leave]].map(([k, v]) => (
                  <div key={k as string} className="rounded-lg border py-2"><p className="text-[11px] text-fg-muted">{k}</p><p className="font-semibold">{v}</p></div>
                ))}
              </div>
              <p className="text-fg-muted">This year: {att.total} school days marked{att.percent != null ? `, ${att.percent}% attendance` : ''}.</p>
              {att.recentAbsences.length > 0 && (
                <div>
                  <p className="mb-2 font-medium">Recent absences / late</p>
                  <ul className="divide-y rounded-xl border">
                    {att.recentAbsences.map((a: any) => <li key={a.date} className="flex justify-between px-3 py-2"><span>{fmtDate(a.date)}</span><span className={cn('rounded border px-2 text-xs font-semibold', ATT[a.status].cls)}>{ATT[a.status].label}</span></li>)}
                  </ul>
                </div>
              )}
            </>
          )}
          {tab === 'results' && (results.length === 0 ? <p className="text-fg-muted">No results published yet.</p> : (
            <ul className="space-y-3">
              {results.map((r: any) => (
                <li key={r.examId} className="rounded-xl border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">{r.name}</p>
                      <p className="text-fg-muted">{r.percent != null ? <>{r.obtained}/{r.maxTotal} · <b>{r.percent}%</b> · Grade <b>{r.grade}</b>{r.position ? ` · Position ${r.position}` : ''}</> : 'Incomplete'}</p>
                    </div>
                    {r.result !== 'incomplete' && <Badge tone={r.result === 'pass' ? 'active' : 'withdrawn'}>{r.result}</Badge>}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {r.subjects.map((x: any) => <span key={x.name} className={cn('rounded border px-2 py-0.5 text-xs', x.passed === false && 'border-danger/40 text-danger')}>{x.name}: <b>{x.absent ? 'Abs' : x.marks ?? '—'}</b>/{x.maxMarks}</span>)}
                  </div>
                  <Button size="sm" variant="secondary" className="mt-2" onClick={() => window.open(`/parent/report-card/${s.id}/${r.examId}`, '_blank')}><FileText className="h-4 w-4" /> Report card</Button>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </Card>
    </div>
  );
}

export default function ParentHome() {
  const router = useRouter();
  const { data, isLoading, error } = useQuery({ queryKey: ['parent-me'], queryFn: () => api.get('/parent/me'), retry: false });
  const [childId, setChildId] = useState<string | null>(null);
  useEffect(() => { if (data?.children.length && !childId) setChildId(data.children[0].id); }, [data, childId]);
  const logout = async () => { await api.post('/parent/auth/logout').catch(() => undefined); router.replace('/parent/login'); };
  if (isLoading) return <PageLoader />;
  if (error || !data) return <div className="p-6"><EmptyState title="Please sign in" description={errorMessage(error)} action={<Button onClick={() => router.replace('/parent/login')}>Sign in</Button>} /></div>;
  const child = data.children.find((c: any) => c.id === childId);
  return (
    <div className="min-h-screen bg-bg">
      <header className="sticky top-0 z-10 border-b bg-surface">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2">
            <TakhtiMark className="h-7 w-7" />
            <div><p className="text-sm font-semibold leading-tight">{data.school.name}</p><p className="text-xs text-fg-muted">{data.guardian.name}</p></div>
          </div>
          <Button size="sm" variant="ghost" onClick={logout} aria-label="Sign out"><LogOut className="h-4 w-4" /></Button>
        </div>
      </header>
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-4">
        {data.children.length === 0 ? <EmptyState title="No children linked" description="Please contact the school." /> : (
          <>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {data.children.map((c: any) => (
                <button key={c.id} onClick={() => setChildId(c.id)} className={cn('flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-left', c.id === childId ? 'border-brand bg-brand/5' : 'bg-surface')}>
                  <Avatar name={c.fullName} size={32} />
                  <span><span className="block text-sm font-medium">{c.fullName}</span><span className="block text-xs text-fg-muted">{c.className ? `${c.className}-${c.sectionName}` : c.studentCode}</span></span>
                </button>
              ))}
            </div>
            {child && <Child key={child.id} id={child.id} />}
          </>
        )}
        {data.school.phone && <p className="pt-2 text-center text-xs text-fg-muted">School phone: <a href={`tel:${data.school.phone}`} className="text-brand">{data.school.phone}</a></p>}
      </main>
    </div>
  );
}
