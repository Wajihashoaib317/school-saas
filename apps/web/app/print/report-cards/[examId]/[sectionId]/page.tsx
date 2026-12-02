'use client';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { PageSize, PrintToolbar, ReportCard, useAutoPrint } from '@/components/print-docs';
import { PageLoader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

/** All report cards of a class, one per A4 page, in roll-number order. */
export default function ReportCardsPrint() {
  const { examId, sectionId } = useParams<{ examId: string; sectionId: string }>();
  const { data, error } = useQuery({
    queryKey: ['report-cards', examId, sectionId],
    queryFn: async () => {
      const sheet = await api.get(`/exams/${examId}/sections/${sectionId}`);
      const cards = [];
      for (const s of sheet.students) cards.push(await api.get(`/exams/${examId}/students/${s.id}/report-card`));
      return cards;
    },
  });
  useAutoPrint(!!data);
  if (error) return <p className="p-8 text-center">{errorMessage(error)}</p>;
  if (!data) return <PageLoader />;
  return (
    <>
      <PageSize size="a4" />
      <style dangerouslySetInnerHTML={{ __html: '.rc-page + .rc-page { break-before: page; }' }} />
      <PrintToolbar format={`${data.length} report cards`} />
      {data.map((r: any) => <div key={r.student.id} className="rc-page border-b border-dashed print:border-0"><ReportCard r={r} /></div>)}
    </>
  );
}
