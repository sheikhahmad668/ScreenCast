'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/utils';
import { Badge, Button, Card, Empty, PageHeader, Skeleton } from '@/components/ui';

const tone = { INFO: 'blue', SUCCESS: 'green', WARNING: 'amber', ERROR: 'red' } as const;

export default function NotificationsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications', 'list'], queryFn: () => api('/notifications?pageSize=100') });
  const read = useMutation({ mutationFn: () => api('/notifications/read-all', { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  return (
    <>
      <PageHeader title="Notifications" description="Arrive in real time in this dashboard. Email delivery needs an email provider (SMTP or similar) to be connected; none is configured in this build." actions={<Button variant="outline" onClick={() => read.mutate()} disabled={!q.data?.unread}>Mark all read</Button>} />
      {q.isLoading ? <Skeleton className="h-48" /> : !q.data?.items.length ? <Card><Empty icon={<Bell className="size-8" />} title="You're all caught up" /></Card> : (
        <Card className="p-0">
          <ul className="divide-y divide-[var(--border)]">
            {q.data.items.map((n: any) => (
              <li key={n.id} className={`flex items-start gap-3 p-4 ${n.readAt ? 'opacity-70' : ''}`}>
                <Badge tone={tone[n.severity as keyof typeof tone]}>{n.severity.toLowerCase()}</Badge>
                <div className="min-w-0 flex-1"><p className="font-medium">{n.title}</p>{n.body && <p className="text-sm text-muted">{n.body}</p>}</div>
                <span className="shrink-0 text-xs text-muted">{fmtDate(n.createdAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
