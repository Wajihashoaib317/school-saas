'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Bus,
  CalendarCheck,
  Camera,
  ChevronLeft,
  Download,
  FileText,
  GraduationCap,
  HeartPulse,
  Pencil,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Star,
  Trash2,
  Smartphone,
  Users,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ReactNode, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  DocumentDialog,
  EditStudentDialog,
  GuardianDialog,
  NoteDialog,
  StatusDialog,
  TransferDialog,
} from '@/components/student-dialogs';
import { Avatar, Badge, Button, Card, CardHeader, DL, EmptyState, PageLoader, Table, Tabs, Td, Th, cn } from '@/components/ui';
import { useCan } from '@/lib/hooks';
import { PortalAccessDialog } from '@/components/portal-access';
import { StudentResults } from '@/components/student-results';
import { StudentAttendanceTab } from '@/components/student-attendance';
import { StudentFeesTab } from '@/components/student-fees';
import { FEE_STATUS_TONE, fmtRs } from '@/lib/money';
import { ApiError, api, errorMessage } from '@/lib/api';
import { ACTION_LABELS, age, fmtDate, fmtDateTime, titleCase } from '@/lib/format';

type Tab = 'overview' | 'guardians' | 'academics' | 'fees' | 'attendance' | 'documents' | 'notes' | 'activity';

function SummaryCard({ icon, label, value, sub, pending }: { icon: ReactNode; label: string; value: ReactNode; sub?: ReactNode; pending?: boolean }) {
  return (
    <div className={cn('rounded-xl border bg-surface p-4 shadow-card', pending && 'bg-muted/40')}>
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-fg-muted">
        {icon}
        {label}
      </div>
      <p className={cn('mt-2 font-semibold', pending ? 'text-sm font-medium text-fg-muted' : 'text-lg')}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-fg-muted">{sub}</p>}
    </div>
  );
}

function ModulePending({ name, icon }: { name: string; icon: ReactNode }) {
  return (
    <EmptyState
      icon={icon}
      title={`${name} is not active yet`}
      description={`This tab fills in automatically once the ${name} module is switched on for your school. Nothing is shown until real records exist.`}
    />
  );
}

