'use client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, EmptyState, PageHeader, PageLoader, Table, Td, Th } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';

export default function AuditPage() {
  const [page, setPage] = useState(1);
  const { data, isLoading } = useQuery({ queryKey: ['audit', page], queryFn: () => api.get(`/audit-logs?page=${page}`), placeholderData: keepPreviousData });
  if (isLoading) return <PageLoader />;
  return (
    <>
      <PageHeader title="Audit log" description="Every sign-in and change in this school, newest first. Entries cannot be edited or deleted." />
      <Card>
        {!data?.length ? <EmptyState title="No entries" /> : (
          <Table>
            <thead><tr><Th>When</Th><Th>Who</Th><Th>Action</Th><Th>Record</Th><Th>IP</Th></tr></thead>
            <tbody>
              {data.map((a: any) => (
                <tr key={a.id}>
                  <Td className="whitespace-nowrap text-fg-muted">{fmtDateTime(a.at)}</Td>
                  <Td>{a.actorName ?? <Badge>{a.actorType}</Badge>}</Td>
                  <Td className="font-mono text-xs">{a.action}</Td>
                  <Td className="text-xs text-fg-muted">{a.entity}{a.entityId ? ` · ${String(a.entityId).slice(0, 8)}` : ''}</Td>
                  <Td className="font-mono text-xs text-fg-muted">{a.ip ?? '—'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <div className="flex justify-end gap-2 p-3">
          <Button size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /> Newer</Button>
          <Button size="sm" variant="secondary" disabled={(data?.length ?? 0) < 50} onClick={() => setPage(page + 1)}>Older <ChevronRight className="h-4 w-4" /></Button>
        </div>
      </Card>
    </>
  );
}
