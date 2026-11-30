'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Avatar, Button, Card, CardHeader, EmptyState, ErrorNote, Field, PageHeader, Select, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { sectionOptions, useClasses, useYears } from '@/lib/hooks';

export default function PromotePage() {
  const qc = useQueryClient();
  const { data: classes } = useClasses();
  const { data: years } = useYears();
  const [from, setFrom] = useState('');
  const [toYear, setToYear] = useState('');
  const [toSection, setToSection] = useState('');
  const [outcome, setOutcome] = useState<'promoted' | 'repeated'>('promoted');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const options = sectionOptions(classes);

  const { data, isFetching } = useQuery({
    queryKey: ['students', 'promote', from],
    queryFn: () => api.get(`/students?sectionId=${from}&status=active&pageSize=100&sort=name`),
    enabled: !!from,
  });
  const students: any[] = data?.data ?? [];
  const promote = useMutation({
    mutationFn: () => api.post('/students/promote', { studentIds: [...selected], toAcademicYearId: toYear, toSectionId: toSection, outcome }),
    onSuccess: (r) => {
      toast.success(`${r.count} students ${outcome} to ${r.toSection} (${r.toYear})`);
      setSelected(new Set());
      qc.invalidateQueries({ queryKey: ['students'] });
    },
  });
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  return (
    <>
      <PageHeader title="Promotion" description="Move a section's students into the next academic year. Each student's previous class, roll number and history stay in their profile." />
      <Card>
        <div className="grid grid-cols-1 items-end gap-4 border-b p-5 md:grid-cols-[1fr_auto_1fr_1fr_auto]">
          <Field label="From (current class)">
            <Select value={from} onChange={(e) => { setFrom(e.target.value); setSelected(new Set()); }}>
              <option value="">Choose section</option>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          <ArrowRight className="mb-3 hidden h-5 w-5 text-fg-muted md:block" />
          <Field label="To academic year">
            <Select value={toYear} onChange={(e) => setToYear(e.target.value)}>
              <option value="">Choose year</option>
              {years?.map((y) => <option key={y.id} value={y.id}>{y.name}{y.isCurrent ? ' (current)' : ''}</option>)}
            </Select>
          </Field>
          <Field label="To class & section">
            <Select value={toSection} onChange={(e) => setToSection(e.target.value)}>
              <option value="">Choose section</option>
              {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          <Field label="Outcome">
            <Select value={outcome} onChange={(e) => setOutcome(e.target.value as any)}>
              <option value="promoted">Promoted</option>
              <option value="repeated">Repeating year</option>
            </Select>
          </Field>
        </div>
        {!from ? (
          <EmptyState title="Choose the section to promote from" description="Add the next academic year in Settings first if it doesn't exist yet." />
        ) : isFetching ? (
          <div className="flex h-40 items-center justify-center"><Spinner /></div>
        ) : students.length === 0 ? (
          <EmptyState title="No active students in this section" />
        ) : (
          <>
            <div className="flex items-center justify-between border-b px-5 py-2.5 text-sm">
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" className="h-4 w-4" checked={selected.size === students.length}
                  onChange={(e) => setSelected(e.target.checked ? new Set(students.map((s) => s.id)) : new Set())} />
                Select all ({students.length})
              </label>
              <span className="text-fg-muted">{selected.size} selected</span>
            </div>
            <ul className="grid grid-cols-1 divide-y sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-3">
              {students.map((s) => (
                <li key={s.id}>
                  <label className="flex cursor-pointer items-center gap-3 px-5 py-3 hover:bg-muted/50">
                    <input type="checkbox" className="h-4 w-4" checked={selected.has(s.id)} onChange={() => toggle(s.id)} />
                    <Avatar name={s.fullName} src={s.hasPhoto ? `/api/v1/students/${s.id}/photo` : null} size={32} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{s.fullName}</span>
                      <span className="block text-xs text-fg-muted">{s.studentCode}{s.rollNo ? ` · Roll ${s.rollNo}` : ''}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="space-y-3 border-t p-5">
              <ErrorNote message={promote.error ? errorMessage(promote.error) : null} />
              <div className="flex justify-end">
                <Button disabled={!selected.size || !toYear || !toSection} loading={promote.isPending}
                  onClick={() => confirm(`Move ${selected.size} students? This closes their current enrolment.`) && promote.mutate()}>
                  {outcome === 'promoted' ? 'Promote' : 'Record repeat for'} {selected.size || ''} students
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
