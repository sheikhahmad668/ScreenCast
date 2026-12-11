'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AuthCard } from '@/components/auth-card';
import { Alert, Button, Input, Label, Skeleton } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

function Accept() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const { adopt } = useAuth();
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!token) return setError('This invitation link is incomplete.');
    api('/invitations/preview', { method: 'POST', json: { token } }).then(setInfo).catch((e) => setError(e.message));
  }, [token]);
  if (error && !info) return <Alert title="Invitation not available">{error} Ask your administrator for a new link.</Alert>;
  if (!info) return <Skeleton className="h-40" />;
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      setError(null);
      try {
        const r = await api<{ accessToken: string }>('/invitations/accept', { method: 'POST', json: { token, name: info.existingAccount ? undefined : name, password } });
        await adopt(r.accessToken);
        router.replace('/dashboard');
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setBusy(false);
      }
    }}>
      <p className="text-sm">You were invited to join <b>{info.organizationName}</b> as <b>{info.role}</b>, using <b>{info.email}</b>.</p>
      {error && <Alert>{error}</Alert>}
      {!info.existingAccount && <div><Label htmlFor="n">Your name</Label><Input id="n" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></div>}
      <div>
        <Label htmlFor="p" hint={info.existingAccount ? 'your existing password' : 'at least 12 characters, with letters and numbers'}>{info.existingAccount ? 'Password' : 'Choose a password'}</Label>
        <Input id="p" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={info.existingAccount ? 'current-password' : 'new-password'} />
      </div>
      <Button type="submit" className="w-full" loading={busy} disabled={!password || (!info.existingAccount && !name.trim())}>Join organization</Button>
    </form>
  );
}

export default function InvitePage() {
  return (
    <AuthCard title="Accept invitation" subtitle="Join your team on ScreenCast Global Pro." footer={<>Already a member? <Link className="font-medium text-brand" href="/login">Sign in</Link></>}>
      <Suspense><Accept /></Suspense>
    </AuthCard>
  );
}
