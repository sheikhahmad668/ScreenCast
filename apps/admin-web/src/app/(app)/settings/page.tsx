'use client';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { Building2, KeyRound, LaptopMinimal, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction } from '@/lib/mutate';
import { fmtDate, timeAgo } from '@/lib/utils';
import { Alert, Badge, Button, Card, CardTitle, Input, Label, PageHeader, Select } from '@/components/ui';

const ZONES: string[] = (() => {
  try {
    const z = (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone');
    return z.includes('UTC') ? z : ['UTC', ...z];
  } catch {
    return ['UTC'];
  }
})();

function OrgSettings() {
  const { can, reload } = useAuth();
  const org = useQuery({ queryKey: ['org'], queryFn: () => api('/organizations/current') });
  const [f, setF] = useState<{ name: string; timezone: string; defaultMuted: boolean; commandTtlSeconds: number } | null>(null);
  useEffect(() => {
    if (org.data && !f) setF({ name: org.data.name, timezone: org.data.settings?.timezone ?? 'UTC', defaultMuted: org.data.settings?.defaultMuted ?? true, commandTtlSeconds: org.data.settings?.commandTtlSeconds ?? 60 });
  }, [org.data, f]);
  const save = useAction(() => api('/organizations/current', { method: 'PATCH', json: f }), [['org']], () => reload());
  const manage = can('org:manage');
  if (!f) return null;
  return (
    <Card>
      <CardTitle icon={<Building2 className="size-4" />}>Organization</CardTitle>
      <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
        <div><Label htmlFor="on">Name</Label><Input id="on" disabled={!manage} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div><Label htmlFor="otz">Default time zone</Label><Select id="otz" className="w-full" disabled={!manage} value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>{ZONES.map((z) => <option key={z}>{z}</option>)}</Select></div>
        <div><Label htmlFor="ttl" hint="10-600 seconds">Command lifetime</Label><Input id="ttl" type="number" min={10} max={600} disabled={!manage} value={f.commandTtlSeconds} onChange={(e) => setF({ ...f, commandTtlSeconds: Number(e.target.value) })} />
          <p className="mt-1 text-xs text-muted">Screens reject instructions older than this, so a delayed command never plays stale content.</p></div>
        <label className="flex items-center gap-2 self-center text-sm"><input type="checkbox" className="accent-brand" disabled={!manage} checked={f.defaultMuted} onChange={(e) => setF({ ...f, defaultMuted: e.target.checked })} />New broadcasts start muted by default</label>
        <div className="sm:col-span-2 flex items-center justify-between gap-3">
          <p className="text-xs text-muted">Allowed providers: {org.data?.settings?.allowedProviders?.join(', ') ?? 'YOUTUBE'}. Other providers become available as their player adapters ship.</p>
          {manage && <Button type="submit" loading={save.isPending}>Save</Button>}
        </div>
        {save.errorText && <div className="sm:col-span-2"><Alert>{save.errorText}</Alert></div>}
        {save.isSuccess && <p className="text-sm text-ok sm:col-span-2" role="status">Saved.</p>}
      </form>
    </Card>
  );
}

function TwoStep() {
  const { me, reload } = useAuth();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const start = useAction(() => api('/auth/mfa/setup', { method: 'POST' }), [], async (r: any) => setSetup({ ...r, qr: await QRCode.toDataURL(r.otpauthUrl, { margin: 1, width: 200 }) }));
  const enable = useAction(() => api('/auth/mfa/enable', { method: 'POST', json: { code } }), [], (r: any) => { setRecovery(r.recoveryCodes); setSetup(null); setCode(''); reload(); });
  const disable = useAction(() => api('/auth/mfa/disable', { method: 'POST', json: { code } }), [], () => { setCode(''); reload(); });
  const on = !!me?.user.mfaEnabled;
  return (
    <Card>
      <CardTitle icon={<ShieldCheck className="size-4" />} action={on ? <Badge tone="green" dot>On</Badge> : <Badge>Off</Badge>}>Two-step sign-in</CardTitle>
      {recovery && (
        <Alert tone="green" title="Two-step sign-in is on. Save these recovery codes now.">
          <span className="block">Each code works once if you lose your authenticator. They will not be shown again.</span>
          <code className="mt-2 grid grid-cols-2 gap-1 font-mono text-xs text-[var(--text)]">{recovery.map((c) => <span key={c}>{c}</span>)}</code>
        </Alert>
      )}
      {!on && !setup && !recovery && (
        <>
          <p className="mb-3 text-sm text-muted">Require a code from an authenticator app (such as Google Authenticator, Microsoft Authenticator or 1Password) when signing in.</p>
          <Button onClick={() => start.mutate(undefined)} loading={start.isPending}>Set up two-step sign-in</Button>
        </>
      )}
      {setup && (
        <div className="flex flex-col gap-4 sm:flex-row">
          <img src={setup.qr} alt="QR code to add ScreenCast to your authenticator app" className="size-[200px] rounded-lg bg-white p-2" />
          <form className="flex-1 space-y-3" onSubmit={(e) => { e.preventDefault(); enable.mutate(undefined); }}>
            <p className="text-sm">Scan the code with your authenticator app, or enter this key manually:</p>
            <code className="block break-all rounded bg-black/5 px-2 py-1 font-mono text-xs dark:bg-white/10">{setup.secret}</code>
            <div><Label htmlFor="c1">6-digit code from the app</Label><Input id="c1" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></div>
            {enable.errorText && <Alert>{enable.errorText}</Alert>}
            <Button type="submit" loading={enable.isPending} disabled={code.trim().length !== 6}>Turn on</Button>
          </form>
        </div>
      )}
      {on && !recovery && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); disable.mutate(undefined); }}>
          <div><Label htmlFor="c2">Code or recovery code</Label><Input id="c2" value={code} onChange={(e) => setCode(e.target.value)} /></div>
          <Button type="submit" variant="outline" loading={disable.isPending} disabled={code.trim().length < 6}>Turn off two-step sign-in</Button>
          {disable.errorText && <div className="w-full"><Alert>{disable.errorText}</Alert></div>}
        </form>
      )}
    </Card>
  );
}

function Sessions() {
  const q = useQuery({ queryKey: ['sessions'], queryFn: () => api<any[]>('/auth/sessions') });
  const revoke = useAction((id: string) => api(`/auth/sessions/${id}`, { method: 'DELETE' }), [['sessions']]);
  return (
    <Card>
      <CardTitle icon={<LaptopMinimal className="size-4" />}>Signed-in sessions</CardTitle>
      <ul className="divide-y divide-[var(--border)] text-sm">
        {(q.data ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-3 py-2">
            <span className="min-w-0 flex-1 truncate" title={s.userAgent ?? ''}>{s.userAgent ?? 'Unknown browser'}</span>
            <span className="text-muted">{s.ip ?? ''}</span>
            <span className="text-muted">active {timeAgo(s.lastUsedAt ?? s.createdAt)}</span>
            <span className="text-muted">expires {fmtDate(s.expiresAt)}</span>
            {s.current ? <Badge tone="blue">This browser</Badge> : <Button size="sm" variant="outline" onClick={() => revoke.mutate(s.id)}>Sign out</Button>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="System Settings" description="Organization defaults and your account security." />
      <div className="grid gap-4 xl:grid-cols-2">
        <OrgSettings />
        <TwoStep />
        <div className="xl:col-span-2"><Sessions /></div>
      </div>
      <p className="mt-4 flex items-center gap-1.5 text-xs text-muted"><KeyRound className="size-3.5" />Integration keys are managed under API Management.</p>
    </>
  );
}
