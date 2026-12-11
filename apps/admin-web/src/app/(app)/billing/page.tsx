'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CreditCard } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction } from '@/lib/mutate';
import { cn, fmtDate } from '@/lib/utils';
import { Alert, Badge, Button, Card, CardTitle, Input, PageHeader, Skeleton } from '@/components/ui';

const money = (cents: number | null, cur = 'USD') => (cents === null ? 'Contact sales' : new Intl.NumberFormat(undefined, { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(cents / 100));

export default function BillingPage() {
  const { can } = useAuth();
  const q = useQuery({ queryKey: ['billing'], queryFn: () => api('/billing') });
  const [msg, setMsg] = useState('');
  const request = useAction((planKey: string) => api('/billing/upgrade-request', { method: 'POST', json: { planKey, message: msg || undefined } }), [['billing']]);
  if (q.isError) return <Alert title="Could not load billing">{(q.error as Error).message}</Alert>;
  if (q.isLoading || !q.data) return <Skeleton className="h-64" />;
  const b = q.data;
  const usedPct = b.quota ? Math.min(100, Math.round((b.used / b.quota) * 100)) : 0;
  return (
    <>
      <PageHeader title="Subscription and Billing" description="Your plan, screen quota and usage." />
      <Alert tone="blue" title="No payment provider is connected">{b.note} Card payments need a payment provider account (for example Stripe) and its API keys, which are not part of this build.</Alert>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardTitle icon={<CreditCard className="size-4" />}>Current plan</CardTitle>
          <p className="text-2xl font-semibold">{b.plan?.name ?? 'No plan'}</p>
          <p className="mt-1 flex items-center gap-2 text-sm text-muted"><Badge tone={b.status === 'ACTIVE' ? 'green' : b.status === 'TRIALING' ? 'indigo' : 'amber'}>{String(b.status).toLowerCase()}</Badge>{b.periodEnd && <>{b.status === 'TRIALING' ? 'Trial ends' : 'Renews'} {fmtDate(b.periodEnd)}</>}</p>
          {b.trialExpired && <div className="mt-3"><Alert tone="amber">The trial has ended. Existing screens keep working; pairing new screens needs an active plan.</Alert></div>}
        </Card>
        <Card className="lg:col-span-2">
          <CardTitle>Screen quota</CardTitle>
          <p className="text-sm"><b className="text-2xl tabular-nums">{b.used}</b> <span className="text-muted">of {b.quota} screens used · {b.remaining} remaining</span></p>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-500/15" role="progressbar" aria-valuenow={usedPct} aria-valuemin={0} aria-valuemax={100} aria-label="Screen quota used">
            <div className={cn('h-full rounded-full', usedPct >= 90 ? 'bg-bad' : usedPct >= 75 ? 'bg-warn' : 'bg-brand')} style={{ width: `${usedPct}%` }} />
          </div>
          <p className="mt-2 text-xs text-muted">Counted from active and deactivated screens; revoked and deleted screens do not count.</p>
        </Card>
      </div>
      <h2 className="mb-3 mt-6 text-sm font-semibold">Plans</h2>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {b.plans.map((p: any) => (
          <Card key={p.id} className={cn('flex flex-col', b.plan?.key === p.key && 'ring-2 ring-brand')}>
            <p className="font-semibold">{p.name}</p>
            <p className="text-sm text-muted">Up to {p.maxScreens.toLocaleString()} screens</p>
            <p className="my-3 text-xl font-semibold">{money(p.priceMonthlyCents, p.currency)}{p.priceMonthlyCents !== null && <span className="text-sm font-normal text-muted"> / month</span>}</p>
            <div className="mt-auto">
              {b.plan?.key === p.key ? <Badge tone="blue">Current plan</Badge> : can('org:manage') && <Button size="sm" variant="outline" loading={request.isPending && request.variables === p.key} onClick={() => request.mutate(p.key)}>{p.requiresApproval ? 'Contact sales' : 'Request this plan'}</Button>}
            </div>
          </Card>
        ))}
      </div>
      {can('org:manage') && <div className="mt-3 max-w-xl"><Input aria-label="Message for the request" placeholder="Optional message with your request (e.g. expected screen count)" value={msg} onChange={(e) => setMsg(e.target.value)} /></div>}
      {request.isSuccess && <p className="mt-3 text-sm text-ok" role="status">Request sent. The platform operator applies plan changes and you will see them here.</p>}
      {request.errorText && <div className="mt-3"><Alert>{request.errorText}</Alert></div>}
      <Card className="mt-6">
        <CardTitle>Invoices</CardTitle>
        {!b.invoices.length ? <p className="text-sm text-muted">No invoices. Invoices appear here once a payment provider is connected.</p> : (
          <ul className="divide-y divide-[var(--border)] text-sm">{b.invoices.map((i: any) => <li key={i.id} className="flex gap-3 py-2"><span className="flex-1 font-mono">{i.number}</span><span>{money(i.amountCents, i.currency)}</span><Badge>{i.status.toLowerCase()}</Badge><span className="text-muted">{fmtDate(i.issuedAt)}</span></li>)}</ul>
        )}
      </Card>
    </>
  );
}
