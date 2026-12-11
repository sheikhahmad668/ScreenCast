'use client';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, Pause, Play, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction } from '@/lib/mutate';
import { cn, fmtDate } from '@/lib/utils';
import { BroadcastBadge } from '@/components/status';
import { Alert, Badge, Button, Card, CardTitle, Empty, Input, Label, PageHeader, Select, Skeleton } from '@/components/ui';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const today = () => new Date().toISOString().slice(0, 10);
const ZONES: string[] = (() => {
  try {
    const z = (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone');
    return z.includes('UTC') ? z : ['UTC', ...z];
  } catch {
    return ['UTC'];
  }
})();

function WeekCalendar({ items }: { items: { scheduleId: string; name: string; start: string; end: string }[] }) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 7 }, (_, i) => new Date(start.getTime() + i * 86_400_000));
  const HOUR = 18; // px per hour
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[760px] grid-cols-[48px_repeat(7,1fr)] text-xs">
        <div />
        {days.map((d) => <div key={+d} className="border-b border-line pb-1 text-center font-medium">{d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</div>)}
        <div className="relative" style={{ height: 24 * HOUR }}>
          {Array.from({ length: 24 }, (_, h) => h % 3 === 0 && <span key={h} className="absolute right-1 text-muted" style={{ top: h * HOUR - 6 }}>{String(h).padStart(2, '0')}:00</span>)}
        </div>
        {days.map((d) => {
          const dayEnd = d.getTime() + 86_400_000;
          const blocks = items.filter((o) => +new Date(o.start) < dayEnd && +new Date(o.end) > d.getTime());
          return (
            <div key={+d} className="relative border-l border-line" style={{ height: 24 * HOUR, backgroundImage: 'linear-gradient(var(--border) 1px, transparent 1px)', backgroundSize: `100% ${HOUR * 3}px` }}>
              {blocks.map((o, i) => {
                const s = Math.max(+new Date(o.start), d.getTime());
                const e = Math.min(+new Date(o.end), dayEnd);
                return (
                  <div key={o.scheduleId + o.start + i} title={`${o.name}: ${new Date(o.start).toLocaleString()} – ${new Date(o.end).toLocaleString()}`}
                    className="absolute inset-x-0.5 overflow-hidden rounded border-l-2 border-brand bg-brand/15 px-1 py-0.5 leading-tight text-[var(--text)]"
                    style={{ top: ((s - d.getTime()) / 3_600_000) * HOUR, height: Math.max(14, ((e - s) / 3_600_000) * HOUR - 2) }}>
                    {o.name}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-muted">Shown in your browser&apos;s time zone ({Intl.DateTimeFormat().resolvedOptions().timeZone}). Each schedule runs in its own time zone, including daylight-saving changes.</p>
    </div>
  );
}

export default function SchedulerPage() {
  const { can } = useAuth();
  const manage = can('broadcasts:manage');
  const list = useQuery({ queryKey: ['schedules'], queryFn: () => api<any[]>('/schedules') });
  const cal = useQuery({ queryKey: ['schedules', 'calendar'], queryFn: () => api<any[]>('/schedules/calendar?days=7') });
  const playlists = useQuery({ queryKey: ['playlists'], queryFn: () => api<any[]>('/playlists'), enabled: manage });
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api<any[]>('/groups'), enabled: manage });
  const tags = useQuery({ queryKey: ['tags'], queryFn: () => api<any[]>('/tags'), enabled: manage });
  const [open, setOpen] = useState(false);
  const blank = { name: '', content: 'video', url: '', playlistId: '', fallbackUrl: '', recurrence: 'DAILY', days: [1, 2, 3, 4, 5] as number[], startDate: today(), endDate: '', startTime: '09:00', endTime: '17:00', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, target: 'groups', groupIds: [] as string[], tagIds: [] as string[], priority: 50, muted: true, authorized: false, confirmOrgWide: false };
  const [f, setF] = useState(blank);
  const toggleIn = (k: 'days' | 'groupIds' | 'tagIds', v: any) => setF((x) => ({ ...x, [k]: (x[k] as any[]).includes(v) ? (x[k] as any[]).filter((y) => y !== v) : [...(x[k] as any[]), v] }));
  const create = useAction(
    () => api('/schedules', { method: 'POST', json: {
      name: f.name, ...(f.content === 'video' ? { url: f.url } : { playlistId: f.playlistId }), fallbackUrl: f.fallbackUrl || undefined,
      timezone: f.timezone, recurrence: f.recurrence, daysOfWeek: f.recurrence === 'WEEKLY' ? f.days : [], startDate: f.startDate, endDate: f.endDate || undefined,
      startTime: f.startTime, endTime: f.endTime, priority: f.priority, config: { muted: f.muted, loop: true },
      targets: f.target === 'all' ? { allDevices: true } : { groupIds: f.groupIds, tagIds: f.tagIds },
      contentAuthorized: f.authorized, confirmOrgWide: f.confirmOrgWide,
    } }),
    [['schedules']],
    () => { setOpen(false); setF(blank); },
  );
  const setActive = useAction(({ id, active }: { id: string; active: boolean }) => api(`/schedules/${id}/${active ? 'resume' : 'pause'}`, { method: 'POST' }), [['schedules']]);
  const del = useAction((id: string) => api(`/schedules/${id}`, { method: 'DELETE' }), [['schedules']]);
  const overnight = f.endTime <= f.startTime;
  const describe = (s: any) => s.recurrence === 'ONCE' ? `Once on ${s.startDate.slice(0, 10)}` : s.recurrence === 'DAILY' ? 'Every day' : `Every ${s.daysOfWeek.map((d: number) => DAYS[d]).join(', ')}`;
  const calItems = useMemo(() => cal.data ?? [], [cal.data]);

  return (
    <>
      <PageHeader title="Broadcast Scheduler" description="Recurring daily or weekly time slots. Each occurrence starts a broadcast automatically and ends it at the slot's end time."
        actions={manage && <Button onClick={() => setOpen(!open)}><Plus className="size-4" />New schedule</Button>} />
      {open && (
        <Card className="mb-4">
          <CardTitle>New schedule</CardTitle>
          <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); create.mutate(undefined); }}>
            <div className="md:col-span-2"><Label htmlFor="sn">Name</Label><Input id="sn" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Morning news, lobby screens" /></div>
            <div>
              <Label>Content</Label>
              <div className="mb-2 flex gap-2">{['video', 'playlist'].map((c) => <button type="button" key={c} onClick={() => setF({ ...f, content: c })} className={cn('rounded-lg border px-3 py-1.5 text-sm', f.content === c ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted')}>{c === 'video' ? 'Video link' : 'Playlist'}</button>)}</div>
              {f.content === 'video' ? <Input aria-label="Video link" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://www.youtube.com/watch?v=…" /> : (
                <Select aria-label="Playlist" className="w-full" value={f.playlistId} onChange={(e) => setF({ ...f, playlistId: e.target.value })}><option value="">Choose playlist…</option>{(playlists.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.items})</option>)}</Select>
              )}
            </div>
            <div><Label htmlFor="sfb" hint="optional">Fallback video link</Label><Input id="sfb" value={f.fallbackUrl} onChange={(e) => setF({ ...f, fallbackUrl: e.target.value })} /></div>
            <div>
              <Label htmlFor="rec">Repeats</Label>
              <Select id="rec" className="w-full" value={f.recurrence} onChange={(e) => setF({ ...f, recurrence: e.target.value })}><option value="ONCE">Once</option><option value="DAILY">Every day</option><option value="WEEKLY">On selected weekdays</option></Select>
              {f.recurrence === 'WEEKLY' && <div className="mt-2 flex flex-wrap gap-1">{DAYS.map((d, i) => <button type="button" key={d} aria-pressed={f.days.includes(i)} onClick={() => toggleIn('days', i)} className={cn('rounded-md border px-2 py-1 text-xs', f.days.includes(i) ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted')}>{d}</button>)}</div>}
            </div>
            <div><Label htmlFor="tz">Time zone</Label><Select id="tz" className="w-full" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>{ZONES.map((z) => <option key={z}>{z}</option>)}</Select></div>
            <div className="grid grid-cols-2 gap-2"><div><Label htmlFor="sd">{f.recurrence === 'ONCE' ? 'Date' : 'From date'}</Label><Input id="sd" type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} /></div>{f.recurrence !== 'ONCE' && <div><Label htmlFor="ed" hint="optional">Until</Label><Input id="ed" type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></div>}</div>
            <div className="grid grid-cols-2 gap-2"><div><Label htmlFor="st">Start</Label><Input id="st" type="time" value={f.startTime} onChange={(e) => setF({ ...f, startTime: e.target.value })} /></div><div><Label htmlFor="et" hint={overnight ? 'next day' : undefined}>End</Label><Input id="et" type="time" value={f.endTime} onChange={(e) => setF({ ...f, endTime: e.target.value })} /></div></div>
            <div className="md:col-span-2">
              <Label>Screens</Label>
              <div className="mb-2 flex gap-2">{[['groups', 'Groups and tags'], ['all', 'All screens']].map(([k, l]) => <button type="button" key={k} onClick={() => setF({ ...f, target: k })} className={cn('rounded-lg border px-3 py-1.5 text-sm', f.target === k ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted')}>{l}</button>)}</div>
              {f.target === 'groups' ? (
                <div className="flex flex-wrap gap-1.5">
                  {(groups.data ?? []).map((g) => <button type="button" key={g.id} aria-pressed={f.groupIds.includes(g.id)} onClick={() => toggleIn('groupIds', g.id)} className={cn('rounded-full border px-2.5 py-1 text-xs', f.groupIds.includes(g.id) ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted')}>{g.name} · {g.totalScreens}</button>)}
                  {(tags.data ?? []).map((t) => <button type="button" key={t.id} aria-pressed={f.tagIds.includes(t.id)} onClick={() => toggleIn('tagIds', t.id)} className={cn('rounded-full border px-2.5 py-1 text-xs', f.tagIds.includes(t.id) ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted')}>#{t.name} · {t.screens}</button>)}
                  {!groups.data?.length && !tags.data?.length && <p className="text-sm text-muted">Create groups or tags first, or target all screens.</p>}
                </div>
              ) : <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.confirmOrgWide} onChange={(e) => setF({ ...f, confirmOrgWide: e.target.checked })} />I understand this targets every active screen.</label>}
            </div>
            <div><Label htmlFor="pr" hint="higher wins overlaps">Priority</Label><Input id="pr" type="number" min={0} max={100} value={f.priority} onChange={(e) => setF({ ...f, priority: Math.max(0, Math.min(100, Number(e.target.value))) })} /></div>
            <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" className="accent-brand" checked={f.muted} onChange={(e) => setF({ ...f, muted: e.target.checked })} />Play muted (recommended for autoplay)</label>
            <label className="flex items-start gap-2 text-sm md:col-span-2"><input type="checkbox" className="mt-0.5 accent-brand" checked={f.authorized} onChange={(e) => setF({ ...f, authorized: e.target.checked })} />I confirm my organization is authorized to display this content on these screens through the provider&apos;s official player.</label>
            {create.errorText && <div className="md:col-span-2"><Alert title="Schedule not saved">{create.errorText}</Alert></div>}
            <div className="flex justify-end gap-2 md:col-span-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" loading={create.isPending} disabled={!f.name.trim() || !f.authorized || (f.content === 'video' ? !f.url : !f.playlistId) || (f.target === 'groups' && !f.groupIds.length && !f.tagIds.length)}>Save schedule</Button></div>
          </form>
        </Card>
      )}
      <div className="grid gap-4">
        <Card>
          <CardTitle icon={<CalendarClock className="size-4" />}>Next 7 days</CardTitle>
          {cal.isLoading ? <Skeleton className="h-64" /> : <WeekCalendar items={calItems} />}
        </Card>
        <Card className="overflow-x-auto p-0">
          {list.isLoading ? <Skeleton className="m-4 h-32" /> : !list.data?.length ? <Empty icon={<CalendarClock className="size-8" />} title="No schedules yet">Create a schedule to start broadcasts automatically at set times.</Empty> : (
            <table className="w-full min-w-[820px] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted"><tr className="border-b border-line"><th className="px-4 py-2.5">Name</th><th className="px-3">When</th><th className="px-3">Time zone</th><th className="px-3">Next start</th><th className="px-3">Last run</th><th className="px-3">Status</th><th /></tr></thead>
              <tbody>
                {list.data.map((s) => (
                  <tr key={s.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-2.5 font-medium">{s.name}</td>
                    <td className="px-3 text-muted">{describe(s)}, {s.startTime}–{s.endTime}</td>
                    <td className="px-3 text-muted">{s.timezone}</td>
                    <td className="px-3">{s.next ? fmtDate(s.next.start) : '—'}</td>
                    <td className="px-3 text-muted">{s.lastRun ? <a className="inline-flex items-center gap-2 hover:underline" href={`/broadcasts/${s.lastRun.id}`}>{fmtDate(s.lastRun.startedAt)} <BroadcastBadge status={s.lastRun.status} /></a> : 'never'}</td>
                    <td className="px-3">{s.active ? <Badge tone="green" dot>Active</Badge> : <Badge>Paused</Badge>}</td>
                    <td className="px-3 text-right">
                      {manage && <div className="flex justify-end gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setActive.mutate({ id: s.id, active: !s.active })} aria-label={s.active ? 'Pause schedule' : 'Resume schedule'}>{s.active ? <Pause className="size-4" /> : <Play className="size-4" />}</Button>
                        <Button size="sm" variant="ghost" onClick={() => { if (confirm(`Delete schedule "${s.name}"? Running broadcasts are not stopped.`)) del.mutate(s.id); }} aria-label="Delete schedule"><Trash2 className="size-4" /></Button>
                      </div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}
