'use client';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { PageSize, PrintToolbar, Voucher } from '@/components/print-docs';
import { PageLoader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

function Batch() {
  const sp = useSearchParams();
  const qs = new URLSearchParams();
  qs.set('period', sp.get('period') ?? '');
  if (sp.get('classId')) qs.set('classId', sp.get('classId')!);
  const { data, error } = useQuery({ queryKey: ['print-batch', qs.toString()], queryFn: () => api.get(`/invoices/print?${qs.toString()}`) });
  if (error) return <p className="p-8 text-center">{errorMessage(error)}</p>;
  if (!data) return <PageLoader />;
  if (!data.length) return <p className="p-8 text-center">No unpaid vouchers for this month.</p>;
  return (
    <>
      <PageSize size="a4" />
      <PrintToolbar format={`a4 · ${data.length} vouchers`} />
      {data.map((v: any) => <Voucher key={v.id} v={v} />)}
    </>
  );
}

export default function BatchPrint() {
  return <Suspense><Batch /></Suspense>;
}
