'use client';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { PageSize, PrintToolbar, Voucher } from '@/components/print-docs';
import { PageLoader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function ParentVoucher() {
  const { studentId, invoiceId } = useParams<{ studentId: string; invoiceId: string }>();
  const { data, error } = useQuery({ queryKey: ['parent-voucher', invoiceId], queryFn: () => api.get(`/parent/children/${studentId}/invoices/${invoiceId}`) });
  if (error) return <p className="p-8 text-center">{errorMessage(error)}</p>;
  if (!data) return <PageLoader />;
  return (
    <div className="min-h-screen bg-white text-black [color-scheme:light]">
      <PageSize size="a4" />
      <PrintToolbar format="a4" />
      <Voucher v={data} />
    </div>
  );
}
