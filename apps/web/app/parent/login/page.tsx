'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { AuthShell } from '@/components/auth-shell';
import { fieldError } from '@/components/staff-dialogs';
import { Button, ErrorNote, Field, Input, Tabs } from '@/components/ui';
import { ApiError, api, errorMessage } from '@/lib/api';

export default function ParentLogin() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'setup'>('login');
  const [v, setV] = useState({ school: '', phone: '', password: '', code: '', confirm: '' });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const saved = localStorage.getItem('parentSchool');
    setV((x) => ({ ...x, school: p.get('school') ?? saved ?? '', phone: p.get('phone') ?? localStorage.getItem('parentPhone') ?? '' }));
    if (p.get('setup')) setMode('setup');
  }, []);
  const set = (k: string) => (e: any) => setV({ ...v, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (mode === 'setup' && v.password !== v.confirm) return setError(new ApiError(400, 'Error', 'The two passwords are not the same'));
    setBusy(true);
    try {
      if (mode === 'login') await api.post('/parent/auth/login', { school: v.school, phone: v.phone, password: v.password });
      else await api.post('/parent/auth/setup', { school: v.school, phone: v.phone, code: v.code, password: v.password });
      localStorage.setItem('parentSchool', v.school.trim().toLowerCase());
      localStorage.setItem('parentPhone', v.phone);
      router.replace('/parent');
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title="Parent portal" subtitle="See your child's fees, attendance and results">
      <div className="mb-4"><Tabs value={mode} onChange={(m) => { setMode(m); setError(null); }} tabs={[{ value: 'login', label: 'Sign in' }, { value: 'setup', label: 'First time? Use code' }]} /></div>
      <form onSubmit={submit} className="space-y-4">
        <ErrorNote message={error ? (error instanceof ApiError && error.errors.length ? 'Please check the highlighted fields.' : errorMessage(error)) : null} />
        <Field label="School code" required error={fieldError(error, 'school')} hint="Given by the school"><Input value={v.school} onChange={set('school')} autoCapitalize="none" autoComplete="organization" /></Field>
        <Field label="Mobile number" required error={fieldError(error, 'phone')}><Input value={v.phone} onChange={set('phone')} inputMode="tel" autoComplete="tel" placeholder="03001234567" /></Field>
        {mode === 'setup' && <Field label="Code from school" required error={fieldError(error, 'code')} hint="8 letters, sent by the school on WhatsApp"><Input value={v.code} onChange={set('code')} autoCapitalize="characters" className="font-mono tracking-widest" /></Field>}
        <Field label={mode === 'setup' ? 'New password' : 'Password'} required error={fieldError(error, 'password')} hint={mode === 'setup' ? 'At least 10 characters, letters and numbers' : undefined}>
          <Input type="password" value={v.password} onChange={set('password')} autoComplete={mode === 'setup' ? 'new-password' : 'current-password'} />
        </Field>
        {mode === 'setup' && <Field label="Confirm password" required><Input type="password" value={v.confirm} onChange={set('confirm')} autoComplete="new-password" /></Field>}
        <Button type="submit" className="w-full" loading={busy}>{mode === 'setup' ? 'Set password and open' : 'Sign in'}</Button>
        {mode === 'login' && <p className="text-center text-xs text-fg-muted">Forgot your password? Ask the school to send a new code.</p>}
      </form>
    </AuthShell>
  );
}
