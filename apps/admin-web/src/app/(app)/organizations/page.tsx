'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, ShieldCheck } from 'lucide-react';
import { api, refreshSession } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction } from '@/lib/mutate';
import { fmtDate } from '@/lib/utils';
import { Alert, Badge, Button, Card, CardTitle, Input, PageHeader, Select } from '@/components/ui';

function PlatformRow({ o, plans }: { o: any; plans: any[] }) {
  const [f, setF] = useState({ planKey: o.plan ?? 'starter', status: o.status === 'NONE' ? 'ACTIVE' : o.status, quota: '' });
  const save = useAction(() => api(`/platform/organizations/${o.id}/subscription`, { method: 'PUT', json: { planKey: f.planKey, status: f.status, screenQuotaOverride: f.quota ? Number(f.quota) : null } }), [['platform', 'orgs']]);
  return (
    <tr className="border-b border-line last:border-0 align-top">
      <td className="px-4 py-2.5"><p className="font-medium">{o.name}</p><p className="text-xs text-muted">{o.members} members · since {fmtDate(o.createdAt)}</p></td>
      <td className="px-3 py-2.5 tabular-nums">{o.screens} / {o.quota ?? '—'}</td>
      <td className="px-3 py-2.5">{o.planName ?? '—'} <Badge>{String(o.status).toLowerCase()}</Badge></td>
      <td className="px-3 py-2">
        <div className="flex flex-wrap gap-1.5">
          <Select aria-label="Plan" value={f.planKey} onChange={(e) => setF({ ...f, planKey: e.target.value })}>{plans.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</Select>
          <Select aria-label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{['TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELLED'].map((s) => <option key={s}>{s}</option>)}</Select>
          <Input aria-label="Screen quota override" className="w-28" placeholder="Quota override" value={f.quota} onChange={(e) => setF({ ...f, quota: e.target.value.replace(/\D/g, '') })} />
          <Button size="sm" loading={save.isPending} onClick={() => save.mutate(undefined)}>Apply</Button>
        </div>
        {save.errorText && <p className="mt-1 text-xs text-bad">{save.errorText}</p>}
        {save.isSuccess && <p className="mt-1 text-xs text-ok">Applied.</p>}
      </td>
    </tr>
  );
}

export default function OrganizationsPage() {
  const { me, can } = useAuth();
  const mine = useQuery({ queryKey: ['me', 'full'], queryFn: () => api('/auth/me') });
  const platform = can('platform:manage');
  const orgs = useQuery({ queryKey: ['platform', 'orgs'], queryFn: () => api<any[]>('/platform/organizations'), enabled: platform });
  const requests = useQuery({ queryKey: ['platform', 'requests'], queryFn: () => api<any[]>('/platform/upgrade-requests'), enabled: platform });
  const plans = useQuery({ queryKey: ['billing'], queryFn: () => api('/billing'), enabled: platform });
  const [switching, setSwitching] = useState<string | null>(null);
  const switchTo = async (id: string) => {
    setSwitching(id);
    if (await refreshSession(id)) window.location.href = '/dashboard';
    else setSwitching(null);
  };
  return (
    <>
      <PageHeader title="Organizations" description="Organizations you belong to. Each organization's screens, broadcasts and data are fully separate." />
      <Card>
        <CardTitle icon={<Building2 className="size-4" />}>Your organizations</CardTitle>
        <ul className="divide-y divide-[var(--border)] text-sm">
          {(mine.data?.organizations ?? []).map((o: any) => (
            <li key={o.id} className="flex items-center gap-3 py-2">
              <span className="flex-1 font-medium">{o.name}</span><Badge>{o.role.replace(/_/g, ' ').toLowerCase()}</Badge>
              {o.id === me?.organization.id ? <Badge tone="blue">Current</Badge> : <Button size="sm" variant="outline" loading={switching === o.id} onClick={() => switchTo(o.id)}>Switch</Button>}
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">To create another organization, register it with a different email or ask its administrator to invite you.</p>
      </Card>
      {platform && (
        <>
          <Card className="mt-4 overflow-x-auto p-0">
            <div className="p-5 pb-0"><CardTitle icon={<ShieldCheck className="size-4" />}>Platform operator: all organizations</CardTitle></div>
            <table className="w-full min-w-[900px] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted"><tr className="border-b border-line"><th className="px-4 py-2">Organization</th><th className="px-3">Screens / quota</th><th className="px-3">Plan</th><th className="px-3">Change subscription</th></tr></thead>
              <tbody>{(orgs.data ?? []).map((o) => <PlatformRow key={o.id} o={o} plans={plans.data?.plans ?? []} />)}</tbody>
            </table>
          </Card>
          <Card className="mt-4">
            <CardTitle>Plan requests</CardTitle>
            {!requests.data?.length ? <p className="text-sm text-muted">No requests.</p> : (
              <ul className="divide-y divide-[var(--border)] text-sm">{requests.data.map((r) => <li key={r.id} className="flex flex-wrap gap-3 py-2"><span className="font-medium">{r.actorLabel}</span><span>wants <b>{r.metadata?.planKey}</b></span><span className="flex-1 text-muted">{r.metadata?.message}</span><span className="text-muted">{fmtDate(r.createdAt)}</span></li>)}</ul>
            )}
          </Card>
        </>
      )}
      {!platform && <div className="mt-4"><Alert tone="blue">Plan changes for your organization are under Subscription and Billing.</Alert></div>}
    </>
  );
}
