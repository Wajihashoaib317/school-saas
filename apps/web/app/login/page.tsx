'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useQueryClient } from '@tanstack/react-query';
import { loginSchema } from '@school/shared';
import { z } from 'zod';
import { AuthShell } from '@/components/auth-shell';
import { Button, ErrorNote, Field, Input } from '@/components/ui';
import { ApiError, api, errorMessage } from '@/lib/api';

type Form = z.input<typeof loginSchema>;

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [mfa, setMfa] = useState(false);
  const { register, handleSubmit, setValue, formState } = useForm<Form>({ resolver: zodResolver(loginSchema) });

  useEffect(() => {
    const saved = localStorage.getItem('schoolCode');
    if (saved) setValue('school', saved);
  }, [setValue]);

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      const me = await api.post('/auth/login', { ...values, totp: values.totp || undefined });
      localStorage.setItem('schoolCode', values.school);
      qc.setQueryData(['me'], me);
      const next = params.get('next');
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard');
    } catch (e) {
      if (e instanceof ApiError && e.body?.mfaRequired) setMfa(true);
      setError(errorMessage(e));
    }
  });

  const e = formState.errors;
  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <ErrorNote message={error} />
      <Field label="School code" error={e.school?.message} hint="Given to your school when it joined, e.g. al-noor">
        <Input autoComplete="organization" autoCapitalize="none" placeholder="your-school" invalid={!!e.school} {...register('school')} />
      </Field>
      <Field label="Email" error={e.email?.message}>
        <Input type="email" autoComplete="username" invalid={!!e.email} {...register('email')} />
      </Field>
      <Field label="Password" error={e.password?.message}>
        <Input type="password" autoComplete="current-password" invalid={!!e.password} {...register('password')} />
      </Field>
      {mfa && (
        <Field label="Two-factor code" error={e.totp?.message} hint="6-digit code from your authenticator app">
          <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus {...register('totp')} />
        </Field>
      )}
      <Button type="submit" className="w-full" loading={formState.isSubmitting}>
        Sign in
      </Button>
      <div className="flex justify-between text-sm">
        <Link href="/forgot-password" className="text-brand hover:underline">
          Forgot password?
        </Link>
        <Link href="/platform/login" className="text-fg-muted hover:text-fg">
          Platform admin
        </Link>
      </div>
    </form>
  );
}

export default function LoginPage() {
  return (
    <AuthShell title="Sign in to your school" subtitle="Use the school code, email and password your administrator gave you." footer={<p className="text-center text-sm text-fg-muted">Parent? <Link href="/parent/login" className="font-medium text-brand hover:underline">Open the parent portal</Link></p>}>
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthShell>
  );
}
