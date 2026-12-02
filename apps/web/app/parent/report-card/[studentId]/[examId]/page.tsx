'use client';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { PageSize, PrintToolbar, ReportCard } from '@/components/print-docs';
import { PageLoader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function ParentReportCard() {
  const { studentId, examId } = useParams<{ studentId: string; examId: string }>();
  const { data, error } = useQuery({ queryKey: ['parent-rc', studentId, examId], queryFn: () => api.get(`/parent/children/${studentId}/report-cards/${examId}`) });
  if (error) return <p className="p-8 text-center">{errorMessage(error)}</p>;
  if (!data) return <PageLoader />;
  return (
    <div className="min-h-screen bg-white text-black [color-scheme:light]">
      <PageSize size="a4" />
      <PrintToolbar format="a4" />
      <ReportCard r={data} />
    </div>
  );
}
