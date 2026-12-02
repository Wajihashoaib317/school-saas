'use client';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { Payslip, PrintToolbar, useAutoPrint } from '@/components/print-docs';
import { PageLoader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

/** Every payslip of a payroll run, one per A5 page. */
export default function PayrollPrint() {
  const { id } = useParams<{ id: string }>();
  const { data, error } = useQuery({ queryKey: ['payroll', id], queryFn: () => api.get(`/payroll-runs/${id}`) });
  useAutoPrint(!!data);
  if (error) return <p className="p-8 text-center">{errorMessage(error)}</p>;
  if (!data) return <PageLoader />;
  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: '@page { size: A5 landscape; margin: 8mm; } .slip-page + .slip-page { break-before: page; }' }} />
      <PrintToolbar format={`${data.payslips.length} payslips`} />
      {data.payslips.map((p: any) => (
        <div key={p.id} className="slip-page border-b border-dashed print:border-0">
          <Payslip p={{ ...p, status: data.run.status, paidOn: data.run.paidOn }} school={data.school} period={data.run.period} />
        </div>
      ))}
    </>
  );
}
