'use client';
import { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { PageLoader } from '@/components/ui';
import { useMe } from '@/lib/hooks';

export default function AppLayout({ children }: { children: ReactNode }) {
  const { data: me, isLoading, error } = useMe();
  if (isLoading || (!me && !error)) return <PageLoader />;
  if (!me) return <PageLoader />; // 401 redirects to /login from the API client
  return <AppShell me={me}>{children}</AppShell>;
}
