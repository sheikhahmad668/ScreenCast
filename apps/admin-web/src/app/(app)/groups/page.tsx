'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, FolderTree, Layers, Plus, Tag, Trash2 } from 'lucide-react';
import { GROUP_KINDS } from '@screencast/shared-types';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction } from '@/lib/mutate';
import { Alert, Badge, Button, Card, CardTitle, Empty, Input, Label, PageHeader, Select, Skeleton } from '@/components/ui';

interface Group { id: string; name: string; kind: string; parentId: string | null; description: string | null; directScreens: number; totalScreens: number }
const kindLabel = (k: string) => k.charAt(0) + k.slice(1).toLowerCase();

export default function GroupsPage() {
  const { can } = useAuth();
  const manageGroups = can('groups:manage');
  const manageTags = can('devices:manage');
  const groups = useQuery({ queryKey: ['groups'], queryFn: () => api<Group[]>('/groups') });
  const tags = useQuery({ queryKey: ['tags'], queryFn: () => api<{ id: string; name: string; color: string | null; screens: number }[]>('/tags') });
  const [g, setG] = useState({ name: '', kind: 'CUSTOM', parentId: '' });
  const [t, setT] = useState({ name: '', color: '#2563eb' });
  const createGroup = useAction(() => api('/groups', { method: 'POST', json: { name: g.name, kind: g.kind, parentId: g.parentId || null } }), [['groups']], () => setG({ ...g, name: '' }));
  const delGroup = useAction((id: string) => api(`/groups/${id}`, { method: 'DELETE' }), [['groups']]);
  const createTag = useAction(() => api('/tags', { method: 'POST', json: t }), [['tags']], () => setT({ ...t, name: '' }));
  const delTag = useAction((id: string) => api(`/tags/${id}`, { method: 'DELETE' }), [['tags']]);

  const list = groups.data ?? [];
  const children = (pid: string | null) => list.filter((x) => x.parentId === pid).sort((a, b) => a.name.localeCompare(b.name));
  const Row = ({ node, depth }: { node: Group; depth: number }) => (
    <>
      <li className="flex items-center gap-2 border-b border-line py-2 last:border-0" style={{ paddingLeft: depth * 20 }}>
        {depth > 0 && <ChevronRight className="size-3.5 text-muted" aria-hidden />}
        <span className="font-medium">{node.name}</span>
        <Badge tone="indigo">{kindLabel(node.kind)}</Badge>
        <span className="ml-auto text-sm tabular-nums text-muted" title="Screens directly in this group / including sub-groups">
          {node.directScreens} direct · {node.totalScreens} total
        </span>
        <Link href={`/screens?groupId=${node.id}`} className="text-sm text-brand hover:underline">Screens</Link>
        {manageGroups && (
          <button onClick={() => { if (confirm(`Delete "${node.name}" and its sub-groups? Screens are not deleted.`)) delGroup.mutate(node.id); }} className="rounded p-1 text-muted hover:text-bad" aria-label={`Delete ${node.name}`}>
            <Trash2 className="size-4" />
          </button>
        )}
      </li>
      {children(node.id).map((c) => <Row key={c.id} node={c} depth={depth + 1} />)}
    </>
  );

  return (
    <>
      <PageHeader title="Screen Groups" description="Organize screens by country, city, venue or any custom grouping. Broadcasts can target a group and everything nested under it." />
      <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
        <Card>
          <CardTitle icon={<FolderTree className="size-4" />}>Groups</CardTitle>
          {manageGroups && (
            <form className="mb-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); createGroup.mutate(undefined); }}>
              <div className="min-w-[180px] flex-1"><Label htmlFor="gname">Name</Label><Input id="gname" value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} placeholder="e.g. Lahore" /></div>
              <div><Label htmlFor="gkind">Type</Label><Select id="gkind" value={g.kind} onChange={(e) => setG({ ...g, kind: e.target.value })}>{GROUP_KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</Select></div>
              <div><Label htmlFor="gparent">Inside</Label><Select id="gparent" value={g.parentId} onChange={(e) => setG({ ...g, parentId: e.target.value })}><option value="">Top level</option>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></div>
              <Button type="submit" disabled={!g.name.trim()} loading={createGroup.isPending}><Plus className="size-4" />Add group</Button>
            </form>
          )}
          {(createGroup.errorText || delGroup.errorText) && <div className="mb-3"><Alert>{createGroup.errorText ?? delGroup.errorText}</Alert></div>}
          {groups.isLoading ? <Skeleton className="h-32" /> : !list.length ? (
            <Empty icon={<Layers className="size-8" />} title="No groups yet">Create a group, then add screens to it from <Link className="text-brand" href="/screens">All Screens</Link> using bulk actions.</Empty>
          ) : <ul>{children(null).map((n) => <Row key={n.id} node={n} depth={0} />)}</ul>}
        </Card>
        <Card>
          <CardTitle icon={<Tag className="size-4" />}>Tags</CardTitle>
          {manageTags && (
            <form className="mb-4 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); createTag.mutate(undefined); }}>
              <div className="flex-1"><Label htmlFor="tname">Tag</Label><Input id="tname" value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} placeholder="e.g. Reception" /></div>
              <input aria-label="Tag color" type="color" value={t.color} onChange={(e) => setT({ ...t, color: e.target.value })} className="h-10 w-12 rounded-lg border border-line bg-transparent" />
              <Button type="submit" disabled={!t.name.trim()} loading={createTag.isPending}>Add</Button>
            </form>
          )}
          {(createTag.errorText || delTag.errorText) && <div className="mb-3"><Alert>{createTag.errorText ?? delTag.errorText}</Alert></div>}
          {!tags.data?.length ? <p className="text-sm text-muted">No tags yet.</p> : (
            <ul className="space-y-2">
              {tags.data.map((x) => (
                <li key={x.id} className="flex items-center gap-2 text-sm">
                  <span className="size-2.5 rounded-full" style={{ background: x.color ?? '#64748b' }} aria-hidden />
                  <span className="flex-1">{x.name}</span>
                  <span className="tabular-nums text-muted">{x.screens} screens</span>
                  {manageTags && <button onClick={() => delTag.mutate(x.id)} className="rounded p-1 text-muted hover:text-bad" aria-label={`Delete tag ${x.name}`}><Trash2 className="size-4" /></button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
