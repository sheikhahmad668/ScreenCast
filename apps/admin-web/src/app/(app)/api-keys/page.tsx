'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, KeyRound, Trash2 } from 'lucide-react';
import { API_KEY_SCOPES } from '@screencast/shared-types';
import { api } from '@/lib/api';
import { useAction } from '@/lib/mutate';
import { fmtDate, timeAgo } from '@/lib/utils';
import { Alert, Badge, Button, Card, CardTitle, Empty, Input, Label, PageHeader, Select } from '@/components/ui';

const SCOPE_HELP: Record<string, string> = {
  'devices:read': 'List screens and their status',
  'broadcasts:read': 'List broadcasts and delivery status',
  'broadcasts:manage': 'Create, start and stop broadcasts',
  'broadcasts:control': 'Play, pause, seek and volume',
  'analytics:read': 'Read reports',
};

export default function ApiKeysPage() {
  const q = useQuery({ queryKey: ['api-keys'], queryFn: () => api<any[]>('/api-keys') });
  const [f, setF] = useState({ name: '', scopes: ['devices:read', 'broadcasts:read'] as string[], expiresInDays: '365' });
  const [secret, setSecret] = useState<string | null>(null);
  const create = useAction(() => api('/api-keys', { method: 'POST', json: { name: f.name, scopes: f.scopes, expiresInDays: f.expiresInDays ? Number(f.expiresInDays) : undefined } }), [['api-keys']], (r: any) => { setSecret(r.key); setF({ ...f, name: '' }); });
  const revoke = useAction((id: string) => api(`/api-keys/${id}`, { method: 'DELETE' }), [['api-keys']]);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return (
    <>
      <PageHeader title="API Management" description="Keys let your own systems (a CMS, building automation) use the ScreenCast API. Each key is limited to the scopes you pick." />
      <div className="grid gap-4 xl:grid-cols-[1fr_1fr]">
        <Card>
          <CardTitle icon={<KeyRound className="size-4" />}>Create a key</CardTitle>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); create.mutate(undefined); }}>
            <div><Label htmlFor="kn">Name</Label><Input id="kn" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Signage CMS" /></div>
            <fieldset><legend className="mb-1.5 text-sm font-medium">Scopes</legend>
              {API_KEY_SCOPES.map((s) => (
                <label key={s} className="flex items-center gap-2 py-0.5 text-sm"><input type="checkbox" className="accent-brand" checked={f.scopes.includes(s)} onChange={() => setF({ ...f, scopes: f.scopes.includes(s) ? f.scopes.filter((x) => x !== s) : [...f.scopes, s] })} /><code className="text-xs">{s}</code><span className="text-muted">{SCOPE_HELP[s]}</span></label>
              ))}
            </fieldset>
            <div><Label htmlFor="ke">Expires</Label><Select id="ke" value={f.expiresInDays} onChange={(e) => setF({ ...f, expiresInDays: e.target.value })}><option value="30">In 30 days</option><option value="90">In 90 days</option><option value="365">In 1 year</option><option value="">Never</option></Select></div>
            <Button type="submit" loading={create.isPending} disabled={!f.name.trim() || !f.scopes.length}>Create key</Button>
            {create.errorText && <Alert>{create.errorText}</Alert>}
          </form>
          {secret && (
            <div className="mt-4"><Alert tone="green" title="Copy this key now. It is shown only once.">
              <span className="flex items-center gap-2"><code className="min-w-0 flex-1 break-all rounded bg-black/5 px-2 py-1 text-xs dark:bg-white/10">{secret}</code><Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(secret)}><Copy className="size-4" />Copy</Button></span>
            </Alert></div>
          )}
        </Card>
        <Card>
          <CardTitle>Using a key</CardTitle>
          <p className="mb-2 text-sm text-muted">Send it in the <code>x-api-key</code> header. Keys work on the screens, broadcasts and analytics endpoints only; account, team and billing endpoints always need a signed-in user.</p>
          <pre className="overflow-x-auto rounded-lg bg-black/5 p-3 text-xs dark:bg-white/5">{`curl -H "x-api-key: sgk_…" \\\n  ${origin}/api/v1/devices?connection=ONLINE`}</pre>
          <p className="mt-2 text-sm text-muted">Full reference: <a className="text-brand" href="/api/docs" target="_blank" rel="noreferrer">OpenAPI docs</a>.</p>
        </Card>
      </div>
      <Card className="mt-4 overflow-x-auto p-0">
        {!q.data?.length ? <Empty icon={<KeyRound className="size-8" />} title="No API keys" /> : (
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted"><tr className="border-b border-line"><th className="px-4 py-2.5">Name</th><th className="px-3">Key</th><th className="px-3">Scopes</th><th className="px-3">Last used</th><th className="px-3">Expires</th><th className="px-3">Status</th><th /></tr></thead>
            <tbody>
              {q.data.map((k) => (
                <tr key={k.id} className="border-b border-line last:border-0">
                  <td className="px-4 py-2.5 font-medium">{k.name}</td>
                  <td className="px-3 font-mono text-xs text-muted">{k.prefix}…</td>
                  <td className="px-3"><div className="flex flex-wrap gap-1">{k.scopes.map((s: string) => <Badge key={s}>{s}</Badge>)}</div></td>
                  <td className="px-3 text-muted">{timeAgo(k.lastUsedAt)}</td>
                  <td className="px-3 text-muted">{k.expiresAt ? fmtDate(k.expiresAt) : 'never'}</td>
                  <td className="px-3">{k.revokedAt ? <Badge tone="red">Revoked</Badge> : k.expiresAt && new Date(k.expiresAt) < new Date() ? <Badge tone="amber">Expired</Badge> : <Badge tone="green" dot>Active</Badge>}</td>
                  <td className="px-3 text-right">{!k.revokedAt && <Button size="sm" variant="ghost" aria-label={`Revoke ${k.name}`} onClick={() => { if (confirm(`Revoke "${k.name}"? Systems using it stop working immediately.`)) revoke.mutate(k.id); }}><Trash2 className="size-4" /></Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      {revoke.errorText && <div className="mt-3"><Alert>{revoke.errorText}</Alert></div>}
    </>
  );
}
