'use client';
import Link from 'next/link';
import { use, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pause, Play, Power, ShieldOff, Square, Volume2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, timeAgo } from '@/lib/utils';
import { Alert, Badge, Button, Card, CardTitle, Input, Label, PageHeader, Skeleton } from '@/components/ui';
import { ConnectionBadge, PlaybackBadge, TargetBadge } from '@/components/status';

export default function ScreenDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { can } = useAuth();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['devices', id], queryFn: () => api(`/devices/${id}`), refetchInterval: 15_000 });
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [volume, setVolume] = useState(50);
  const [loc, setLoc] = useState<{ country: string; city: string; locationLabel: string; latitude: string; longitude: string } | null>(null);
  const done = (text: string) => { setMsg({ tone: 'green', text }); qc.invalidateQueries({ queryKey: ['devices'] }); };
  const fail = (e: Error) => setMsg({ tone: 'red', text: e.message });
  const control = useMutation({ mutationFn: (body: any) => api(`/devices/${id}/control`, { method: 'POST', json: body }), onSuccess: (_r, b) => done(`${b.action} sent. The status below updates when the screen confirms.`), onError: fail });
  const update = useMutation({ mutationFn: (body: any) => api(`/devices/${id}`, { method: 'PATCH', json: body }), onSuccess: () => { setName(null); done('Saved.'); }, onError: fail });
  const revoke = useMutation({ mutationFn: () => api(`/devices/${id}/revoke`, { method: 'POST' }), onSuccess: () => done('Access revoked. The screen was told to forget its credential and was disconnected.'), onError: fail });

  if (q.isLoading) return <Skeleton className="h-96" />;
  if (q.isError) return <Alert title="Could not load screen">{(q.error as Error).message}</Alert>;
  const d = q.data;
  const ls = d.liveStatus ?? {};
  const online = ls.connection === 'ONLINE';
  const active = d.status === 'ACTIVE';

  return (
    <>
      <Link href="/screens" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-[var(--text)]"><ArrowLeft className="size-4" />All screens</Link>
      <PageHeader title={d.name} description={`${d.screenCode} · ${[d.locationLabel, d.city, d.country].filter(Boolean).join(', ') || 'No location set'}`} actions={<><ConnectionBadge connection={ls.connection} /><PlaybackBadge state={ls.playbackState} />{!active && <Badge tone="amber">{d.status.toLowerCase()}</Badge>}</>} />
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardTitle>Now on this screen</CardTitle>
          {d.currentTarget ? (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-3 text-sm">
              <div><Link href={`/broadcasts/${d.currentTarget.broadcast.id}`} className="font-medium text-brand">{d.currentTarget.broadcast.name}</Link><p className="text-xs text-muted">{d.currentTarget.broadcast.videoSource.title ?? d.currentTarget.broadcast.videoSource.provider}</p></div>
              <TargetBadge state={d.currentTarget.state} />
            </div>
          ) : <p className="mb-4 text-sm text-muted">No broadcast is assigned. The screen shows its waiting screen.</p>}
          {(ls.playlistIndex !== null && ls.playlistIndex !== undefined) || ls.fallbackActive ? (
            <p className="mb-3 flex gap-2 text-sm">{ls.playlistIndex !== null && ls.playlistIndex !== undefined && <Badge tone="indigo">Playlist item {ls.playlistIndex + 1}</Badge>}{ls.fallbackActive && <Badge tone="amber">Showing fallback content</Badge>}</p>
          ) : null}
          {ls.playbackState === 'ERROR' && ls.lastError && <div className="mb-4"><Alert title={`Player error: ${ls.lastErrorCode}`}>{ls.lastError}</Alert></div>}
          {can('broadcasts:control') && active && (
            <>
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">Individual screen control {online ? '' : '(screen offline: commands are not queued)'}</p>
              <div className="flex flex-wrap items-end gap-2">
                <Button size="sm" variant="secondary" disabled={!online} loading={control.isPending && control.variables?.action === 'PLAY'} onClick={() => control.mutate({ action: 'PLAY' })}><Play className="size-4" />Play</Button>
                <Button size="sm" variant="secondary" disabled={!online} onClick={() => control.mutate({ action: 'PAUSE' })}><Pause className="size-4" />Pause</Button>
                <Button size="sm" variant="secondary" disabled={!online} onClick={() => control.mutate({ action: 'STOP' })}><Square className="size-4" />Stop</Button>
                <div className="flex items-end gap-2">
                  <div><Label htmlFor="vol">Volume {volume}</Label><input id="vol" type="range" min={0} max={100} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="w-32 accent-brand" /></div>
                  <Button size="sm" variant="secondary" disabled={!online} onClick={() => control.mutate({ action: 'SET_VOLUME', volume })}><Volume2 className="size-4" />Set</Button>
                </div>
              </div>
            </>
          )}
        </Card>
        <Card>
          <CardTitle>Device details</CardTitle>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            {[
              ['Screen ID', d.screenCode], ['Internal UUID', <span key="u" className="break-all font-mono text-xs">{d.id}</span>], ['Device type', d.deviceType], ['Operating system', d.os], ['Player version', d.playerVersion], ['Resolution', d.resolution], ['Orientation', d.orientation],
              ['Connection quality', ls.connectionQuality ? `${ls.connectionQuality} (${ls.rttMs} ms)` : null], ['Last heartbeat', timeAgo(ls.lastHeartbeatAt)], ['Last connected', fmtDate(ls.lastConnectedAt)], ['Registered', fmtDate(d.createdAt)], ['Enrollment', d.enrollmentMethod?.toLowerCase().replace('_', ' ')],
            ].map(([k, v]) => (<div key={String(k)} className="contents"><dt className="text-muted">{k}</dt><dd>{v || '—'}</dd></div>))}
          </dl>
        </Card>
        <Card className="lg:col-span-2">
          <CardTitle>Recent playback reports from the device</CardTitle>
          {d.recentEvents.length ? (
            <ul className="divide-y divide-[var(--border)] text-sm">
              {d.recentEvents.map((e: any) => (
                <li key={e.id} className="flex items-center justify-between gap-2 py-2"><span className="flex items-center gap-2"><PlaybackBadge state={e.state} />{e.errorCode && <span className="text-xs text-bad">{e.errorCode}: {e.errorMessage}</span>}</span><span className="text-xs text-muted">{fmtDate(e.occurredAt)}</span></li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">No reports yet.</p>}
        </Card>
        {can('devices:manage') && (
          <Card>
            <CardTitle>Manage</CardTitle>
            <div className="space-y-4">
              <form onSubmit={(e) => { e.preventDefault(); if (name) update.mutate({ name }); }}>
                <Label htmlFor="rename">Rename</Label>
                <div className="flex gap-2"><Input id="rename" value={name ?? d.name} onChange={(e) => setName(e.target.value)} disabled={!active && d.status === 'REVOKED'} /><Button type="submit" variant="secondary" disabled={!name || name === d.name}>Save</Button></div>
              </form>
              <form className="space-y-2" onSubmit={(e) => {
                e.preventDefault();
                if (!loc) return;
                const num = (v: string) => (v.trim() === '' ? null : Number(v));
                update.mutate({ country: loc.country || null, city: loc.city || null, locationLabel: loc.locationLabel || null, latitude: num(loc.latitude), longitude: num(loc.longitude) });
                setLoc(null);
              }}>
                <Label hint="entered by an administrator">Location</Label>
                {(() => {
                  const v = loc ?? { country: d.country ?? '', city: d.city ?? '', locationLabel: d.locationLabel ?? '', latitude: d.latitude?.toString() ?? '', longitude: d.longitude?.toString() ?? '' };
                  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setLoc({ ...v, [k]: e.target.value });
                  const badCoord = (v.latitude !== '' && (isNaN(+v.latitude) || Math.abs(+v.latitude) > 90)) || (v.longitude !== '' && (isNaN(+v.longitude) || Math.abs(+v.longitude) > 180)) || (v.latitude === '') !== (v.longitude === '');
                  return (
                    <>
                      <div className="grid grid-cols-2 gap-2"><Input aria-label="Country" placeholder="Country" value={v.country} onChange={set('country')} /><Input aria-label="City" placeholder="City" value={v.city} onChange={set('city')} /></div>
                      <Input aria-label="Venue or label" placeholder="Venue, floor, room" value={v.locationLabel} onChange={set('locationLabel')} />
                      <div className="grid grid-cols-2 gap-2"><Input aria-label="Latitude" placeholder="Latitude" inputMode="decimal" value={v.latitude} onChange={set('latitude')} /><Input aria-label="Longitude" placeholder="Longitude" inputMode="decimal" value={v.longitude} onChange={set('longitude')} /></div>
                      {badCoord && <p className="text-xs text-bad">Enter both coordinates: latitude −90 to 90, longitude −180 to 180.</p>}
                      <Button type="submit" variant="secondary" size="sm" disabled={!loc || badCoord}>Save location</Button>
                    </>
                  );
                })()}
              </form>
              {d.status !== 'REVOKED' && (
                <Button variant="outline" className="w-full" onClick={() => update.mutate({ status: active ? 'DEACTIVATED' : 'ACTIVE' })}><Power className="size-4" />{active ? 'Deactivate (keeps pairing)' : 'Reactivate'}</Button>
              )}
              {can('devices:revoke') && d.status !== 'REVOKED' && (
                <Button variant="danger" className="w-full" loading={revoke.isPending} onClick={() => { if (window.confirm(`Revoke access for ${d.screenCode}? The screen must be paired again to reconnect.`)) revoke.mutate(); }}><ShieldOff className="size-4" />Revoke access</Button>
              )}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
