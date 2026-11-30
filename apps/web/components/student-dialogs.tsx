'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  DOCUMENT_KINDS,
  STUDENT_STATUSES,
  guardianSchema,
  noteSchema,
  studentBaseSchema,
  studentStatusSchema,
  transferSectionSchema,
} from '@school/shared';
import { api, errorMessage } from '@/lib/api';
import { applyServerErrors } from '@/lib/form-errors';
import { titleCase, today } from '@/lib/format';
import { sectionOptions, useClasses } from '@/lib/hooks';
import { GuardianFields, emptyGuardian } from './guardian-fields';
import { Button, ErrorNote, Field, Input, Modal, Select, Textarea } from './ui';

const useRefresh = (id: string) => {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['student', id] });
    qc.invalidateQueries({ queryKey: ['students'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
};

export function EditStudentDialog({ open, onClose, student }: { open: boolean; onClose: () => void; student: any }) {
  const refresh = useRefresh(student.id);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, setError: setFieldError } = useForm<z.input<typeof studentBaseSchema>>({
    resolver: zodResolver(studentBaseSchema),
    values: {
      admissionNo: student.admissionNo,
      firstName: student.firstName,
      lastName: student.lastName ?? '',
      gender: student.gender,
      dateOfBirth: student.dateOfBirth,
      admissionDate: student.admissionDate,
      bloodGroup: student.bloodGroup ?? '',
      address: student.address ?? '',
      previousSchool: student.previousSchool ?? '',
      medicalNotes: student.medicalNotes ?? '',
    },
  });
  const e = formState.errors;
  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      await api.patch(`/students/${student.id}`, v);
      toast.success('Profile updated');
      refresh();
      onClose();
    } catch (err) {
      setError(applyServerErrors(err, setFieldError));
    }
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Edit student"
      wide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={formState.isSubmitting}>Save changes</Button>
        </>
      }
    >
      <form onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2" noValidate>
        <div className="sm:col-span-2"><ErrorNote message={error} /></div>
        <Field label="First name" required error={e.firstName?.message}><Input {...register('firstName')} /></Field>
        <Field label="Last name" error={e.lastName?.message}><Input {...register('lastName')} /></Field>
        <Field label="Admission number" required error={e.admissionNo?.message}><Input {...register('admissionNo')} /></Field>
        <Field label="Gender" required>
          <Select {...register('gender')}>
            <option value="male">Male</option><option value="female">Female</option><option value="other">Other</option>
          </Select>
        </Field>
        <Field label="Date of birth" required error={e.dateOfBirth?.message}><Input type="date" {...register('dateOfBirth')} /></Field>
        <Field label="Admission date" required error={e.admissionDate?.message}><Input type="date" {...register('admissionDate')} /></Field>
        <Field label="Blood group">
          <Select {...register('bloodGroup')}>
            <option value="">Unknown</option>
            {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((b) => <option key={b}>{b}</option>)}
          </Select>
        </Field>
        <Field label="Previous school"><Input {...register('previousSchool')} /></Field>
        <Field label="Home address" className="sm:col-span-2"><Input {...register('address')} /></Field>
        <Field label="Medical notes" className="sm:col-span-2" hint="Stored encrypted"><Textarea {...register('medicalNotes')} /></Field>
      </form>
    </Modal>
  );
}

