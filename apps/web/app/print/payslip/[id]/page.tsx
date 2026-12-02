'use client';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { Payslip, PrintToolbar, useAutoPrint } from '@/components/print-docs';
import { PageLoader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function PayslipPrint() {
  const { id } = useParams<{ id: string }>();
  const { data, error } = useQuery({ queryKey: ['payslip', id], queryFn: () => api.get(`/payslips/${id}`) });
  useAutoPrint(!!data);
  if (error) return <p className="p-8 text-center">{errorMessage(error)}</p>;
  if (!data) return <PageLoader />;
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: '@page { size: A5 landscape; margin: 8mm; }' }} />
      <PrintToolbar format="a5" />
      <Payslip p={data.payslip} school={data.school} period={data.payslip.period} />
    </>
  );
}
