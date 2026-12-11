'use client';
import Link from 'next/link';
import { use, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FastForward, OctagonX, Pause, Play, Square, Trash2, Volume2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, timeAgo } from '@/lib/utils';
import { Alert, Badge, Button, Card, CardTitle, Input, Label, PageHeader, Select, Skeleton } from '@/components/ui';
import { BroadcastBadge, ConnectionBadge, TargetBadge } from '@/components/status';

function Metric({ label, value, tone = '' }: { label: string; value: number | string; tone?: string }) {
  return <div className="surface rounded-xl p-3"><p className="text-xs text-muted">{label}</p><p className={`text-xl font-semibold tabular-nums ${tone}`}>{value}</p></div>;
}

export default function ControlCenter({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useAuth();
  const qc = useQueryClient();
  const [stateFilter, setStateFilter] = useState('');
  const [page, setPage] = useState(1);
  const [seek, setSeek] = useState(0);
  const [vol, setVol] = useState(60);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const b = useQuery({ queryKey: ['broadcast', id], queryFn: () => api(`/broadcasts/${id}`), refetchInterval: 10_000 });
  const targets = useQuery({ queryKey: ['broadcast', id, 'targets', stateFilter, page], queryFn: () => api(`/broadcasts/${id}/targets?pageSize=50&page=${page}${stateFilter ? `&state=${stateFilter}` : ''}`), placeholderData: keepPreviousData, refetchInterval: 10_000 });
  const act = useMutation({
    mutationFn: ({ path, json }: { path: string; json?: unknown }) => api(`/broadcasts/${id}/${path}`, { method: 'POST', json: json ?? {} }),
    onSuccess: (r, v) => { setMsg({ tone: 'green', text: `${v.path.replace('targets/', '')} sent${r?.sent !== undefined ? ` to ${r.sent} online screen(s)` : ''}. Screen states update as devices confirm.` }); setSel(new Set()); qc.invalidateQueries({ queryKey: ['broadcast', id] }); },
    onError: (e: Error) => setMsg({ tone: 'red', text: e.message }),
  });

  if (b.isLoading) return <Skeleton className="h-96" />;
  if (b.isError) return <Alert title="Could not load broadcast">{(b.error as Error).message}</Alert>;
  const x = b.data;
  const s = x.summary;
  const caps = x.videoSource.capabilities ?? {};
  const live = ['ACTIVE', 'PAUSED'].includes(x.status);
  const ctl = can('broadcasts:control');
  const Cap = ({ ok, children }: { ok: boolean; children: React.ReactNode }) => (ok ? <>{children}</> : <span title="Not supported by this provider" className="opacity-50">{children}</span>);

  return (
    <>
      <Link href="/broadcasts" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-[var(--text)]"><ArrowLeft className="size-4" />Broadcasts</Link>
      <PageHeader title={x.name} description={`ID ${x.id}`} actions={<BroadcastBadge status={x.status} />} />
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-6">
            <Metric label="Target screens" value={s.total} />
            <Metric label="Commands delivered" value={s.delivered} tone="text-brand" />
            <Metric label="Confirmed playback" value={s.confirmedPlayback} tone="text-ok" />
            <Metric label="Playing now" value={s.playing} tone="text-ok" />
            <Metric label="Paused" value={s.paused} tone="text-warn" />
            <Metric label="Pending" value={s.pending} />
            <Metric label="Offline" value={s.offline} />
            <Metric label="Failed" value={s.failed} tone="text-bad" />
            <Metric label="Unsupported" value={s.unsupported} tone="text-bad" />
            <Metric label="Completed" value={s.completed} tone="text-indigo" />
            <Metric label="Stopped" value={s.stopped} />
            <Metric label="Removed" value={s.removed} />
          </div>
          <Card className="p-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-4">
              <h2 className="text-sm font-semibold">Target screens</h2>
              <div className="flex gap-2">
                {ctl && live && sel.size > 0 && <Button size="sm" variant="outline" onClick={() => act.mutate({ path: 'targets/remove', json: { deviceIds: [...sel] } })}><Trash2 className="size-4" />Remove {sel.size}</Button>}
                <Select aria-label="Filter by state" value={stateFilter} onChange={(e) => { setStateFilter(e.target.value); setPage(1); }}>
                  <option value="">All states</option>
                  {['PENDING', 'OFFLINE', 'DELIVERED', 'PLAYING', 'PAUSED', 'BUFFERING', 'COMPLETED', 'FAILED', 'UNSUPPORTED', 'STOPPED', 'REMOVED'].map((v) => <option key={v} value={v}>{v.charAt(0) + v.slice(1).toLowerCase()}</option>)}
                </Select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted"><tr className="border-b border-line"><th className="w-8 px-4" /><th className="px-2 py-2 font-medium">Screen</th><th className="px-2 font-medium">Connection</th><th className="px-2 font-medium">State</th><th className="px-2 font-medium">Delivered</th><th className="px-2 font-medium">Playing confirmed</th><th className="px-2 font-medium">Error</th></tr></thead>
                <tbody>
                  {targets.data?.items.map((t: any) => (
                    <tr key={t.id} className="border-b border-line last:border-0">
                      <td className="px-4"><input type="checkbox" aria-label={`Select ${t.device.name}`} className="accent-brand" checked={sel.has(t.deviceId)} onChange={() => setSel((p) => { const n = new Set(p); if (n.has(t.deviceId)) n.delete(t.deviceId); else n.add(t.deviceId); return n; })} /></td>
                      <td className="px-2 py-2"><Link href={`/screens/${t.device.id}`} className="font-medium hover:text-brand">{t.device.name}</Link><p className="text-xs text-muted">SCR-{String(t.device.seq).padStart(8, '0')} · {[t.device.city, t.device.country].filter(Boolean).join(', ')}</p></td>
                      <td className="px-2"><ConnectionBadge connection={t.device.liveStatus?.connection} /></td>
                      <td className="px-2"><TargetBadge state={t.state} /></td>
                      <td className="px-2 text-muted">{t.deliveredAt ? timeAgo(t.deliveredAt) : '—'}</td>
                      <td className="px-2 text-muted">{t.playbackConfirmedAt ? timeAgo(t.playbackConfirmedAt) : '—'}</td>
                      <td className="max-w-[220px] px-2 text-xs text-bad">{t.lastErrorCode ? <span title={t.lastError ?? ''}>{t.lastErrorCode}</span> : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {targets.data && targets.data.total > 50 && (
              <div className="flex justify-end gap-2 p-3 text-sm"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page * 50 >= targets.data.total} onClick={() => setPage(page + 1)}>Next</Button></div>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <Card>
            <CardTitle>Content</CardTitle>
            {x.videoSource.thumbnailUrl && <img src={x.videoSource.thumbnailUrl} alt="" className="mb-3 aspect-video w-full rounded-lg object-cover" />}
            <p className="font-medium">{x.videoSource.title ?? x.videoSource.canonicalUrl}</p>
            <p className="mb-3 text-xs text-muted"><Badge tone="blue">{x.videoSource.provider}</Badge> {x.videoSource.authorName}</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-muted">Started</dt><dd>{fmtDate(x.startedAt)}</dd>
              {x.scheduledStartAt && <><dt className="text-muted">Scheduled</dt><dd>{fmtDate(x.scheduledStartAt)}</dd></>}
              {x.scheduledEndAt && <><dt className="text-muted">Ends</dt><dd>{fmtDate(x.scheduledEndAt)}</dd></>}
              {x.endedAt && <><dt className="text-muted">Ended</dt><dd>{fmtDate(x.endedAt)}</dd></>}
              {x.endReason && <><dt className="text-muted">Reason</dt><dd>{x.endReason}</dd></>}
              <dt className="text-muted">Priority</dt><dd>{x.priority}</dd>
            </dl>
          </Card>
          {ctl && (
            <Card>
              <CardTitle>Controls</CardTitle>
              {!live && x.status !== 'SCHEDULED' ? <p className="text-sm text-muted">This broadcast has ended. Controls are unavailable.</p> : (
                <div className="space-y-3">
                  {x.status === 'SCHEDULED' && <Button className="w-full" onClick={() => act.mutate({ path: 'start' })}><Play className="size-4" />Start now</Button>}
                  {live && (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <Cap ok={caps.play !== false}><Button variant="secondary" className="w-full" disabled={caps.play === false || x.status === 'ACTIVE'} onClick={() => act.mutate({ path: 'play' })}><Play className="size-4" />Resume</Button></Cap>
                        <Cap ok={caps.pause !== false}><Button variant="secondary" className="w-full" disabled={caps.pause === false || x.status === 'PAUSED'} onClick={() => act.mutate({ path: 'pause' })}><Pause className="size-4" />Pause</Button></Cap>
                      </div>
                      <div>
                        <Label htmlFor="seek" hint={caps.seek ? undefined : 'not supported'}>Seek to (seconds)</Label>
                        <div className="flex gap-2"><Input id="seek" type="number" min={0} value={seek} disabled={!caps.seek} onChange={(e) => setSeek(Math.max(0, Number(e.target.value)))} /><Button variant="secondary" disabled={!caps.seek} onClick={() => act.mutate({ path: 'seek', json: { seekSeconds: seek } })}><FastForward className="size-4" /></Button></div>
                      </div>
                      <div>
                        <Label htmlFor="vol" hint={caps.volume ? `${vol}` : 'not supported'}>Volume</Label>
                        <div className="flex items-center gap-2"><input id="vol" type="range" min={0} max={100} value={vol} disabled={!caps.volume} onChange={(e) => setVol(Number(e.target.value))} className="flex-1 accent-brand" /><Button variant="secondary" disabled={!caps.volume} onClick={() => act.mutate({ path: 'volume', json: { volume: vol } })}><Volume2 className="size-4" /></Button></div>
                      </div>
                    </>
                  )}
                  <Button variant="outline" className="w-full" onClick={() => window.confirm('Stop this broadcast on every screen?') && act.mutate({ path: 'stop' })}><Square className="size-4" />{live ? 'End broadcast' : 'Cancel scheduled broadcast'}</Button>
                  {can('broadcasts:emergency_stop') && live && (
                    <Button variant="danger" className="w-full" onClick={() => window.confirm('EMERGENCY STOP for the whole organization?') && api('/broadcasts/emergency-stop', { method: 'POST' }).then(() => qc.invalidateQueries())}><OctagonX className="size-4" />Emergency stop (all)</Button>
                  )}
                  {can('broadcasts:manage') && <AddScreens broadcastId={id} />}
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function AddScreens({ broadcastId }: { broadcastId: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const list = useQuery({ queryKey: ['devices', 'add-picker', search], queryFn: () => api(`/devices?pageSize=20&status=ACTIVE${search ? `&search=${encodeURIComponent(search)}` : ''}`), enabled: open });
  const add = useMutation({
    mutationFn: () => api(`/broadcasts/${broadcastId}/targets/add`, { method: 'POST', json: { deviceIds: [...sel] } }),
    onSuccess: () => { setSel(new Set()); setOpen(false); qc.invalidateQueries({ queryKey: ['broadcasts'] }); },
  });
  if (!open) return <Button variant="secondary" className="w-full" onClick={() => setOpen(true)}>Add screens…</Button>;
  return (
    <div className="space-y-2 rounded-lg border border-line p-2">
      <Input aria-label="Search screens to add" placeholder="Search screens" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="max-h-48 overflow-y-auto text-sm">
        {(list.data?.items ?? []).map((d: any) => (
          <label key={d.id} className="flex items-center gap-2 py-1"><input type="checkbox" className="accent-brand" checked={sel.has(d.id)} onChange={() => setSel((s) => { const n = new Set(s); if (n.has(d.id)) n.delete(d.id); else n.add(d.id); return n; })} /><span className="font-mono text-xs text-muted">{d.screenCode}</span><span className="truncate">{d.name}</span></label>
        ))}
      </div>
      {add.isError && <p className="text-xs text-bad">{(add.error as Error).message}</p>}
      <div className="flex gap-2"><Button size="sm" disabled={!sel.size} loading={add.isPending} onClick={() => add.mutate()}>Add {sel.size || ''}</Button><Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
    </div>
  );
}
