'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ListVideo, Plus, Radio, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction } from '@/lib/mutate';
import { fmtDate } from '@/lib/utils';
import { Alert, Badge, Button, Card, CardTitle, Empty, Input, Label, PageHeader, Skeleton } from '@/components/ui';

export default function PlaylistsPage() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['playlists'], queryFn: () => api<any[]>('/playlists') });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', description: '', urls: '', loop: true });
  const urls = f.urls.split(/\s+/).map((u) => u.trim()).filter(Boolean);
  const create = useAction(() => api('/playlists', { method: 'POST', json: { name: f.name, description: f.description || undefined, urls, loop: f.loop } }), [['playlists']], () => { setOpen(false); setF({ name: '', description: '', urls: '', loop: true }); });
  const del = useAction((id: string) => api(`/playlists/${id}`, { method: 'DELETE' }), [['playlists']]);
  return (
    <>
      <PageHeader title="Playlists" description="Ordered lists of provider videos that play back to back on each screen. Every link is validated against the provider's embedding rules."
        actions={can('videos:manage') && <Button onClick={() => setOpen(!open)}><Plus className="size-4" />New playlist</Button>} />
      {open && (
        <Card className="mb-4">
          <CardTitle>New playlist</CardTitle>
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); create.mutate(undefined); }}>
            <div><Label htmlFor="pn">Name</Label><Input id="pn" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
            <div><Label htmlFor="pd" hint="optional">Description</Label><Input id="pd" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
            <div className="sm:col-span-2">
              <Label htmlFor="pu" hint={`${urls.length} link(s), one per line, max 200`}>Video links in play order</Label>
              <textarea id="pu" rows={6} value={f.urls} onChange={(e) => setF({ ...f, urls: e.target.value })} className="w-full rounded-lg border border-line bg-[var(--surface)] p-3 font-mono text-sm outline-none focus:border-brand" placeholder={'https://www.youtube.com/watch?v=…\nhttps://youtu.be/…'} />
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-brand" checked={f.loop} onChange={(e) => setF({ ...f, loop: e.target.checked })} />Start again from the first video after the last one</label>
            <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" loading={create.isPending} disabled={!f.name.trim() || !urls.length}>Validate and save</Button></div>
            {create.errorText && <div className="sm:col-span-2"><Alert title="Playlist not saved">{create.errorText}</Alert></div>}
          </form>
        </Card>
      )}
      {del.errorText && <div className="mb-3"><Alert>{del.errorText}</Alert></div>}
      {q.isLoading ? <Skeleton className="h-40" /> : !q.data?.length ? <Card><Empty icon={<ListVideo className="size-8" />} title="No playlists yet">Create a playlist to rotate several videos on your screens.</Empty></Card> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {q.data.map((p) => (
            <Card key={p.id} className="flex flex-col p-3">
              {p.cover?.thumbnailUrl ? <img src={p.cover.thumbnailUrl} alt="" className="mb-3 aspect-video w-full rounded-lg object-cover" loading="lazy" /> : <div className="mb-3 grid aspect-video place-items-center rounded-lg bg-brand/10"><ListVideo className="size-8 text-brand" /></div>}
              <p className="font-medium">{p.name}</p>
              {p.description && <p className="text-sm text-muted">{p.description}</p>}
              <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted"><Badge tone="blue">{p.items} videos</Badge>{p.loop && <Badge tone="indigo">Loops</Badge>}Created {fmtDate(p.createdAt)}</p>
              <div className="mt-3 flex gap-2">
                {can('broadcasts:manage') && <Link href={`/broadcasts/new?playlistId=${p.id}`}><Button size="sm"><Radio className="size-4" />Broadcast</Button></Link>}
                {can('videos:manage') && <Button size="sm" variant="ghost" onClick={() => { if (confirm(`Delete playlist "${p.name}"?`)) del.mutate(p.id); }} aria-label={`Delete ${p.name}`}><Trash2 className="size-4" /></Button>}
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
