'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, MailPlus, Trash2, Users } from 'lucide-react';
import { ROLE_LABELS, type RoleKey } from '@screencast/shared-types';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction } from '@/lib/mutate';
import { fmtDate, timeAgo } from '@/lib/utils';
import { Alert, Badge, Button, Card, CardTitle, Empty, Input, Label, PageHeader, Select, Skeleton } from '@/components/ui';

const ASSIGNABLE: RoleKey[] = ['ORG_ADMIN', 'BROADCAST_MANAGER', 'DEVICE_MANAGER', 'ANALYST', 'VIEWER'];

export default function UsersPage() {
  const { can, me } = useAuth();
  const manage = can('users:manage');
  const members = useQuery({ queryKey: ['team', 'members'], queryFn: () => api<any[]>('/team/members') });
  const invites = useQuery({ queryKey: ['team', 'invitations'], queryFn: () => api<any[]>('/team/invitations') });
  const [inv, setInv] = useState({ email: '', roleKey: 'VIEWER' });
  const [link, setLink] = useState<string | null>(null);
  const invite = useAction(() => api('/team/invitations', { method: 'POST', json: inv }), [['team', 'invitations']], (r: any) => { setLink(r.inviteUrl); setInv({ ...inv, email: '' }); });
  const update = useAction(({ id, ...body }: { id: string; roleKey?: string; status?: string }) => api(`/team/members/${id}`, { method: 'PATCH', json: body }), [['team', 'members']]);
  const remove = useAction((id: string) => api(`/team/members/${id}`, { method: 'DELETE' }), [['team', 'members']]);
  const revoke = useAction((id: string) => api(`/team/invitations/${id}`, { method: 'DELETE' }), [['team', 'invitations']]);
  const err = update.errorText ?? remove.errorText ?? revoke.errorText;

  return (
    <>
      <PageHeader title="Users and Roles" description="Invite teammates and choose what each person can do. Changes apply immediately; disabling someone signs them out everywhere." />
      {manage && (
        <Card className="mb-4">
          <CardTitle icon={<MailPlus className="size-4" />}>Invite a teammate</CardTitle>
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); invite.mutate(undefined); }}>
            <div className="min-w-[240px] flex-1"><Label htmlFor="ie">Email</Label><Input id="ie" type="email" value={inv.email} onChange={(e) => setInv({ ...inv, email: e.target.value })} /></div>
            <div><Label htmlFor="ir">Role</Label><Select id="ir" value={inv.roleKey} onChange={(e) => setInv({ ...inv, roleKey: e.target.value })}>{ASSIGNABLE.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select></div>
            <Button type="submit" loading={invite.isPending} disabled={!inv.email.includes('@')}>Create invitation</Button>
          </form>
          {invite.errorText && <div className="mt-3"><Alert>{invite.errorText}</Alert></div>}
          {link && (
            <div className="mt-3"><Alert tone="green" title="Invitation link created (valid for 7 days, single use)">
              <span className="flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded bg-black/5 px-2 py-1 text-xs dark:bg-white/10">{link}</code><Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(link)}><Copy className="size-4" />Copy</Button></span>
              <span className="mt-1 block">No email service is connected, so send this link to the person yourself.</span>
            </Alert></div>
          )}
        </Card>
      )}
      {err && <div className="mb-3"><Alert>{err}</Alert></div>}
      <Card className="mb-4 overflow-x-auto p-0">
        {members.isLoading ? <Skeleton className="m-4 h-24" /> : !members.data?.length ? <Empty icon={<Users className="size-8" />} title="No members" /> : (
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted"><tr className="border-b border-line"><th className="px-4 py-2.5">Name</th><th className="px-3">Email</th><th className="px-3">Role</th><th className="px-3">Two-step</th><th className="px-3">Last sign-in</th><th className="px-3">Status</th><th /></tr></thead>
            <tbody>
              {members.data.map((m) => {
                const self = m.user.id === me?.user.id;
                return (
                  <tr key={m.id} className="border-b border-line last:border-0">
                    <td className="px-4 py-2.5 font-medium">{m.user.name}{self && <Badge className="ml-2" tone="blue">You</Badge>}</td>
                    <td className="px-3 text-muted">{m.user.email}</td>
                    <td className="px-3">{manage && !self ? (
                      <Select aria-label={`Role for ${m.user.name}`} value={m.role.key} onChange={(e) => update.mutate({ id: m.id, roleKey: e.target.value })}>{ASSIGNABLE.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select>
                    ) : m.role.name}</td>
                    <td className="px-3">{m.user.mfaEnabled ? <Badge tone="green">On</Badge> : <Badge>Off</Badge>}</td>
                    <td className="px-3 text-muted">{timeAgo(m.user.lastLoginAt)}</td>
                    <td className="px-3">{m.status === 'ACTIVE' ? <Badge tone="green" dot>Active</Badge> : <Badge tone="amber">Disabled</Badge>}</td>
                    <td className="px-3 text-right">{manage && !self && <div className="flex justify-end gap-1">
                      <Button size="sm" variant="outline" onClick={() => update.mutate({ id: m.id, status: m.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' })}>{m.status === 'ACTIVE' ? 'Disable' : 'Enable'}</Button>
                      <Button size="sm" variant="ghost" aria-label={`Remove ${m.user.name}`} onClick={() => { if (confirm(`Remove ${m.user.name} from the organization?`)) remove.mutate(m.id); }}><Trash2 className="size-4" /></Button>
                    </div>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>
      <Card>
        <CardTitle>Pending invitations</CardTitle>
        {!invites.data?.length ? <p className="text-sm text-muted">No pending invitations.</p> : (
          <ul className="divide-y divide-[var(--border)] text-sm">
            {invites.data.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-2">
                <span className="flex-1">{i.email}</span><Badge tone="indigo">{i.role.name}</Badge><span className="text-muted">expires {fmtDate(i.expiresAt)}</span>
                {manage && <Button size="sm" variant="ghost" onClick={() => revoke.mutate(i.id)}>Revoke</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