const statusForm = studentStatusSchema.extend({ sectionId: z.string().optional() });
export function StatusDialog({ open, onClose, student, enrolled }: { open: boolean; onClose: () => void; student: any; enrolled: boolean }) {
  const refresh = useRefresh(student.id);
  const { data: classes } = useClasses();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, watch, formState } = useForm<z.input<typeof statusForm>>({
    resolver: zodResolver(statusForm),
    defaultValues: { status: student.status === 'active' ? 'inactive' : 'active', effectiveDate: today(), reason: '' },
  });
  const status = watch('status');
  const needSection = status === 'active' && !enrolled;
  const e = formState.errors;
  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      await api.post(`/students/${student.id}/status`, { ...v, sectionId: v.sectionId || undefined });
      toast.success(`Status changed to ${v.status}`);
      refresh();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  });
  return (
    <Modal open={open} onClose={onClose} title="Change status" description={`Currently ${student.status}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={formState.isSubmitting}>Update status</Button></>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <ErrorNote message={error} />
        <Field label="New status" required>
          <Select {...register('status')}>
            {STUDENT_STATUSES.filter((s) => s !== student.status).map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
          </Select>
        </Field>
        {(status === 'withdrawn' || status === 'graduated') && (
          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-fg-muted">The current class enrolment will be closed on the effective date. History is kept.</p>
        )}
        {needSection && (
          <Field label="Re-admit into" required>
            <Select {...register('sectionId')} defaultValue="">
              <option value="" disabled>Choose class and section</option>
              {sectionOptions(classes).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Effective date" required error={e.effectiveDate?.message}><Input type="date" {...register('effectiveDate')} /></Field>
        <Field label="Reason" required error={e.reason?.message}><Textarea placeholder="e.g. Family relocated to Karachi" {...register('reason')} /></Field>
      </form>
    </Modal>
  );
}

export function TransferDialog({ open, onClose, student, currentSectionId }: { open: boolean; onClose: () => void; student: any; currentSectionId?: string }) {
  const refresh = useRefresh(student.id);
  const { data: classes } = useClasses();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.input<typeof transferSectionSchema>>({ resolver: zodResolver(transferSectionSchema) });
  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api.post(`/students/${student.id}/transfer`, v);
      toast.success(`Moved to ${r.section}`);
      refresh();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  });
  return (
    <Modal open={open} onClose={onClose} title="Change class / section" description="For moves within the current year. Use Promotion for a new academic year."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={formState.isSubmitting}>Move student</Button></>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <ErrorNote message={error} />
        <Field label="Move to" required error={formState.errors.toSectionId?.message}>
          <Select {...register('toSectionId')} defaultValue="">
            <option value="" disabled>Choose class and section</option>
            {sectionOptions(classes).filter((o) => o.value !== currentSectionId).map((o) => (
              <option key={o.value} value={o.value} disabled={o.full}>{o.label}{o.full ? ' (full)' : ''}</option>
            ))}
          </Select>
        </Field>
        <Field label="New roll number"><Input {...register('rollNo')} /></Field>
      </form>
    </Modal>
  );
}

export function GuardianDialog({ open, onClose, studentId, guardian }: { open: boolean; onClose: () => void; studentId: string; guardian?: any }) {
  const refresh = useRefresh(studentId);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, setError: setFieldError } = useForm<z.input<typeof guardianSchema>>({
    resolver: zodResolver(guardianSchema),
    values: guardian
      ? {
          name: guardian.name, relationship: guardian.relationship, phone: guardian.phone, altPhone: guardian.altPhone ?? '',
          email: guardian.email ?? '', cnic: '', occupation: guardian.occupation ?? '', address: guardian.address ?? '',
          isPrimary: guardian.isPrimary, isEmergencyContact: guardian.isEmergencyContact,
        }
      : (emptyGuardian('guardian') as any),
  });
  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      if (guardian) await api.put(`/students/${studentId}/guardians/${guardian.id}`, v);
      else await api.post(`/students/${studentId}/guardians`, v);
      toast.success(guardian ? 'Guardian updated' : 'Guardian added');
      refresh();
      onClose();
    } catch (err) {
      setError(applyServerErrors(err, setFieldError));
    }
  });
  return (
    <Modal open={open} onClose={onClose} wide title={guardian ? `Edit ${guardian.name}` : 'Add parent / guardian'}
      description={guardian?.childrenCount > 1 ? `Changes apply to all ${guardian.childrenCount} children linked to this guardian.` : undefined}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={formState.isSubmitting}>Save</Button></>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <ErrorNote message={error} />
        {guardian?.cnicMasked && <p className="text-xs text-fg-muted">CNIC on file: {guardian.cnicMasked}. Leave CNIC blank to keep it.</p>}
        <GuardianFields register={register} errors={formState.errors} />
      </form>
    </Modal>
  );
}

export function DocumentDialog({ open, onClose, studentId }: { open: boolean; onClose: () => void; studentId: string }) {
  const refresh = useRefresh(studentId);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<string>('b_form');
  const m = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.append('kind', kind);
      fd.append('file', file!);
      return api.upload(`/students/${studentId}/documents`, fd);
    },
    onSuccess: () => {
      toast.success('Document uploaded');
      refresh();
      setFile(null);
      onClose();
    },
  });
  return (
    <Modal open={open} onClose={onClose} title="Upload document"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!file} loading={m.isPending} onClick={() => m.mutate()}>Upload</Button></>}>
      <div className="space-y-4">
        <ErrorNote message={m.error ? errorMessage(m.error) : null} />
        <Field label="Document type" required>
          <Select value={kind} onChange={(e) => setKind(e.target.value)}>
            {DOCUMENT_KINDS.map((k) => <option key={k} value={k}>{titleCase(k)}</option>)}
          </Select>
        </Field>
        <Field label="File" required hint="PDF or image, up to 10 MB">
          <Input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="py-2" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
      </div>
    </Modal>
  );
}

export function NoteDialog({ open, onClose, studentId }: { open: boolean; onClose: () => void; studentId: string }) {
  const refresh = useRefresh(studentId);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, reset } = useForm<z.input<typeof noteSchema>>({ resolver: zodResolver(noteSchema), defaultValues: { type: 'general' } });
  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      await api.post(`/students/${studentId}/notes`, v);
      toast.success('Note added');
      refresh();
      reset({ type: 'general', body: '' });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    }
  });
  return (
    <Modal open={open} onClose={onClose} title="Add note"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={formState.isSubmitting}>Save note</Button></>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <ErrorNote message={error} />
        <Field label="Type">
          <Select {...register('type')}>
            <option value="general">General</option><option value="achievement">Achievement</option>
            <option value="discipline">Discipline</option><option value="medical">Medical</option>
          </Select>
        </Field>
        <Field label="Note" required error={formState.errors.body?.message}><Textarea rows={5} {...register('body')} /></Field>
      </form>
    </Modal>
  );
}