export default function StudentProfilePage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('overview');
  const [dialog, setDialog] = useState<null | 'edit' | 'status' | 'transfer' | 'guardian' | 'document' | 'note'>(null);
  const [portalFor, setPortalFor] = useState<any>(null);
  const canPortal = useCan()('portal.manage');
  const [editGuardian, setEditGuardian] = useState<any>(null);
  const [photoVersion, setPhotoVersion] = useState(0);
  const photoInput = useRef<HTMLInputElement>(null);

  const { data, isLoading, error } = useQuery({ queryKey: ['student', id], queryFn: () => api.get(`/students/${id}`) });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['student', id] });
    qc.invalidateQueries({ queryKey: ['students'] });
  };
  const uploadPhoto = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append('file', file);
      return api.upload(`/students/${id}/photo`, fd);
    },
    onSuccess: () => {
      setPhotoVersion((v) => v + 1);
      refresh();
      toast.success('Photo updated');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const removeGuardian = useMutation({
    mutationFn: (gid: string) => api.del(`/students/${id}/guardians/${gid}`),
    onSuccess: () => {
      refresh();
      toast.success('Guardian removed');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const removeDoc = useMutation({
    mutationFn: (docId: string) => api.del(`/students/${id}/documents/${docId}`),
    onSuccess: () => {
      refresh();
      toast.success('Document removed');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (isLoading) return <PageLoader />;
  if (error || !data)
    return (
      <EmptyState
        title={error instanceof ApiError && error.status === 404 ? 'Student not found' : 'Could not load this profile'}
        description="It may not exist, or you may not have access to it."
        action={<Link href="/students"><Button variant="secondary">Back to students</Button></Link>}
      />
    );

  const { student: s, currentEnrollment: cur, guardians, siblings, enrollments, documents, notes, statusHistory, timeline, access } = data;
  const primary = guardians.find((g: any) => g.isPrimary) ?? guardians[0];
  const photo = s.hasPhoto ? `/api/v1/students/${id}/photo?v=${photoVersion}-${s.updatedAt}` : null;
  const studentAge = age(s.dateOfBirth);

  const tabs: { value: Tab; label: string; count?: number }[] = [
    { value: 'overview', label: 'Overview' },
    { value: 'guardians', label: 'Parents / Guardians', count: guardians.length },
    { value: 'academics', label: 'Academics' },
    ...(access.canSeeFees ? [{ value: 'fees' as Tab, label: 'Fees' }] : []),
    { value: 'attendance', label: 'Attendance' },
    { value: 'documents', label: 'Documents', count: documents.length },
    { value: 'notes', label: 'Notes', count: notes.length },
    { value: 'activity', label: 'Activity' },
  ];

  return (
    <>
      <Link href="/students" className="mb-4 inline-flex items-center gap-1 text-sm text-fg-muted hover:text-fg print:hidden">
        <ChevronLeft className="h-4 w-4" /> Students
      </Link>

      {/* Header */}
      <Card className="overflow-hidden">
        <div className="h-16 bg-gradient-to-r from-brand/90 to-brand/60 print:hidden" />
        <div className="flex flex-col gap-5 px-5 pb-5 sm:flex-row sm:items-end">
          <div className="relative -mt-10 w-fit shrink-0 self-start">
            <div className="w-fit rounded-full ring-4 ring-surface">
              <Avatar name={s.fullName} src={photo} size={96} />
            </div>
            {access.canEdit && (
              <>
                <button
                  onClick={() => photoInput.current?.click()}
                  className="absolute bottom-0 right-0 rounded-full border bg-surface p-1.5 text-fg-muted shadow hover:text-fg print:hidden"
                  aria-label="Change photo"
                  disabled={uploadPhoto.isPending}
                >
                  {uploadPhoto.isPending ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                </button>
                <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => e.target.files?.[0] && uploadPhoto.mutate(e.target.files[0])} />
              </>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{s.fullName}</h1>
              <Badge>{s.status}</Badge>
            </div>
            <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
              <span>
                Class: <span className="font-medium text-fg">{cur ? `${cur.className.replace(/^Class\s+/i, '')}-${cur.sectionName}` : '—'}</span>
              </span>
              <span>
                Student ID: <span className="font-mono font-medium text-fg">{s.studentCode}</span>
              </span>
              <span>Adm. {s.admissionNo}</span>
              {cur?.rollNo && <span>Roll {cur.rollNo}</span>}
              <span>
                {titleCase(s.gender)}
                {studentAge !== null && ` · ${studentAge} yrs`}
              </span>
            </p>
            {primary && (
              <p className="mt-1.5 text-sm">
                <span className="text-fg-muted">{titleCase(primary.relationship)}:</span> {primary.name} ·{' '}
                <a href={`tel:${primary.phone}`} className="inline-flex items-center gap-1 text-brand hover:underline">
                  <Phone className="h-3.5 w-3.5" /> {primary.phone}
                </a>
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 print:hidden">
            {access.canEdit && (
              <Button variant="secondary" size="sm" onClick={() => setDialog('edit')}>
                <Pencil className="h-4 w-4" /> Edit
              </Button>
            )}
            {access.canPromote && cur && s.status === 'active' && (
              <Button variant="secondary" size="sm" onClick={() => setDialog('transfer')}>
                <ArrowLeftRight className="h-4 w-4" /> Move section
              </Button>
            )}
            {access.canCollectFee && s.status === 'active' && (
              <Link href={`/fees/collect?studentId=${id}`}><Button size="sm"><Wallet className="h-4 w-4" /> Collect fee</Button></Link>
            )}
            {access.canChangeStatus && (
              <Button variant="secondary" size="sm" onClick={() => setDialog('status')}>
                Change status
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => window.print()} aria-label="Print profile">
              <Printer className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </Card>

      {/* Summary cards */}
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <SummaryCard icon={<GraduationCap className="h-3.5 w-3.5" />} label="Class" value={cur ? `${cur.className} - ${cur.sectionName}` : 'Not enrolled'} sub={cur ? cur.academicYear : undefined} />
        {access.canSeeFees && data.summary.fees && (
          <button className="text-left" onClick={() => setTab('fees')}>
            <SummaryCard icon={<Wallet className="h-3.5 w-3.5" />} label="Fee status"
              value={data.summary.fees.status === 'none' ? 'No vouchers yet' : <span className="whitespace-nowrap">{fmtRs(data.summary.fees.outstanding)}</span>}
              sub={data.summary.fees.status === 'none' ? undefined : <Badge tone={FEE_STATUS_TONE[data.summary.fees.status]}>{data.summary.fees.outstanding ? `${data.summary.fees.status} · outstanding` : 'all paid'}</Badge>} pending={data.summary.fees.status === 'none'} />
          </button>
        )}
        <button className="text-left" onClick={() => setTab('attendance')}>
          <SummaryCard icon={<CalendarCheck className="h-3.5 w-3.5" />} label="Attendance"
            value={data.summary.attendance?.total ? `${data.summary.attendance.percent}%` : 'Not marked yet'}
            sub={data.summary.attendance?.total ? `${data.summary.attendance.absent} absent · ${data.summary.attendance.late} late` : undefined}
            pending={!data.summary.attendance?.total} />
        </button>
        <button className="text-left" onClick={() => setTab('academics')}>
          <SummaryCard icon={<Star className="h-3.5 w-3.5" />} label="Academic grade"
            value={data.summary.academics?.latest ? `${data.summary.academics.latest.grade} · ${data.summary.academics.latest.percent}%` : 'No results yet'}
            sub={data.summary.academics?.latest ? `${data.summary.academics.latest.name}${data.summary.academics.latest.position ? ` · position ${data.summary.academics.latest.position}` : ''}` : undefined}
            pending={!data.summary.academics?.latest} />
        </button>
        <SummaryCard icon={<Bus className="h-3.5 w-3.5" />} label="Transport" value="Not assigned" pending />
        <SummaryCard icon={<Users className="h-3.5 w-3.5" />} label="Siblings" value={siblings.length} sub={siblings.length ? siblings.map((x: any) => x.fullName.split(' ')[0]).join(', ') : 'None at this school'} />
      </div>

      {/* Tabs */}
      <Card className="mt-6">
        <div className="px-3 print:hidden">
          <Tabs tabs={tabs} value={tab} onChange={setTab} />
        </div>
        <div className="p-5">
          {tab === 'overview' && (
            <div className="space-y-8">
              <section>
                <h3 className="mb-4 text-sm font-semibold">Basic information</h3>
                <DL
                  items={[
                    ['Full name', s.fullName],
                    ['Student ID', <span key="c" className="font-mono">{s.studentCode}</span>],
                    ['Admission number', s.admissionNo],
                    ['Gender', titleCase(s.gender)],
                    ['Date of birth', `${fmtDate(s.dateOfBirth)}${studentAge !== null ? ` (${studentAge} yrs)` : ''}`],
                    ['Admission date', fmtDate(s.admissionDate)],
                    ['Current class', cur ? `${cur.className} - ${cur.sectionName}` : '—'],
                    ['Roll number', cur?.rollNo ?? '—'],
                    ['Class teacher', cur?.classTeacher ?? '—'],
                    ['Status', <Badge key="s">{s.status}</Badge>],
                    ['Blood group', s.bloodGroup ?? '—'],
                    ['Previous school', s.previousSchool ?? '—'],
                  ]}
                />
              </section>
              <section>
                <h3 className="mb-2 text-sm font-semibold">Home address</h3>
                <p className="text-sm text-fg">{s.address ?? '—'}</p>
              </section>
              <section className="rounded-xl border border-danger/20 bg-danger/5 p-4">
                <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><HeartPulse className="h-4 w-4 text-danger" /> Medical & emergency</h3>
                <p className="whitespace-pre-wrap text-sm">{s.medicalNotes ?? 'No medical notes recorded.'}</p>
                {guardians.filter((g: any) => g.isEmergencyContact).map((g: any) => (
                  <p key={g.id} className="mt-2 text-sm">
                    Emergency contact: <span className="font-medium">{g.name}</span> ({titleCase(g.relationship)}) · <a className="text-brand" href={`tel:${g.phone}`}>{g.phone}</a>
                  </p>
                ))}
              </section>
              {siblings.length > 0 && (
                <section>
                  <h3 className="mb-3 text-sm font-semibold">Siblings</h3>
                  <div className="flex flex-wrap gap-2">
                    {siblings.map((x: any) => (
                      <Link key={x.id} href={`/students/${x.id}`} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-muted">
                        <Avatar name={x.fullName} size={28} />
                        <span>
                          <span className="block font-medium">{x.fullName}</span>
                          <span className="block text-xs text-fg-muted">{x.studentCode} · {x.className ? `${x.className}-${x.sectionName}` : x.status}</span>
                        </span>
                      </Link>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {tab === 'guardians' && (
            <div className="space-y-3">
              {access.canEdit && (
                <div className="flex justify-end">
                  <Button size="sm" variant="secondary" onClick={() => { setEditGuardian(null); setDialog('guardian'); }}>
                    <Plus className="h-4 w-4" /> Add guardian
                  </Button>
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {guardians.map((g: any) => (
                  <div key={g.id} className="rounded-xl border p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-medium">{g.name}</p>
                        <p className="text-sm text-fg-muted">{titleCase(g.relationship)}{g.occupation ? ` · ${g.occupation}` : ''}</p>
                      </div>
                      <div className="flex gap-1">
                        {g.isPrimary && <Badge tone="graduated">Primary</Badge>}
                        {g.isEmergencyContact && <Badge tone="withdrawn">Emergency</Badge>}
                      </div>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                      <div><dt className="text-xs text-fg-muted">Phone</dt><dd><a href={`tel:${g.phone}`} className="text-brand">{g.phone}</a></dd></div>
                      <div><dt className="text-xs text-fg-muted">Alternate</dt><dd>{g.altPhone ?? '—'}</dd></div>
                      <div><dt className="text-xs text-fg-muted">Email</dt><dd className="truncate">{g.email ?? '—'}</dd></div>
                      <div><dt className="text-xs text-fg-muted">CNIC</dt><dd>{g.cnicMasked ?? '—'}</dd></div>
                      <div className="col-span-2"><dt className="text-xs text-fg-muted">Address</dt><dd>{g.address ?? '—'}</dd></div>
                    </dl>
                    {g.childrenCount > 1 && <p className="mt-2 text-xs text-fg-muted">Guardian of {g.childrenCount} students at this school</p>}
                    {canPortal && (
                      <div className="mt-3 border-t pt-3">
                        <Button size="sm" variant="secondary" onClick={() => setPortalFor(g)} aria-label={`Parent portal for ${g.name}`}><Smartphone className="h-3.5 w-3.5" /> Parent app access</Button>
                      </div>
                    )}
                    {access.canEdit && (
                      <div className="mt-3 flex gap-2 border-t pt-3">
                        <Button size="sm" variant="ghost" onClick={() => { setEditGuardian(g); setDialog('guardian'); }}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                        {guardians.length > 1 && (
                          <Button size="sm" variant="ghost" className="text-danger" loading={removeGuardian.isPending}
                            onClick={() => confirm(`Remove ${g.name} from this student?`) && removeGuardian.mutate(g.id)}>
                            <Trash2 className="h-3.5 w-3.5" /> Remove
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'academics' && (
            <div className="space-y-6">
              <section>
                <h3 className="mb-3 text-sm font-semibold">Enrolment & promotion history</h3>
                <Table>
                  <thead><tr><Th>Academic year</Th><Th>Class</Th><Th>Roll</Th><Th>From</Th><Th>To</Th><Th>Outcome</Th></tr></thead>
                  <tbody>
                    {enrollments.map((e: any) => (
                      <tr key={e.id}>
                        <Td className="font-medium">{e.academicYear}</Td>
                        <Td>{e.className} - {e.sectionName}</Td>
                        <Td>{e.rollNo ?? '—'}</Td>
                        <Td>{fmtDate(e.startDate)}</Td>
                        <Td>{e.endDate ? fmtDate(e.endDate) : 'Present'}</Td>
                        <Td><Badge>{e.status}</Badge></Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </section>
              <section>
                <h3 className="mb-3 text-sm font-semibold">Status history</h3>
                <ul className="space-y-2 text-sm">
                  {statusHistory.map((h: any, i: number) => (
                    <li key={i} className="flex flex-wrap gap-x-2 rounded-lg border px-3 py-2">
                      <span className="font-medium">{h.fromStatus ? `${titleCase(h.fromStatus)} → ` : ''}{titleCase(h.toStatus)}</span>
                      <span className="text-fg-muted">on {fmtDate(h.effectiveDate)} · {h.reason}{h.changedBy ? ` · by ${h.changedBy}` : ''}</span>
                    </li>
                  ))}
                </ul>
              </section>
              {data.summary.academics?.enabled && (
                <section>
                  <h3 className="mb-3 text-sm font-semibold">Exam results</h3>
                  <StudentResults studentId={id} />
                </section>
              )}
            </div>
          )}

          {tab === 'fees' && <StudentFeesTab studentId={id} canCollect={!!access.canCollectFee} canConcession={!!access.canConcession} />}
          {tab === 'attendance' && <StudentAttendanceTab studentId={id} />}

          {tab === 'documents' && (
            <div className="space-y-3">
              {access.canEdit && (
                <div className="flex justify-end">
                  <Button size="sm" variant="secondary" onClick={() => setDialog('document')}><Plus className="h-4 w-4" /> Upload document</Button>
                </div>
              )}
              {documents.length === 0 ? (
                <EmptyState icon={<FileText className="h-5 w-5" />} title="No documents" description="B-Form, birth certificate, previous results and certificates can be stored here." />
              ) : (
                <ul className="divide-y rounded-xl border">
                  {documents.map((d: any) => (
                    <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                      <FileText className="h-5 w-5 shrink-0 text-fg-muted" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{d.fileName}</span>
                        <span className="block text-xs text-fg-muted">{titleCase(d.kind)} · {(d.sizeBytes / 1024).toFixed(0)} KB · {fmtDateTime(d.createdAt)}{d.uploadedBy ? ` · ${d.uploadedBy}` : ''}</span>
                      </span>
                      <a href={`/api/v1/students/${id}/documents/${d.id}`} className="rounded-lg p-2 text-fg-muted hover:bg-muted" aria-label="Download">
                        <Download className="h-4 w-4" />
                      </a>
                      {access.canEdit && (
                        <button className="rounded-lg p-2 text-fg-muted hover:bg-muted hover:text-danger" aria-label="Delete"
                          onClick={() => confirm(`Delete ${d.fileName}?`) && removeDoc.mutate(d.id)}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === 'notes' && (
            <div className="space-y-3">
              {access.canAddNote && (
                <div className="flex justify-end">
                  <Button size="sm" variant="secondary" onClick={() => setDialog('note')}><Plus className="h-4 w-4" /> Add note</Button>
                </div>
              )}
              {notes.length === 0 ? (
                <EmptyState title="No notes yet" description="Record achievements, discipline and other observations." />
              ) : (
                <ul className="space-y-3">
                  {notes.map((n: any) => (
                    <li key={n.id} className="rounded-xl border p-4">
                      <div className="mb-1.5 flex items-center gap-2 text-xs text-fg-muted">
                        <Badge tone={n.type === 'discipline' ? 'withdrawn' : n.type === 'achievement' ? 'active' : n.type === 'medical' ? 'inactive' : undefined}>{n.type}</Badge>
                        {n.createdBy} · {fmtDateTime(n.createdAt)}
                      </div>
                      <p className="whitespace-pre-wrap text-sm">{n.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {tab === 'activity' && (
            <ol className="relative ml-2 space-y-4 border-l pl-6">
              {timeline.map((t: any, i: number) => (
                <li key={i} className="relative">
                  <span className="absolute -left-[31px] top-1 h-2.5 w-2.5 rounded-full bg-brand ring-4 ring-surface" />
                  <p className="text-sm font-medium">{ACTION_LABELS[t.action] ?? t.action}</p>
                  <p className="text-xs text-fg-muted">{fmtDateTime(t.at)}{t.actorName ? ` · ${t.actorName}` : ''}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      </Card>

      {dialog === 'edit' && <EditStudentDialog open onClose={() => setDialog(null)} student={s} />}
      {dialog === 'status' && <StatusDialog open onClose={() => setDialog(null)} student={s} enrolled={!!cur} />}
      {dialog === 'transfer' && <TransferDialog open onClose={() => setDialog(null)} student={s} currentSectionId={cur?.sectionId} />}
      {dialog === 'guardian' && <GuardianDialog open onClose={() => setDialog(null)} studentId={id} guardian={editGuardian} />}
      {dialog === 'document' && <DocumentDialog open onClose={() => setDialog(null)} studentId={id} />}
      {dialog === 'note' && <NoteDialog open onClose={() => setDialog(null)} studentId={id} />}
      {portalFor && <PortalAccessDialog guardian={portalFor} onClose={() => setPortalFor(null)} />}
    </>
  );
}
