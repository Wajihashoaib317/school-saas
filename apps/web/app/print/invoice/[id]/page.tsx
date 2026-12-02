'use client';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { PageSize, PrintToolbar, Voucher, useAutoPrint } from '@/components/print-docs';
import { PageLoader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function InvoicePrint() {
  const { id } = useParams<{ id: string }>();
  const { data, error } = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get(`/invoices/${id}`) });
  useAutoPrint(!!data);
  if (error) return <p className="p-8 text-center">{errorMessage(error)}</p>;
  if (!data) return <PageLoader />;
  return (
    <>
      <PageSize size="a4" />
      <PrintToolbar format="a4" />
      <Voucher v={data} />
    </>
  );
}
