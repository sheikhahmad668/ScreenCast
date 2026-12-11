'use client';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Link2, Loader2, Radio, Search, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Alert, Badge, Button, Card, CardTitle, Input, Label, PageHeader, Select } from '@/components/ui';
import { ConnectionBadge } from '@/components/status';

const STEPS = ['Video source', 'Select screens', 'Playback', 'Review', 'Start'];
type Mode = 'devices' | 'groups' | 'all' | 'location';

function Wizard() {
  const router = useRouter();
  const sp = useSearchParams();
  const [step, setStep] = useState(0);
  const [url, setUrl] = useState(sp.get('url') ?? '');
  const [report, setReport] = useState<any>(null);
  const [mode, setMode] = useState<Mode>('devices');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [country, setCountry] = useState('');
  const [city, setCity] = useState('');
  const [cfg, setCfg] = useState({ name: '', description: '', startImmediately: true, start: '', end: '', muted: true, volume: 60, startSeconds: 0, loop: false, priority: 50 });
  const [content, setContent] = useState<'video' | 'playlist'>(sp.get('playlistId') ? 'playlist' : 'video');
  const [playlistId, setPlaylistId] = useState(sp.get('playlistId') ?? '');
  const [fallbackUrl, setFallbackUrl] = useState('');
  const [groupIds, setGroupIds] = useState<Set<string>>(new Set());
  const [tagIds, setTagIds] = useState<Set<string>>(new Set());
  const playlists = useQuery({ queryKey: ['playlists'], queryFn: () => api<any[]>('/playlists') });
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api<any[]>('/groups'), enabled: step === 1 });
  const tags = useQuery({ queryKey: ['tags'], queryFn: () => api<any[]>('/tags'), enabled: step === 1 });
  const chosenPlaylist = playlists.data?.find((p) => p.id === playlistId);
  const flip = (set: (f: (s: Set<string>) => Set<string>) => void, id: string) => set((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const [authorized, setAuthorized] = useState(false);
  const [confirmOrgWide, setConfirmOrgWide] = useState(false);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const validate = useMutation({
    mutationFn: (u: string) => api('/videos/validate', { method: 'POST', json: { url: u } }),
    onSuccess: (r) => {
      setReport(r);
      if (r.startSeconds) setCfg((c) => ({ ...c, startSeconds: r.startSeconds }));
      if (r.title) setCfg((c) => (c.name ? c : { ...c, name: r.title.slice(0, 160) }));
    },
  });
  useEffect(() => {
    if (sp.get('url')) validate.mutate(sp.get('url')!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const devices = useQuery({
    queryKey: ['devices', 'picker', search, onlineOnly],
    queryFn: () => api(`/devices?pageSize=50&status=ACTIVE${search ? `&search=${encodeURIComponent(search)}` : ''}${onlineOnly ? '&connection=ONLINE' : ''}`),
    enabled: step === 1 && mode === 'devices',
    placeholderData: keepPreviousData,
  });
  const selection = useMemo(
    () => ({
      deviceIds: mode === 'devices' ? [...selected] : [],
      allDevices: mode === 'all',
      onlineOnly,
      groupIds: mode === 'groups' ? [...groupIds] : [],
      tagIds: mode === 'groups' ? [...tagIds] : [],
      ...(mode === 'location' ? { country: country || undefined, city: city || undefined } : {}),
    }),
    [mode, selected, onlineOnly, country, city, groupIds, tagIds],
  );
  const preview = useQuery({
    queryKey: ['preview', selection],
    queryFn: () => api('/broadcasts/preview-targets', { method: 'POST', json: selection }),
    enabled: step >= 1 && (mode !== 'devices' || selected.size > 0) && (mode !== 'location' || !!(country || city)) && (mode !== 'groups' || groupIds.size + tagIds.size > 0),
  });

  const create = useMutation({
    mutationFn: () =>
      api('/broadcasts', {
        method: 'POST',
        json: {
          name: cfg.name,
          description: cfg.description || undefined,
          ...(content === 'video' ? { url } : { playlistId }),
          fallbackUrl: fallbackUrl.trim() || undefined,
          targets: selection,
          priority: cfg.priority,
          startImmediately: cfg.startImmediately,
          scheduledStartAt: !cfg.startImmediately && cfg.start ? new Date(cfg.start).toISOString() : undefined,
          scheduledEndAt: cfg.end ? new Date(cfg.end).toISOString() : undefined,
          config: { muted: cfg.muted, volume: report?.capabilities?.volume ? cfg.volume : undefined, startSeconds: report?.capabilities?.seek && cfg.startSeconds ? cfg.startSeconds : undefined, loop: cfg.loop },
          contentAuthorized: authorized,
          confirmOrgWide,
        },
      }),
    onSuccess: (b) => router.push(`/broadcasts/${b.id}`),
  });

  const canNext = [
    content === 'video' ? !!report?.broadcastable : !!playlistId,
    (preview.data?.eligible ?? 0) > 0,
    cfg.name.trim().length > 0 && (cfg.startImmediately || !!cfg.start) && (!cfg.end || !cfg.start || cfg.end > cfg.start),
    authorized && (mode !== 'all' || confirmOrgWide),
  ][step];
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <>
      <PageHeader title="New broadcast" description="Screens stream directly from the provider's official player. ScreenCast only sends playback instructions." />
      <ol className="mb-6 flex flex-wrap gap-2" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? 'step' : undefined} className={cn('flex items-center gap-2 rounded-full px-3 py-1.5 text-sm', i === step ? 'bg-brand text-white' : i < step ? 'bg-ok/15 text-ok' : 'surface text-muted')}>
            <span className="grid size-5 place-items-center rounded-full bg-black/10 text-xs font-semibold">{i < step ? <Check className="size-3" /> : i + 1}</span>{s}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="mb-4 flex gap-2" role="radiogroup" aria-label="Content type">
          {([['video', 'Single video'], ['playlist', 'Playlist']] as const).map(([k, l]) => (
            <button key={k} role="radio" aria-checked={content === k} onClick={() => setContent(k)} className={cn('rounded-lg border px-3 py-2 text-sm', content === k ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted')}>{l}</button>
          ))}
        </div>
      )}
      {step === 0 && content === 'playlist' && (
        <Card>
          <CardTitle>Choose a playlist</CardTitle>
          {!playlists.data?.length ? <p className="text-sm text-muted">No playlists yet. <a className="text-brand" href="/playlists">Create one</a> first.</p> : (
            <div className="grid gap-2 sm:grid-cols-2">
              {playlists.data.map((p) => (
                <button key={p.id} onClick={() => { setPlaylistId(p.id); setCfg((c) => (c.name ? c : { ...c, name: p.name })); }} aria-pressed={playlistId === p.id} className={cn('flex items-center gap-3 rounded-lg border p-3 text-left text-sm', playlistId === p.id ? 'border-brand bg-brand/10' : 'border-line')}>
                  {p.cover?.thumbnailUrl && <img src={p.cover.thumbnailUrl} alt="" className="h-12 w-20 rounded object-cover" />}
                  <span className="flex-1"><b>{p.name}</b><br /><span className="text-muted">{p.items} videos{p.loop ? ' · loops' : ''}</span></span>
                </button>
              ))}
            </div>
          )}
        </Card>
      )}
      {step === 0 && content === 'video' && (
        <Card>
          <CardTitle icon={<Link2 className="size-4 text-brand" />}>Paste a video link</CardTitle>
          <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); validate.mutate(url); }}>
            <Input value={url} onChange={(e) => { setUrl(e.target.value); setReport(null); }} placeholder="https://www.youtube.com/watch?v=…" aria-label="Video URL" />
            <Button type="submit" loading={validate.isPending} disabled={!url.trim()}>Validate</Button>
          </form>
          {validate.isError && <div className="mt-4"><Alert>{(validate.error as Error).message}</Alert></div>}
          {report && (
            <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_340px]">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {report.providerLabel && <Badge tone="blue">{report.providerLabel}</Badge>}
                  {report.broadcastable ? <Badge tone="green" dot>Can be broadcast</Badge> : <Badge tone="red" dot>Cannot be broadcast</Badge>}
                  {report.isLive && <Badge tone="red">Live</Badge>}
                </div>
                {report.error && <Alert title={report.error.code.replace(/_/g, ' ').toLowerCase()}>{report.error.message}</Alert>}
                {report.title && <p className="text-lg font-semibold">{report.title}</p>}
                {report.authorName && <p className="text-sm text-muted">by {report.authorName}</p>}
                {report.warnings?.map((w: string) => <Alert key={w} tone="amber">{w}</Alert>)}
                {report.capabilities && (
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {['play', 'pause', 'stop', 'seek', 'volume'].map((k) => <Badge key={k} tone={report.capabilities[k] ? 'green' : 'gray'}>{report.capabilities[k] ? '✓' : '✕'} {k}</Badge>)}
                  </div>
                )}
                {report.limitations?.length > 0 && (
                  <details className="text-sm"><summary className="cursor-pointer font-medium">Provider limitations</summary><ul className="mt-2 list-disc space-y-1 pl-5 text-muted">{report.limitations.map((l: string) => <li key={l}>{l}</li>)}</ul></details>
                )}
              </div>
              {report.broadcastable && report.provider === 'YOUTUBE' && (
                <div className="aspect-video overflow-hidden rounded-lg border border-line bg-black">
                  <iframe title="Preview" className="size-full" src={`https://www.youtube-nocookie.com/embed/${report.videoId}?rel=0`} allow="encrypted-media; picture-in-picture" referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation" />
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {step === 0 && (
        <Card className="mt-4">
          <Label htmlFor="fb" hint="optional">Fallback video</Label>
          <Input id="fb" value={fallbackUrl} onChange={(e) => setFallbackUrl(e.target.value)} placeholder="Shown if the main content fails on a screen (e.g. embedding disabled)" />
          <p className="mt-1 text-xs text-muted">Validated with the same provider rules when the broadcast is created.</p>
        </Card>
      )}

      {step === 1 && (
        <Card>
          <CardTitle>Choose target screens</CardTitle>
          <div className="mb-4 flex flex-wrap gap-2" role="radiogroup">
            {([['devices', 'Individual screens'], ['groups', 'Groups and tags'], ['location', 'By country or city'], ['all', 'All eligible screens']] as [Mode, string][]).map(([m, l]) => (
              <button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={cn('rounded-lg border px-3 py-2 text-sm', mode === m ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted')}>{l}</button>
            ))}
            <label className="ml-auto flex items-center gap-2 text-sm"><input type="checkbox" checked={onlineOnly} onChange={(e) => setOnlineOnly(e.target.checked)} className="accent-brand" />Online screens only</label>
          </div>
          {mode === 'devices' && (
            <>
              <div className="relative mb-3"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" /><Input className="pl-9" placeholder="Search screens (filtered on the server)" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
              <div className="max-h-[420px] overflow-y-auto rounded-lg border border-line">
                {devices.data?.items.length ? devices.data.items.map((d: any) => (
                  <label key={d.id} className="flex cursor-pointer items-center gap-3 border-b border-line px-3 py-2 text-sm last:border-0 hover:bg-black/[.02] dark:hover:bg-white/[.02]">
                    <input type="checkbox" checked={selected.has(d.id)} onChange={() => toggle(d.id)} className="accent-brand" />
                    <span className="font-mono text-xs text-muted">{d.screenCode}</span>
                    <span className="flex-1 font-medium">{d.name}</span>
                    <span className="hidden text-muted sm:inline">{[d.city, d.country].filter(Boolean).join(', ')}</span>
                    <ConnectionBadge connection={d.liveStatus?.connection} />
                  </label>
                )) : <p className="p-6 text-center text-sm text-muted">{devices.isLoading ? 'Loading…' : 'No active screens match.'}</p>}
              </div>
              {devices.data?.total > 50 && <p className="mt-2 text-xs text-muted">Showing 50 of {devices.data.total}. Refine the search to find others, or select by location.</p>}
            </>
          )}
          {mode === 'groups' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <fieldset><legend className="mb-2 text-sm font-medium">Groups <span className="font-normal text-muted">(includes sub-groups)</span></legend>
                <div className="max-h-72 space-y-1 overflow-y-auto">{(groups.data ?? []).map((g) => <label key={g.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={groupIds.has(g.id)} onChange={() => flip(setGroupIds, g.id)} />{g.name}<span className="ml-auto tabular-nums text-muted">{g.totalScreens}</span></label>)}
                  {!groups.data?.length && <p className="text-sm text-muted">No groups yet.</p>}</div>
              </fieldset>
              <fieldset><legend className="mb-2 text-sm font-medium">Tags</legend>
                <div className="max-h-72 space-y-1 overflow-y-auto">{(tags.data ?? []).map((t) => <label key={t.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={tagIds.has(t.id)} onChange={() => flip(setTagIds, t.id)} /><span className="size-2 rounded-full" style={{ background: t.color ?? '#64748b' }} />{t.name}<span className="ml-auto tabular-nums text-muted">{t.screens}</span></label>)}
                  {!tags.data?.length && <p className="text-sm text-muted">No tags yet.</p>}</div>
              </fieldset>
              <p className="text-xs text-muted sm:col-span-2">A screen is included if it is in any selected group or has any selected tag.</p>
            </div>
          )}
          {mode === 'location' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div><Label htmlFor="c">Country</Label><Input id="c" value={country} onChange={(e) => setCountry(e.target.value)} /></div>
              <div><Label htmlFor="ci">City</Label><Input id="ci" value={city} onChange={(e) => setCity(e.target.value)} /></div>
            </div>
          )}
          {mode === 'all' && <Alert tone="amber" title="Organization-wide broadcast">Every active screen in your organization will be targeted. You will confirm this again before starting.</Alert>}
          <div className="mt-4 flex flex-wrap gap-4 text-sm">
            {preview.isFetching ? <Loader2 className="size-4 animate-spin" /> : preview.data && <>
              <span><b className="tabular-nums">{preview.data.eligible}</b> eligible</span>
              <span className="text-ok"><b className="tabular-nums">{preview.data.online}</b> online</span>
              <span className="text-muted"><b className="tabular-nums">{preview.data.offline}</b> offline</span>
            </>}
          </div>
        </Card>
      )}

      {step === 2 && (
        <Card>
          <CardTitle>Playback configuration</CardTitle>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Label htmlFor="n">Broadcast name</Label><Input id="n" value={cfg.name} maxLength={160} onChange={(e) => setCfg({ ...cfg, name: e.target.value })} /></div>
            <div className="sm:col-span-2"><Label htmlFor="d" hint="optional">Description</Label><Input id="d" value={cfg.description} onChange={(e) => setCfg({ ...cfg, description: e.target.value })} /></div>
            <div className="sm:col-span-2 flex gap-2" role="radiogroup">
              {[true, false].map((imm) => (
                <button key={String(imm)} role="radio" aria-checked={cfg.startImmediately === imm} onClick={() => setCfg({ ...cfg, startImmediately: imm })} className={cn('rounded-lg border px-3 py-2 text-sm', cfg.startImmediately === imm ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted')}>{imm ? 'Start immediately' : 'Schedule start'}</button>
              ))}
            </div>
            {!cfg.startImmediately && <div><Label htmlFor="s" hint={tz}>Start time</Label><Input id="s" type="datetime-local" value={cfg.start} onChange={(e) => setCfg({ ...cfg, start: e.target.value })} /></div>}
            <div><Label htmlFor="e" hint={`optional · ${tz}`}>End time</Label><Input id="e" type="datetime-local" value={cfg.end} onChange={(e) => setCfg({ ...cfg, end: e.target.value })} /></div>
            <div><Label htmlFor="p" hint="higher wins conflicts">Priority (0-100)</Label><Input id="p" type="number" min={0} max={100} value={cfg.priority} onChange={(e) => setCfg({ ...cfg, priority: Math.max(0, Math.min(100, Number(e.target.value))) })} /></div>
            {report?.capabilities?.seek && <div><Label htmlFor="ss">Start position (seconds)</Label><Input id="ss" type="number" min={0} value={cfg.startSeconds} onChange={(e) => setCfg({ ...cfg, startSeconds: Math.max(0, Number(e.target.value)) })} /></div>}
            {report?.capabilities?.volume && (
              <div>
                <Label htmlFor="v">Initial volume {cfg.muted ? '(muted)' : cfg.volume}</Label>
                <input id="v" type="range" min={0} max={100} value={cfg.volume} disabled={cfg.muted} onChange={(e) => setCfg({ ...cfg, volume: Number(e.target.value) })} className="w-full accent-brand" />
              </div>
            )}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={cfg.muted} onChange={(e) => setCfg({ ...cfg, muted: e.target.checked })} />Start muted (recommended)</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={cfg.loop} onChange={(e) => setCfg({ ...cfg, loop: e.target.checked })} />Loop until stopped</label>
          </div>
          {!cfg.muted && <div className="mt-4"><Alert tone="amber">Browsers block autoplay with sound unless the display runs in kiosk mode with an autoplay policy, or someone taps the screen once. Screens that block it report an autoplay error.</Alert></div>}
          {content === 'playlist' && <p className="mt-4 text-xs text-muted">Playlists advance automatically on each screen; whether the playlist loops is set on the playlist itself.</p>}
          <p className="mt-2 text-xs text-muted">For a repeating daily or weekly slot, use the <a href="/scheduler" className="text-brand">Broadcast Scheduler</a>.</p>
        </Card>
      )}

      {step === 3 && (
        <Card>
          <CardTitle icon={<ShieldCheck className="size-4 text-brand" />}>Review</CardTitle>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[180px_1fr]">
            <dt className="text-muted">Content</dt><dd>{content === 'video' ? <>{report?.title ?? report?.canonicalUrl} <Badge tone="blue">{report?.providerLabel}</Badge></> : <>Playlist: {chosenPlaylist?.name} ({chosenPlaylist?.items} videos)</>}</dd>
            {fallbackUrl.trim() && <><dt className="text-muted">Fallback</dt><dd className="break-all">{fallbackUrl}</dd></>}
            <dt className="text-muted">Name</dt><dd>{cfg.name}</dd>
            <dt className="text-muted">Target selection</dt><dd>{mode === 'all' ? 'All active screens' : mode === 'location' ? [city, country].filter(Boolean).join(', ') : mode === 'groups' ? `${groupIds.size} group(s), ${tagIds.size} tag(s)` : `${selected.size} selected screen(s)`}{onlineOnly ? ', online only' : ''}</dd>
            <dt className="text-muted">Eligible screens</dt><dd className="tabular-nums">{preview.data?.eligible ?? '…'}</dd>
            <dt className="text-muted">Online now</dt><dd className="tabular-nums text-ok">{preview.data?.online ?? '…'}</dd>
            <dt className="text-muted">Offline</dt><dd className="tabular-nums">{preview.data?.offline ?? '…'} <span className="text-muted">(receive it when they reconnect, if still active)</span></dd>
            <dt className="text-muted">Unsupported</dt><dd className="tabular-nums">{preview.data?.unsupported ?? 0} <span className="text-muted">(screens report incompatibility after loading)</span></dd>
            <dt className="text-muted">Schedule</dt><dd>{cfg.startImmediately ? 'Starts immediately' : `Starts ${new Date(cfg.start).toLocaleString()}`}{cfg.end ? `, ends ${new Date(cfg.end).toLocaleString()}` : ', runs until stopped or finished'} ({tz})</dd>
            <dt className="text-muted">Playback</dt><dd>{cfg.muted ? 'Muted' : `Volume ${cfg.volume}`}{cfg.startSeconds ? `, from ${cfg.startSeconds}s` : ''}{cfg.loop ? ', looping' : ''}, priority {cfg.priority}</dd>
          </dl>
          <div className="mt-5 space-y-3 border-t border-line pt-4">
            <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 accent-brand" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} /><span>I confirm my organization is authorized to display this content on these screens, and that playback will use the provider&apos;s official player with its branding and ads.</span></label>
            {mode === 'all' && <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 accent-brand" checked={confirmOrgWide} onChange={(e) => setConfirmOrgWide(e.target.checked)} /><span className="flex items-center gap-1"><AlertTriangle className="size-4 text-warn" />I understand this targets <b>every</b> active screen in the organization.</span></label>}
          </div>
        </Card>
      )}

      {step === 4 && (
        <Card className="text-center">
          {create.isError ? <Alert title="Broadcast was not created">{(create.error as Error).message}</Alert> : (
            <div className="flex flex-col items-center gap-3 py-8"><Loader2 className="size-10 animate-spin text-brand" /><p className="font-medium">Creating broadcast and sending instructions…</p></div>
          )}
        </Card>
      )}

      <div className="mt-6 flex justify-between">
        <Button variant="outline" onClick={() => setStep((s) => Math.max(0, s - (step === 4 ? 2 : 1)))} disabled={step === 0 || create.isPending}><ChevronLeft className="size-4" />Back</Button>
        {step < 3 && <Button onClick={() => setStep(step + 1)} disabled={!canNext}>Next<ChevronRight className="size-4" /></Button>}
        {step === 3 && <Button onClick={() => { setStep(4); create.mutate(); }} disabled={!canNext}><Radio className="size-4" />{cfg.startImmediately ? 'Start broadcast' : 'Schedule broadcast'}</Button>}
      </div>
    </>
  );
}

export default function NewBroadcastPage() {
  return <Suspense><Wizard /></Suspense>;
}
