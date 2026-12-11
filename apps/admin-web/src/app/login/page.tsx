'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema, type LoginInput } from '@screencast/shared-types';
import { AuthCard } from '@/components/auth-card';
import { Alert, Button, Input, Label } from '@/components/ui';
import { useAuth } from '@/lib/auth';

function LoginForm() {
  const { login, loginMfa, me } = useAuth();
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const next = useSearchParams().get('next') || '/dashboard';
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<LoginInput>({ resolver: zodResolver(loginSchema) as never });
  useEffect(() => {
    if (me) router.replace(safeNext);
  }, [me, router, safeNext]);

  if (mfaToken)
    return (
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          setBusy(true);
          try {
            await loginMfa(mfaToken, code.trim());
            router.replace(safeNext);
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {error && <Alert title="Verification failed">{error}</Alert>}
        <p className="text-sm text-muted">Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
        <div>
          <Label htmlFor="code">Verification code</Label>
          <Input id="code" autoFocus autoComplete="one-time-code" inputMode="text" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" />
        </div>
        <Button type="submit" className="w-full" loading={busy} disabled={code.trim().length < 6}>Verify and sign in</Button>
        <button type="button" className="w-full text-sm text-muted hover:underline" onClick={() => { setMfaToken(null); setCode(''); }}>Use a different account</button>
      </form>
    );

  return (
    <form
      noValidate
      onSubmit={handleSubmit(async (v) => {
        setError(null);
        try {
          const mfa = await login(v.email, v.password);
          if (mfa) setMfaToken(mfa.mfaToken);
          else router.replace(safeNext);
        } catch (e) {
          setError((e as Error).message);
        }
      })}
      className="space-y-4"
    >
      {error && <Alert title="Sign in failed">{error}</Alert>}
      <div>
        <Label htmlFor="email">Work email</Label>
        <Input id="email" type="email" autoComplete="email" {...register('email')} aria-invalid={!!formState.errors.email} />
        {formState.errors.email && <p className="mt-1 text-xs text-bad">{formState.errors.email.message}</p>}
      </div>
      <div>
        <Label htmlFor="password">Password</Label>
        <Input id="password" type="password" autoComplete="current-password" {...register('password')} />
      </div>
      <Button type="submit" className="w-full" loading={formState.isSubmitting}>Sign in</Button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <AuthCard title="Welcome back" subtitle="Sign in to manage your screens." footer={<>New to ScreenCast? <Link className="font-medium text-brand" href="/register">Create an organization</Link></>}>
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthCard>
  );
}
