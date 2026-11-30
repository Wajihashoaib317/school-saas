'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Monitor, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { changePasswordSchema } from '@school/shared';
import { Badge, Button, Card, CardHeader, ErrorNote, Field, Input, PageHeader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { useMe } from '@/lib/hooks';

function ChangePassword() {
  const schema = changePasswordSchema.extend({ confirm: z.string() }).refine((v) => v.newPassword === v.confirm, { message: 'Passwords do not match', path: ['confirm'] });
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState, reset } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });
  const submit = handleSubmit(async ({ confirm: _c, ...v }) => {
    setError(null);
    try {
      await api.post('/auth/change-password', v);
      toast.success('Password changed. Other devices were signed out.');
      reset();
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  const e = formState.errors;
  return (
    <Card>
      <CardHeader title="Change password" />
      <form onSubmit={submit} className="space-y-4 p-5" noValidate>
        <ErrorNote message={error} />
        <Field label="Current password" error={e.currentPassword?.message}><Input type="password" autoComplete="current-password" {...register('currentPassword')} /></Field>
        <Field label="New password" error={e.newPassword?.message} hint="10+ characters, letters and numbers"><Input type="password" autoComplete="new-password" {...register('newPassword')} /></Field>
        <Field label="Confirm new password" error={e.confirm?.message}><Input type="password" autoComplete="new-password" {...register('confirm')} /></Field>
        <Button type="submit" loading={formState.isSubmitting}>Update password</Button>
      </form>
    </Card>
  );
}

function TwoFactor() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const start = useMutation({
    mutationFn: () => api.post('/auth/2fa/setup'),
    onSuccess: async (r) => setSetup({ secret: r.secret, qr: await QRCode.toDataURL(r.otpauthUrl, { margin: 1, width: 200 }) }),
  });
  const enable = useMutation({
    mutationFn: () => api.post('/auth/2fa/enable', { code }),
    onSuccess: () => { toast.success('Two-factor authentication is on'); setSetup(null); setCode(''); qc.invalidateQueries({ queryKey: ['me'] }); },
  });
  const disable = useMutation({
    mutationFn: () => api.post('/auth/2fa/disable', { password }),
    onSuccess: () => { toast.success('Two-factor authentication is off'); setPassword(''); qc.invalidateQueries({ queryKey: ['me'] }); },
  });
  const err = start.error || enable.error || disable.error;
  return (
    <Card>
      <CardHeader title="Two-factor authentication" description="Ask for a 6-digit code from an authenticator app at sign-in." action={me?.user.mfaEnabled ? <Badge tone="active">On</Badge> : <Badge>Off</Badge>} />
      <div className="space-y-4 p-5">
        <ErrorNote message={err ? errorMessage(err) : null} />
        {me?.user.mfaEnabled ? (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Confirm with your password"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <Button variant="danger" disabled={!password} loading={disable.isPending} onClick={() => disable.mutate()}>Turn off</Button>
          </div>
        ) : setup ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[200px_1fr]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qr} alt="Scan with your authenticator app" width={200} height={200} className="rounded-lg border bg-white p-2" />
            <div className="space-y-3 text-sm">
              <p>Scan the code with Google Authenticator, Microsoft Authenticator or similar, then enter the 6-digit code.</p>
              <p className="text-xs text-fg-muted">Can't scan? Key: <span className="break-all font-mono text-fg">{setup.secret}</span></p>
              <div className="flex items-end gap-2">
                <Field label="Code"><Input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} className="w-32" /></Field>
                <Button disabled={code.length !== 6} loading={enable.isPending} onClick={() => enable.mutate()}>Verify & turn on</Button>
              </div>
            </div>
          </div>
        ) : (
          <Button variant="secondary" loading={start.isPending} onClick={() => start.mutate()}><ShieldCheck className="h-4 w-4" /> Set up two-factor</Button>
        )}
      </div>
    </Card>
  );
}

function Sessions() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['sessions'], queryFn: () => api.get('/auth/sessions') });
  const revoke = useMutation({ mutationFn: (id: string) => api.del(`/auth/sessions/${id}`), onSuccess: () => { toast.success('Device signed out'); qc.invalidateQueries({ queryKey: ['sessions'] }); } });
  return (
    <Card>
      <CardHeader title="Signed-in devices" />
      <ul className="divide-y">
        {data?.map((s: any) => (
          <li key={s.id} className="flex items-center gap-3 px-5 py-3">
            <Monitor className="h-5 w-5 shrink-0 text-fg-muted" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm">{s.user_agent || 'Unknown device'}</span>
              <span className="block text-xs text-fg-muted">{s.ip ?? '—'} · since {fmtDateTime(s.created_at)}</span>
            </span>
            {s.current ? <Badge tone="active">This device</Badge> : <Button size="sm" variant="ghost" onClick={() => revoke.mutate(s.id)}>Sign out</Button>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function SecurityPage() {
  return (
    <>
      <PageHeader title="Account & security" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ChangePassword />
        <div className="space-y-6">
          <TwoFactor />
          <Sessions />
        </div>
      </div>
    </>
  );
}
