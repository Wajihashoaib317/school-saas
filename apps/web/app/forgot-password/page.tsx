'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { forgotPasswordSchema } from '@school/shared';
import { AuthShell } from '@/components/auth-shell';
import { Button, ErrorNote, Field, Input } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.input<typeof forgotPasswordSchema>>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { school: typeof window !== 'undefined' ? localStorage.getItem('schoolCode') ?? '' : '' },
  });
  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      await api.post('/auth/forgot-password', v);
      setSent(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  return (
    <AuthShell
      title="Reset your password"
      subtitle="We'll email you a link that works for 30 minutes."
      footer={<Link href="/login" className="text-brand hover:underline">Back to sign in</Link>}
    >
      {sent ? (
        <div className="rounded-lg border border-ok/30 bg-ok/5 p-4 text-sm">If an account exists for that email, a reset link is on its way.</div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <ErrorNote message={error} />
          <Field label="School code" error={formState.errors.school?.message}>
            <Input {...register('school')} />
          </Field>
          <Field label="Email" error={formState.errors.email?.message}>
            <Input type="email" {...register('email')} />
          </Field>
          <Button type="submit" className="w-full" loading={formState.isSubmitting}>
            Send reset link
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
