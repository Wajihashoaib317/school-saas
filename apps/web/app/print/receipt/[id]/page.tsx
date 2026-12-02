'use client';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { PageSize, PrintToolbar, Receipt, useAutoPrint } from '@/components/print-docs';
import { PageLoader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function ReceiptPrint() {
  const { id } = useParams<{ id: string }>();
  const { data, error } = useQuery({ queryKey: ['receipt', id], queryFn: () => api.get(`/payments/${id}`) });
  useAutoPrint(!!data);
  if (error) return <p className="p-8 text-center">{errorMessage(error)}</p>;
  if (!data) return <PageLoader />;
  return (
    <>
      <PageSize size={data.receiptFormat} />
      <PrintToolbar format={data.receiptFormat} />
      <Receipt r={data} />
    </>
  );
}
