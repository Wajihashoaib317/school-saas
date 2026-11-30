'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { platformLoginSchema } from '@school/shared';
import { AuthShell } from '@/components/auth-shell';
import { Button, ErrorNote, Field, Input } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function PlatformLoginPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.input<typeof platformLoginSchema>>({ resolver: zodResolver(platformLoginSchema) });
  const onSubmit = handleSubmit(async (v) => {
    setError(null);
    try {
      await api.post('/platform/auth/login', v);
      router.replace('/platform');
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  return (
    <AuthShell title="Platform administration" subtitle="Super Admin sign-in. School staff should use the school sign-in." footer={<Link href="/login" className="text-brand hover:underline">School sign-in</Link>}>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <ErrorNote message={error} />
        <Field label="Email" error={formState.errors.email?.message}><Input type="email" autoComplete="username" {...register('email')} /></Field>
        <Field label="Password" error={formState.errors.password?.message}><Input type="password" autoComplete="current-password" {...register('password')} /></Field>
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>Sign in</Button>
      </form>
    </AuthShell>
  );
}
