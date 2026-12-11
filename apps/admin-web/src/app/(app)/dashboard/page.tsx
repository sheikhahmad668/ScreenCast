'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, AlertTriangle, CalendarClock, CheckCircle2, Clock, Layers, MonitorPlay, MonitorSmartphone, PauseCircle, PlayCircle, Radio, Server, Wifi, WifiOff, Zap, MapPin } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, pct, timeAgo } from '@/lib/utils';
import { Badge, Button, Card, CardTitle, Empty, Input, PageHeader, Skeleton } from '@/components/ui';
import { BroadcastBadge, ConnectionBadge } from '@/components/status';
import { StatusDonut, TrendArea } from '@/components/charts';

function Stat({ label, value, icon: Icon, tone, href }: { label: string; value: number | string | undefined; icon: typeof Wifi; tone: string; href?: string }) {
  const body = (
    <Card className="group flex items-center gap-4 p-4 transition hover:-translate-y-0.5 hover:shadow-md">
      <div className={`grid size-11 place-items-center rounded-xl ${tone}`}><Icon className="size-5" aria-hidden /></div>
      <div className="min-w-0">
        <p className="truncate text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
        {value === undefined ? <Skeleton className="mt-1 h-7 w-12" /> : <p className="text-2xl font-semibold tabular-nums">{value}</p>}
      </div>
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export default function Dashboard() {
  const { can } = useAuth();
  const router = useRouter();
  const [quickUrl, setQuickUrl] = useState('');
  const q = useQuery({ queryKey: ['analytics'], queryFn: () => api('/analytics'), refetchInterval: 30_000 });
  const health = useQuery({ queryKey: ['health'], queryFn: () => api('/system/health/details'), refetchInterval: 30_000 });
  const providers = useQuery({ queryKey: ['providers'], queryFn: () => api('/videos/providers') });
  const locations = useQuery({ queryKey: ['devices', 'locations'], queryFn: () => api('/devices/locations') });
  const d = q.data;
  const s = d?.screens;

  const donut = s ? [
    { name: 'Playing', value: s.playing },
    { name: 'Ready', value: s.ready },
    { name: 'Paused', value: s.paused },
    { name: 'Buffering', value: s.buffering },
    { name: 'Error', value: s.error },
    { name: 'Offline', value: s.offline },
  ] : [];
  const trend = (d?.connectionTrend24h ?? []).map((r: any) => ({ label: new Date(r.hour).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), value: r.devices }));

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Live operational view. Every figure comes from your registered screens and their reports."
        actions={can('devices:manage') && <Link href="/screens/pair"><Button variant="secondary"><MonitorSmartphone className="size-4" />Pair a screen</Button></Link>}
      />
      {q.isError && <p className="mb-4 text-sm text-bad">Could not load dashboard data: {(q.error as Error).message}</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6">
        <Stat label="Total screens" value={s?.total} icon={MonitorPlay} tone="bg-brand/12 text-brand" href="/screens" />
        <Stat label="Online" value={s?.online} icon={Wifi} tone="bg-ok/12 text-ok" href="/screens?connection=ONLINE" />
        <Stat label="Offline" value={s?.offline} icon={WifiOff} tone="bg-slate-500/12 text-muted" href="/screens?connection=OFFLINE" />
        <Stat label="Playing" value={s?.playing} icon={PlayCircle} tone="bg-ok/12 text-ok" />
        <Stat label="Paused" value={s?.paused} icon={PauseCircle} tone="bg-warn/12 text-warn" />
        <Stat label="Errors" value={s?.error} icon={AlertTriangle} tone="bg-bad/12 text-bad" />
        <Stat label="Ready" value={s?.ready} icon={CheckCircle2} tone="bg-brand/12 text-brand" />
        <Stat label="Buffering" value={s?.buffering} icon={Clock} tone="bg-cyan/12 text-cyan" />
        <Stat label="Active broadcasts" value={d?.broadcasts.active} icon={Radio} tone="bg-indigo/12 text-indigo" href="/broadcasts?status=live" />
        <Stat label="Scheduled" value={d?.broadcasts.scheduled} icon={CalendarClock} tone="bg-indigo/12 text-indigo" />
        <Stat label="Screen groups" value={d?.groups} icon={Layers} tone="bg-slate-500/12 text-muted" />
        <Stat label="Avg command latency" value={d ? (d.commandLatency24h.averageMs === null ? '—' : `${Math.round(d.commandLatency24h.averageMs)} ms`) : undefined} icon={Zap} tone="bg-cyan/12 text-cyan" />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardTitle icon={<Activity className="size-4 text-brand" />}>Screen status</CardTitle>
          {s ? <StatusDonut data={donut} /> : <Skeleton className="h-44" />}
        </Card>
        <Card className="lg:col-span-2">
          <CardTitle icon={<Wifi className="size-4 text-brand" />}>Screens online, last 24 hours</CardTitle>
          {trend.length > 1 ? <TrendArea data={trend} /> : <Empty title="Not enough history yet">The trend fills in as paired screens send heartbeats (one sample per screen every 5 minutes).</Empty>}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardTitle icon={<Zap className="size-4 text-brand" />}>Quick broadcast</CardTitle>
          {can('broadcasts:manage') ? (
            <form onSubmit={(e) => { e.preventDefault(); router.push(`/broadcasts/new?url=${encodeURIComponent(quickUrl)}`); }} className="space-y-3">
              <Input placeholder="Paste a YouTube video link" value={quickUrl} onChange={(e) => setQuickUrl(e.target.value)} aria-label="Video URL" />
              <Button type="submit" className="w-full" disabled={!quickUrl.trim()}>Continue to broadcast wizard</Button>
            </form>
          ) : <p className="text-sm text-muted">Your role cannot create broadcasts.</p>}
          <div className="mt-5 border-t border-line pt-4">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Broadcast delivery, last 7 days</p>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-muted">Command delivered</dt><dd className="text-lg font-semibold">{pct(d?.delivery7d.deliveryRate)}</dd></div>
              <div><dt className="text-muted">Playback confirmed</dt><dd className="text-lg font-semibold">{pct(d?.delivery7d.confirmedPlaybackRate)}</dd></div>
            </dl>
            <p className="mt-2 text-xs text-muted">Based on {d?.delivery7d.targets ?? 0} screen assignments. Confirmed means the screen&apos;s player reported it was playing.</p>
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <CardTitle icon={<Radio className="size-4 text-brand" />} action={<Link href="/broadcasts" className="text-sm text-brand">View all</Link>}>Recent broadcasts</CardTitle>
          {d?.recentBroadcasts.length ? (
            <div className="-mx-5 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted">
                  <tr><th className="px-5 py-2 font-medium">Broadcast</th><th className="px-2 py-2 font-medium">Status</th><th className="px-2 py-2 font-medium">Screens</th><th className="px-5 py-2 font-medium">Created</th></tr>
                </thead>
                <tbody>
                  {d.recentBroadcasts.map((b: any) => (
                    <tr key={b.id} className="border-t border-line hover:bg-black/[.02] dark:hover:bg-white/[.02]">
                      <td className="px-5 py-2.5"><Link href={`/broadcasts/${b.id}`} className="font-medium hover:text-brand">{b.name}</Link><p className="truncate text-xs text-muted">{b.videoSource?.title ?? b.videoSource?.provider}</p></td>
                      <td className="px-2"><BroadcastBadge status={b.status} /></td>
                      <td className="px-2 tabular-nums">{b._count.targets}</td>
                      <td className="px-5 text-muted">{timeAgo(b.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <Empty icon={<Radio className="size-8" />} title="No broadcasts yet">Pair a screen, then paste a video link to start your first broadcast.</Empty>}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardTitle icon={<MonitorPlay className="size-4 text-brand" />}>Recently registered screens</CardTitle>
          {d?.recentDevices.length ? (
            <ul className="space-y-3">
              {d.recentDevices.map((x: any) => (
                <li key={x.id} className="flex items-center justify-between gap-2 text-sm">
                  <Link href={`/screens/${x.id}`} className="min-w-0"><p className="truncate font-medium">{x.name}</p><p className="text-xs text-muted">{x.screenCode} · {[x.city, x.country].filter(Boolean).join(', ') || 'No location'}</p></Link>
                  <ConnectionBadge connection={x.connection} />
                </li>
              ))}
            </ul>
          ) : <Empty title="No screens yet">Open <code>/player</code> on a display to get a pairing code.</Empty>}
        </Card>
        <Card>
          <CardTitle icon={<MapPin className="size-4 text-brand" />}>Screen locations</CardTitle>
          {locations.data?.length ? (
            <ul className="space-y-2 text-sm">
              {locations.data.slice(0, 8).map((l: any) => (
                <li key={`${l.country}-${l.city}`} className="flex justify-between"><span>{[l.city, l.country].filter(Boolean).join(', ') || 'Location not set'}</span><span className="tabular-nums text-muted">{l.count}</span></li>
              ))}
            </ul>
          ) : <Empty title="No locations">Locations come only from what administrators enter when pairing.</Empty>}
          <p className="mt-3 text-xs text-muted">See every located screen on the <a className="text-brand" href="/map">Global Screen Map</a>.</p>
        </Card>
        <Card>
          <CardTitle icon={<Server className="size-4 text-brand" />}>System health</CardTitle>
          {health.data ? (
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-muted">Database</dt><dd><Badge tone={health.data.database === 'up' ? 'green' : 'red'} dot>{health.data.database} · {health.data.dbMs} ms</Badge></dd></div>
              <div className="flex justify-between"><dt className="text-muted">Redis (realtime fan-out)</dt><dd><Badge tone={health.data.redis === 'up' ? 'green' : health.data.redis === 'down' ? 'red' : 'gray'} dot>{health.data.redis.replace('_', ' ')}</Badge></dd></div>
              <div className="flex justify-between"><dt className="text-muted">Screens connected to this API node</dt><dd className="tabular-nums">{health.data.realtime.deviceSocketsOnThisInstance}</dd></div>
              <div className="flex justify-between"><dt className="text-muted">API uptime</dt><dd className="tabular-nums">{Math.round(health.data.uptimeSeconds / 60)} min</dd></div>
            </dl>
          ) : <Skeleton className="h-24" />}
          <p className="mb-2 mt-4 text-xs font-medium uppercase tracking-wide text-muted">Video providers</p>
          <ul className="flex flex-wrap gap-1.5">
            {providers.data?.map((p: any) => (
              <li key={p.provider}><Badge tone={p.status === 'available' ? 'green' : p.status === 'restricted' ? 'red' : 'gray'}>{p.label}{p.status !== 'available' ? ` · ${p.status}` : ''}</Badge></li>
            ))}
          </ul>
        </Card>
      </div>

      <Card className="mt-4">
        <CardTitle icon={<Clock className="size-4 text-brand" />} action={can('audit:read') && <Link href="/audit-logs" className="text-sm text-brand">Audit log</Link>}>Recent administrative activity</CardTitle>
        {d?.recentActivity.length ? (
          <ul className="divide-y divide-[var(--border)] text-sm">
            {d.recentActivity.map((a: any) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span><code className="rounded bg-slate-500/10 px-1.5 py-0.5 text-xs">{a.action}</code> <span className="text-muted">by {a.actorLabel ?? a.actorType.toLowerCase()}</span></span>
                <span className="text-xs text-muted" title={fmtDate(a.createdAt)}>{timeAgo(a.createdAt)}</span>
              </li>
            ))}
          </ul>
        ) : <Empty title="No activity yet" />}
      </Card>
      {d && <p className="mt-4 text-xs text-muted">{d.note}</p>}
    </>
  );
}
