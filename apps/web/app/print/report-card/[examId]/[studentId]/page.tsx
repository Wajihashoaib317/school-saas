'use client';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { PageSize, PrintToolbar, ReportCard, useAutoPrint } from '@/components/print-docs';
import { PageLoader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function ReportCardPrint() {
  const { examId, studentId } = useParams<{ examId: string; studentId: string }>();
  const { data, error } = useQuery({ queryKey: ['report-card', examId, studentId], queryFn: () => api.get(`/exams/${examId}/students/${studentId}/report-card`) });
  useAutoPrint(!!data);
  if (error) return <p className="p-8 text-center">{errorMessage(error)}</p>;
  if (!data) return <PageLoader />;
  return (
    <>
      <PageSize size="a4" />
      <PrintToolbar format="a4" />
      <ReportCard r={data} />
    </>
  );
}
