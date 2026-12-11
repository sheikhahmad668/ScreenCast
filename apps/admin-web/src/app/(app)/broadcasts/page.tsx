'use client';
import Link from 'next/link';
import { Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { OctagonX, Plus, Radio } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate } from '@/lib/utils';
import { Badge, Button, Card, Empty, PageHeader, Skeleton } from '@/components/ui';
import { BroadcastBadge } from '@/components/status';

const FILTERS = [['', 'All'], ['live', 'Live'], ['SCHEDULED', 'Scheduled'], ['COMPLETED', 'Completed'], ['STOPPED', 'Stopped'], ['FAILED', 'Failed']];

function List() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const sp = useSearchParams();
  const router = useRouter();
  const status = sp.get('status') ?? '';
  const q = useQuery({ queryKey: ['broadcasts', status], queryFn: () => api(`/broadcasts?pageSize=50${status ? `&status=${status}` : ''}`), refetchInterval: 20_000 });
  const estop = useMutation({ mutationFn: () => api('/broadcasts/emergency-stop', { method: 'POST' }), onSuccess: (r) => { alertMsg(`Emergency stop: ${r.broadcastsStopped} broadcast(s) ended, ${r.screensSignalled} online screen(s) signalled.`); qc.invalidateQueries(); } });
  const alertMsg = (m: string) => window.alert(m);
  return (
    <>
      <PageHeader title="Live Broadcasts" description="Broadcast status is based on device acknowledgements, never assumed."
        actions={<>
          {can('broadcasts:emergency_stop') && <Button variant="danger" loading={estop.isPending} onClick={() => window.confirm('EMERGENCY STOP: end every running broadcast and blank every online screen in this organization?') && estop.mutate()}><OctagonX className="size-4" />Emergency stop</Button>}
          {can('broadcasts:manage') && <Link href="/broadcasts/new"><Button><Plus className="size-4" />New broadcast</Button></Link>}
        </>} />
      <div className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map(([v, l]) => <button key={v} onClick={() => router.replace(v ? `/broadcasts?status=${v}` : '/broadcasts')} className={`rounded-full px-3 py-1 text-sm ${status === v ? 'bg-brand text-white' : 'surface text-muted'}`}>{l}</button>)}
      </div>
      {q.isLoading ? <Skeleton className="h-64" /> : !q.data?.items.length ? <Card><Empty icon={<Radio className="size-8" />} title="No broadcasts here" /></Card> : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted"><tr className="border-b border-line"><th className="px-4 py-2.5 font-medium">Broadcast</th><th className="px-3 font-medium">Provider</th><th className="px-3 font-medium">Status</th><th className="px-3 font-medium">Screens</th><th className="px-3 font-medium">Priority</th><th className="px-3 font-medium">Started / scheduled</th></tr></thead>
            <tbody>
              {q.data.items.map((b: any) => (
                <tr key={b.id} className="border-b border-line last:border-0 hover:bg-black/[.02] dark:hover:bg-white/[.02]">
                  <td className="px-4 py-2.5"><Link href={`/broadcasts/${b.id}`} className="font-medium hover:text-brand">{b.name}</Link><p className="max-w-md truncate text-xs text-muted">{b.videoSource?.title ?? b.videoSource?.canonicalUrl}</p></td>
                  <td className="px-3"><Badge tone="blue">{b.videoSource?.provider}</Badge></td>
                  <td className="px-3"><BroadcastBadge status={b.status} /></td>
                  <td className="px-3 tabular-nums">{b._count.targets}</td>
                  <td className="px-3 tabular-nums">{b.priority}</td>
                  <td className="px-3 text-muted">{fmtDate(b.startedAt ?? b.scheduledStartAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
export default function BroadcastsPage() {
  return <Suspense><List /></Suspense>;
}
