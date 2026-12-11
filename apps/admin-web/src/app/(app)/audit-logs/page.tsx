'use client';
import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/utils';
import { Button, Card, PageHeader, Skeleton } from '@/components/ui';

export default function AuditPage() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['audit', page], queryFn: () => api(`/audit-logs?pageSize=50&page=${page}`), placeholderData: keepPreviousData });
  return (
    <>
      <PageHeader title="Audit Logs" description="Append-only record of security-relevant and administrative actions." />
      {q.isLoading ? <Skeleton className="h-64" /> : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted"><tr className="border-b border-line"><th className="px-4 py-2.5 font-medium">Time</th><th className="px-3 font-medium">Actor</th><th className="px-3 font-medium">Action</th><th className="px-3 font-medium">Resource</th><th className="px-3 font-medium">IP</th></tr></thead>
            <tbody>
              {q.data?.items.map((a: any) => (
                <tr key={a.id} className="border-b border-line last:border-0">
                  <td className="whitespace-nowrap px-4 py-2 text-muted">{fmtDate(a.createdAt)}</td>
                  <td className="px-3">{a.actorLabel ?? a.actorType.toLowerCase()}</td>
                  <td className="px-3"><code className="rounded bg-slate-500/10 px-1.5 py-0.5 text-xs">{a.action}</code></td>
                  <td className="px-3 text-xs text-muted">{a.resourceType} {a.resourceId?.slice(0, 8)}</td>
                  <td className="px-3 text-xs text-muted">{a.ip ?? ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex justify-end gap-2 p-3"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={!q.data || page * 50 >= q.data.total} onClick={() => setPage(page + 1)}>Next</Button></div>
        </Card>
      )}
    </>
  );
}
