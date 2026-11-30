'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { Camera, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { createStudentSchema } from '@school/shared';
import { GuardianFields, emptyGuardian } from '@/components/guardian-fields';
import { Avatar, Button, Card, CardHeader, ErrorNote, Field, Input, PageHeader, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { applyServerErrors } from '@/lib/form-errors';
import { today } from '@/lib/format';
import { sectionOptions, useClasses, useYears } from '@/lib/hooks';

type Form = z.input<typeof createStudentSchema>;

export default function NewStudentPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const { data: classes } = useClasses();
  const { data: years } = useYears();
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(() => () => { if (photoUrl) URL.revokeObjectURL(photoUrl); }, [photoUrl]);
  const current = years?.find((y) => y.isCurrent);
  const options = sectionOptions(classes);

  const form = useForm<Form>({
    resolver: zodResolver(createStudentSchema),
    defaultValues: { gender: 'male', admissionDate: today(), guardians: [{ ...emptyGuardian('father'), isPrimary: true }] },
  });
  const { register, handleSubmit, formState, control, setError: setFieldError, watch } = form;
  const typedName = `${watch('firstName') ?? ''} ${watch('lastName') ?? ''}`.trim();
  const guardians = useFieldArray({ control, name: 'guardians' });
  const e = formState.errors;

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const created = await api.post<{ id: string; studentCode: string }>('/students', values);
      if (photo) {
        const fd = new FormData();
        fd.append('file', photo);
        await api.upload(`/students/${created.id}/photo`, fd).catch(() => toast.warning('Student saved, but the photo could not be uploaded.'));
      }
      qc.invalidateQueries({ queryKey: ['students'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      toast.success(`Admitted — Student ID ${created.studentCode}`);
      router.push(`/students/${created.id}`);
    } catch (err) {
      setError(applyServerErrors(err, setFieldError));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  const setupMissing = years && classes && (!current || options.length === 0);

  return (
    <form onSubmit={onSubmit} noValidate>
      <PageHeader
        title="New admission"
        description={current ? `Academic year ${current.name}` : undefined}
        actions={
          <>
            <Link href="/students"><Button type="button" variant="secondary">Cancel</Button></Link>
            <Button type="submit" loading={formState.isSubmitting} disabled={!!setupMissing}>Save admission</Button>
          </>
        }
      />
      {setupMissing && (
        <div className="mb-6 rounded-lg border border-warn/30 bg-warn/5 px-4 py-3 text-sm">
          Before admitting students, set a current academic year and create at least one class section in{' '}
          <Link href="/settings/school" className="font-medium text-brand underline">School settings</Link>.
        </div>
      )}
      <div className="space-y-6">
        <ErrorNote message={error} />
        <Card>
          <CardHeader title="Student information" description="The Student ID is generated automatically when you save." />
          <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-[160px_1fr]">
            <div className="flex flex-col items-center gap-3">
              <Avatar name={typedName || '?'} src={photoUrl} size={112} />
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-medium text-brand hover:underline">
                <Camera className="h-4 w-4" /> {photo ? 'Change photo' : 'Add photo'}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(ev) => setPhoto(ev.target.files?.[0] ?? null)} />
              </label>
              <span className="text-center text-xs text-fg-muted">JPG, PNG or WebP, up to 5 MB</span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="First name" required error={e.firstName?.message}><Input {...register('firstName')} invalid={!!e.firstName} autoFocus /></Field>
              <Field label="Last name" error={e.lastName?.message}><Input {...register('lastName')} /></Field>
              <Field label="Admission number" required error={e.admissionNo?.message}><Input {...register('admissionNo')} invalid={!!e.admissionNo} /></Field>
              <Field label="Gender" required error={e.gender?.message}>
                <Select {...register('gender')}>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </Select>
              </Field>
              <Field label="Date of birth" required error={e.dateOfBirth?.message}><Input type="date" max={today()} {...register('dateOfBirth')} invalid={!!e.dateOfBirth} /></Field>
              <Field label="Admission date" required error={e.admissionDate?.message}><Input type="date" {...register('admissionDate')} invalid={!!e.admissionDate} /></Field>
              <Field label="Blood group" error={e.bloodGroup?.message}>
                <Select {...register('bloodGroup')}>
                  <option value="">Unknown</option>
                  {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((b) => <option key={b}>{b}</option>)}
                </Select>
              </Field>
              <Field label="Previous school" error={e.previousSchool?.message} className="sm:col-span-2"><Input {...register('previousSchool')} /></Field>
              <Field label="Home address" error={e.address?.message} className="sm:col-span-2 lg:col-span-3"><Input {...register('address')} /></Field>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Class & enrolment" />
          <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-3">
            <Field label="Class & section" required error={e.sectionId?.message} className="sm:col-span-2">
              <Select {...register('sectionId')} invalid={!!e.sectionId} defaultValue="">
                <option value="" disabled>Choose class and section</option>
                {options.map((o) => (
                  <option key={o.value} value={o.value} disabled={o.full}>{o.label}{o.full ? ' (full)' : ''}</option>
                ))}
              </Select>
            </Field>
            <Field label="Roll number" error={e.rollNo?.message}><Input {...register('rollNo')} /></Field>
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Parents / guardians"
            description="Matching name and phone links siblings to the same guardian automatically."
            action={
              guardians.fields.length < 6 && (
                <Button type="button" variant="secondary" size="sm" onClick={() => guardians.append(emptyGuardian(guardians.fields.length === 1 ? 'mother' : 'guardian'))}>
                  <Plus className="h-4 w-4" /> Add guardian
                </Button>
              )
            }
          />
          <div className="divide-y">
            {e.guardians?.message && <p className="px-5 pt-4 text-sm text-danger">{e.guardians.message}</p>}
            {guardians.fields.map((f, i) => (
              <div key={f.id} className="p-5">
                <div className="mb-4 flex items-center justify-between">
                  <p className="text-sm font-medium">Guardian {i + 1}</p>
                  {guardians.fields.length > 1 && (
                    <Button type="button" variant="ghost" size="sm" onClick={() => guardians.remove(i)}>
                      <Trash2 className="h-4 w-4" /> Remove
                    </Button>
                  )}
                </div>
                <GuardianFields register={register} errors={(e.guardians as any)?.[i]} prefix={`guardians.${i}.`} />
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardHeader title="Medical & emergency information" description="Visible to staff who can open this profile. Stored encrypted." />
          <div className="p-5">
            <Field label="Medical notes" error={e.medicalNotes?.message}>
              <Textarea placeholder="Allergies, conditions, medication…" {...register('medicalNotes')} />
            </Field>
          </div>
        </Card>

        <div className="flex justify-end gap-2 pb-8">
          <Link href="/students"><Button type="button" variant="secondary">Cancel</Button></Link>
          <Button type="submit" loading={formState.isSubmitting} disabled={!!setupMissing}>Save admission</Button>
        </div>
      </div>
    </form>
  );
}
