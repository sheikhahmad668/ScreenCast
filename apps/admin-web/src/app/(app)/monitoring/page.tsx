'use client';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, PowerOff } from 'lucide-react';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import { Alert, Badge, Card, CardTitle, PageHeader, Skeleton } from '@/components/ui';

function Meter({ label, value, total, tone }: { label: string; value: number; total: number; tone: string }) {
  const pct = total ? Math.round((value / total) * 100) : 0;
  return (
    <li>
      <div className="flex justify-between text-sm"><span>{label}</span><span className="tabular-nums text-muted">{value.toLocaleString()} · {pct}%</span></div>
      <div className="mt-1 h-1.5 rounded-full bg-slate-500/10"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: tone }} /></div>
    </li>
  );
}

export default function MonitoringPage() {
  const q = useQuery({ queryKey: ['fleet'], queryFn: () => api('/analytics/fleet'), refetchInterval: 15_000 });
  const f = q.data;
  if (q.isError) return <Alert title="Could not load fleet health">{(q.error as Error).message}</Alert>;
  if (q.isLoading || !f) return <Skeleton className="h-96" />;
  const total = f.online + f.offline;
  const cq = f.connectionQuality;
  const hb = f.heartbeatAge;
  return (
    <>
      <PageHeader title="Device Monitoring" description={`Fleet health from live heartbeats. Refreshes every 15 seconds; last update ${timeAgo(f.generatedAt)}.`} />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Card><p className="text-sm text-muted">Online</p><p className="text-2xl font-semibold tabular-nums text-ok">{f.online.toLocaleString()}</p></Card>
        <Card><p className="text-sm text-muted">Offline</p><p className="text-2xl font-semibold tabular-nums">{f.offline.toLocaleString()}</p></Card>
        <Card><p className="text-sm text-muted">Screens reporting an error</p><p className="text-2xl font-semibold tabular-nums text-bad">{f.screensWithErrors.length}{f.screensWithErrors.length === 20 ? '+' : ''}</p></Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card>
          <CardTitle icon={<Activity className="size-4" />}>Connection quality (online screens)</CardTitle>
          <ul className="space-y-3">
            <Meter label="Good (under 150 ms)" value={cq.good ?? 0} total={f.online} tone="#22C55E" />
            <Meter label="Fair" value={cq.fair ?? 0} total={f.online} tone="#F59E0B" />
            <Meter label="Poor" value={cq.poor ?? 0} total={f.online} tone="#EF4444" />
            <Meter label="Not measured yet" value={cq.unknown ?? 0} total={f.online} tone="#64748B" />
          </ul>
        </Card>
        <Card>
          <CardTitle>Last heartbeat (online screens)</CardTitle>
          <ul className="space-y-3">
            <Meter label="Under 1 minute" value={hb.under_1m ?? 0} total={f.online} tone="#22C55E" />
            <Meter label="1 to 2 minutes" value={hb['1_2m'] ?? 0} total={f.online} tone="#F59E0B" />
            <Meter label="Over 2 minutes (will be marked offline)" value={hb.over_2m ?? 0} total={f.online} tone="#EF4444" />
          </ul>
        </Card>
        <Card>
          <CardTitle>Player versions</CardTitle>
          <ul className="space-y-3">{f.playerVersions.map((v: any) => <Meter key={v.version} label={v.version} value={v.screens} total={total} tone="#2563EB" />)}</ul>
        </Card>
        <Card className="xl:col-span-2">
          <CardTitle icon={<AlertTriangle className="size-4 text-bad" />}>Latest screen errors</CardTitle>
          {!f.screensWithErrors.length ? <p className="text-sm text-muted">No screen is reporting an error.</p> : (
            <ul className="divide-y divide-[var(--border)] text-sm">
              {f.screensWithErrors.map((e: any) => (
                <li key={e.deviceId} className="flex flex-wrap items-center gap-2 py-2">
                  <a className="font-mono text-xs text-brand" href={`/screens/${e.deviceId}`}>{e.screenCode}</a><span className="font-medium">{e.name}</span><span className="text-muted">{e.city}</span>
                  <Badge tone="red">{e.code}</Badge><span className="min-w-0 flex-1 truncate text-muted" title={e.message}>{e.message}</span><span className="text-muted">{timeAgo(e.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardTitle icon={<PowerOff className="size-4" />}>Offline for over 24 hours</CardTitle>
          {!f.offlineOver24h.length ? <p className="text-sm text-muted">None.</p> : (
            <ul className="space-y-1.5 text-sm">{f.offlineOver24h.map((e: any) => <li key={e.deviceId} className="flex gap-2"><a className="font-mono text-xs text-brand" href={`/screens/${e.deviceId}`}>{e.screenCode}</a><span className="flex-1 truncate">{e.name}</span><span className="text-muted">{e.since ? timeAgo(e.since) : 'never connected'}</span></li>)}</ul>
          )}
        </Card>
      </div>
    </>
  );
}
