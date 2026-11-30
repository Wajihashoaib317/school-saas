'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { passwordSchema } from '@school/shared';
import { AuthShell } from '@/components/auth-shell';
import { Button, ErrorNote, Field, Input } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

const schema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });

function ResetForm() {
  const token = useSearchParams().get('token') ?? '';
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      await api.post('/auth/reset-password', { token, password: v.password });
      setDone(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  if (done)
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-ok/30 bg-ok/5 p-4 text-sm">Password updated. All other devices were signed out.</div>
        <Link href="/login"><Button className="w-full">Sign in</Button></Link>
      </div>
    );
  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      {!token && <ErrorNote message="This link is missing its token. Request a new one." />}
      <ErrorNote message={error} />
      <Field label="New password" error={formState.errors.password?.message} hint="At least 10 characters, letters and numbers">
        <Input type="password" autoComplete="new-password" {...register('password')} />
      </Field>
      <Field label="Confirm password" error={formState.errors.confirm?.message}>
        <Input type="password" autoComplete="new-password" {...register('confirm')} />
      </Field>
      <Button type="submit" className="w-full" disabled={!token} loading={formState.isSubmitting}>
        Set new password
      </Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthShell title="Choose a new password">
      <Suspense>
        <ResetForm />
      </Suspense>
    </AuthShell>
  );
}
