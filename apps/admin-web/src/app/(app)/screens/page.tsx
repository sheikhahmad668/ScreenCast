'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Download, LayoutGrid, Monitor, Plus, Search, Table2, ArrowUpDown } from 'lucide-react';
import { api, getAccessToken } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { timeAgo } from '@/lib/utils';
import { useAction } from '@/lib/mutate';
import { Alert } from '@/components/ui';
import { Badge, Button, Card, Empty, Input, PageHeader, Select, Skeleton } from '@/components/ui';
import { ConnectionBadge, PlaybackBadge } from '@/components/status';

function ScreensInner() {
  const { can } = useAuth();
  const router = useRouter();
  const sp = useSearchParams();
  const [view, setView] = useState<'table' | 'cards'>('table');
  const [search, setSearch] = useState(sp.get('search') ?? '');
  const params = new URLSearchParams(sp.toString());
  const page = Number(params.get('page') ?? 1);
  params.set('pageSize', '25');
  const setParam = (k: string, v: string | null) => {
    const n = new URLSearchParams(sp.toString());
    if (v) n.set(k, v);
    else n.delete(k);
    if (k !== 'page') n.delete('page');
    router.replace(`/screens?${n.toString()}`);
  };
  useEffect(() => {
    const t = setTimeout(() => { if (search !== (sp.get('search') ?? '')) setParam('search', search || null); }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState({ action: 'ADD_TO_GROUP', groupId: '', tagId: '' });
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api('/groups') });
  const tags = useQuery({ queryKey: ['tags'], queryFn: () => api('/tags') });
  const runBulk = useAction(
    () => api('/devices/bulk', { method: 'POST', json: { action: bulk.action, deviceIds: [...sel], groupId: bulk.groupId || undefined, tagId: bulk.tagId || undefined } }),
    [['devices'], ['groups'], ['tags']],
    () => setSel(new Set()),
  );
  const needsGroup = bulk.action === 'ADD_TO_GROUP' || bulk.action === 'REMOVE_FROM_GROUP';
  const needsTag = bulk.action === 'ADD_TAG' || bulk.action === 'REMOVE_TAG';
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const q = useQuery({ queryKey: ['devices', params.toString()], queryFn: () => api(`/devices?${params.toString()}`), placeholderData: keepPreviousData });
  const totalPages = q.data ? Math.max(1, Math.ceil(q.data.total / q.data.pageSize)) : 1;
  const sort = (field: string) => {
    const cur = sp.get('sort');
    const order = cur === field && sp.get('order') !== 'desc' ? 'desc' : 'asc';
    const n = new URLSearchParams(sp.toString());
    n.set('sort', field);
    n.set('order', order);
    router.replace(`/screens?${n.toString()}`);
  };
  const exportCsv = async () => {
    const r = await fetch(`/api/v1/devices/export.csv?${sp.toString()}`, { headers: { authorization: `Bearer ${getAccessToken()}` } });
    const url = URL.createObjectURL(await r.blob());
    Object.assign(document.createElement('a'), { href: url, download: 'screens.csv' }).click();
    URL.revokeObjectURL(url);
  };
  const Th = ({ f, children }: { f?: string; children: React.ReactNode }) => (
    <th className="px-3 py-2.5 font-medium">{f ? <button onClick={() => sort(f)} className="inline-flex items-center gap-1 hover:text-[var(--text)]">{children}<ArrowUpDown className="size-3" /></button> : children}</th>
  );

  return (
    <>
      <PageHeader
        title="All Screens"
        description={q.data ? `${q.data.total} screen${q.data.total === 1 ? '' : 's'} match your filters.` : 'Registered display devices in your organization.'}
        actions={<>
          <Button variant="outline" onClick={exportCsv}><Download className="size-4" />Export CSV</Button>
          {can('devices:manage') && <Link href="/screens/pair"><Button><Plus className="size-4" />Pair screen</Button></Link>}
        </>}
      />
      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input className="pl-9" placeholder="Search name, city, country or SCR-00000001" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search screens" />
        </div>
        <Select aria-label="Connection" value={sp.get('connection') ?? ''} onChange={(e) => setParam('connection', e.target.value || null)}>
          <option value="">Any connection</option><option value="ONLINE">Online</option><option value="OFFLINE">Offline</option>
        </Select>
        <Select aria-label="Playback state" value={sp.get('playbackState') ?? ''} onChange={(e) => setParam('playbackState', e.target.value || null)}>
          <option value="">Any playback</option>
          {['PLAYING', 'PAUSED', 'BUFFERING', 'READY', 'IDLE', 'ERROR'].map((s) => <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</option>)}
        </Select>
        <Select aria-label="Status" value={sp.get('status') ?? ''} onChange={(e) => setParam('status', e.target.value || null)}>
          <option value="">Active and deactivated</option><option value="ACTIVE">Active</option><option value="DEACTIVATED">Deactivated</option><option value="REVOKED">Revoked</option>
        </Select>
        <Select aria-label="Group" value={sp.get('groupId') ?? ''} onChange={(e) => setParam('groupId', e.target.value || null)}>
          <option value="">Any group</option>
          {(groups.data ?? []).map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
        <Select aria-label="Tag" value={sp.get('tagId') ?? ''} onChange={(e) => setParam('tagId', e.target.value || null)}>
          <option value="">Any tag</option>
          {(tags.data ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="View mode">
          <button onClick={() => setView('table')} aria-pressed={view === 'table'} className={`rounded-md p-1.5 ${view === 'table' ? 'bg-brand/15 text-brand' : 'text-muted'}`} title="Table view"><Table2 className="size-4" /></button>
          <button onClick={() => setView('cards')} aria-pressed={view === 'cards'} className={`rounded-md p-1.5 ${view === 'cards' ? 'bg-brand/15 text-brand' : 'text-muted'}`} title="Card view"><LayoutGrid className="size-4" /></button>
        </div>
      </Card>

      {sel.size > 0 && (
        <Card className="mb-4 flex flex-wrap items-center gap-2 border-brand/40 p-3" role="region" aria-label="Bulk actions">
          <span className="text-sm font-medium">{sel.size} selected</span>
          <Select aria-label="Bulk action" value={bulk.action} onChange={(e) => setBulk({ ...bulk, action: e.target.value })}>
            {can('groups:manage') && <><option value="ADD_TO_GROUP">Add to group</option><option value="REMOVE_FROM_GROUP">Remove from group</option></>}
            {can('devices:manage') && <><option value="ADD_TAG">Add tag</option><option value="REMOVE_TAG">Remove tag</option><option value="DEACTIVATE">Deactivate</option><option value="ACTIVATE">Activate</option></>}
            {can('broadcasts:control') && <><option value="STOP">Stop playback</option><option value="MUTE">Mute</option><option value="UNMUTE">Unmute</option></>}
          </Select>
          {needsGroup && <Select aria-label="Target group" value={bulk.groupId} onChange={(e) => setBulk({ ...bulk, groupId: e.target.value })}><option value="">Choose group…</option>{(groups.data ?? []).map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>}
          {needsTag && <Select aria-label="Target tag" value={bulk.tagId} onChange={(e) => setBulk({ ...bulk, tagId: e.target.value })}><option value="">Choose tag…</option>{(tags.data ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}
          <Button size="sm" loading={runBulk.isPending} disabled={(needsGroup && !bulk.groupId) || (needsTag && !bulk.tagId)} onClick={() => runBulk.mutate(undefined)}>Apply</Button>
          <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Clear</Button>
          {runBulk.data && !runBulk.isPending && <span className="text-sm text-muted">Applied to {runBulk.data.affected} screen(s).</span>}
          {runBulk.errorText && <div className="w-full"><Alert>{runBulk.errorText}</Alert></div>}
        </Card>
      )}
      {runBulk.data && sel.size === 0 && <p className="mb-3 text-sm text-ok" role="status">Bulk action applied to {runBulk.data.affected} of {runBulk.data.requested} screen(s){runBulk.data.ignored ? `; ${runBulk.data.ignored} skipped` : ''}.</p>}
      {q.isLoading ? <Skeleton className="h-64" /> : !q.data?.items.length ? (
        <Card><Empty icon={<Monitor className="size-8" />} title="No screens found">Open <code className="rounded bg-slate-500/10 px-1">/player</code> on a display, then use <b>Pair screen</b> to register it.</Empty></Card>
      ) : view === 'table' ? (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted">
              <tr className="border-b border-line"><th className="w-8 px-3"><input type="checkbox" aria-label="Select all on this page" checked={q.data.items.every((d: any) => sel.has(d.id))} onChange={(e) => setSel((s) => { const n = new Set(s); q.data.items.forEach((d: any) => (e.target.checked ? n.add(d.id) : n.delete(d.id))); return n; })} /></th><Th f="seq">Screen ID</Th><Th f="name">Name</Th><Th f="country">Location</Th><Th>Connection</Th><Th>Playback</Th><Th f="lastHeartbeatAt">Last heartbeat</Th><Th>Player</Th><Th>Resolution</Th><Th>Health</Th></tr>
            </thead>
            <tbody>
              {q.data.items.map((d: any) => (
                <tr key={d.id} className="border-b border-line last:border-0 hover:bg-black/[.02] dark:hover:bg-white/[.02]">
                  <td className="px-3"><input type="checkbox" aria-label={`Select ${d.name}`} checked={sel.has(d.id)} onChange={() => toggle(d.id)} /></td>
                  <td className="px-3 py-2.5 font-mono text-xs"><Link href={`/screens/${d.id}`} className="text-brand hover:underline">{d.screenCode}</Link></td>
                  <td className="px-3 font-medium"><Link href={`/screens/${d.id}`}>{d.name}</Link>{d.status !== 'ACTIVE' && <Badge tone="amber" className="ml-2">{d.status.toLowerCase()}</Badge>}</td>
                  <td className="px-3 text-muted">{[d.city, d.country].filter(Boolean).join(', ') || '—'}</td>
                  <td className="px-3"><ConnectionBadge connection={d.liveStatus?.connection} /></td>
                  <td className="px-3"><PlaybackBadge state={d.liveStatus?.playbackState} /></td>
                  <td className="px-3 text-muted">{timeAgo(d.liveStatus?.lastHeartbeatAt)}</td>
                  <td className="px-3 text-muted">{d.playerVersion ?? '—'}</td>
                  <td className="px-3 text-muted">{d.resolution ?? '—'}</td>
                  <td className="px-3">{d.liveStatus?.lastErrorCode && d.liveStatus?.playbackState === 'ERROR' ? <Badge tone="red">{d.liveStatus.lastErrorCode}</Badge> : d.liveStatus?.connectionQuality ? <Badge tone={d.liveStatus.connectionQuality === 'good' ? 'green' : d.liveStatus.connectionQuality === 'fair' ? 'amber' : 'red'}>{d.liveStatus.connectionQuality}</Badge> : <span className="text-muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {q.data.items.map((d: any) => (
            <Link key={d.id} href={`/screens/${d.id}`}>
              <Card className="h-full transition hover:-translate-y-0.5 hover:shadow-md">
                <div className="mb-3 grid aspect-video place-items-center rounded-lg bg-gradient-to-br from-brand/15 via-indigo/10 to-cyan/10"><Monitor className="size-8 text-brand" aria-hidden /></div>
                <p className="font-mono text-xs text-muted">{d.screenCode}</p>
                <p className="truncate font-medium">{d.name}</p>
                <p className="mb-3 truncate text-xs text-muted">{[d.city, d.country].filter(Boolean).join(', ') || 'No location'}</p>
                <div className="flex flex-wrap gap-1.5"><ConnectionBadge connection={d.liveStatus?.connection} /><PlaybackBadge state={d.liveStatus?.playbackState} /></div>
              </Card>
            </Link>
          ))}
        </div>
      )}
      {q.data && q.data.total > q.data.pageSize && (
        <div className="mt-4 flex items-center justify-end gap-2 text-sm">
          <span className="text-muted">Page {page} of {totalPages}</span>
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setParam('page', String(page - 1))} aria-label="Previous page"><ChevronLeft className="size-4" /></Button>
          <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setParam('page', String(page + 1))} aria-label="Next page"><ChevronRight className="size-4" /></Button>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">Select screens in the table view for bulk actions. See every located screen on the <Link href="/map" className="text-brand">Global Screen Map</Link>.</p>
    </>
  );
}

export default function ScreensPage() {
  return <Suspense><ScreensInner /></Suspense>;
}
