'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { registerSchema, type RegisterInput } from '@screencast/shared-types';
import { AuthCard } from '@/components/auth-card';
import { Alert, Button, Input, Label } from '@/components/ui';
import { useAuth } from '@/lib/auth';

export default function RegisterPage() {
  const { register: signup } = useAuth();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<RegisterInput>({ resolver: zodResolver(registerSchema) as never });
  const err = (k: keyof RegisterInput) => formState.errors[k] && <p className="mt-1 text-xs text-bad">{formState.errors[k]?.message}</p>;

  return (
    <AuthCard title="Create your organization" subtitle="You will be its Organization Administrator." footer={<>Already have an account? <Link className="font-medium text-brand" href="/login">Sign in</Link></>}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={handleSubmit(async (v) => {
          setError(null);
          try {
            await signup(v);
            router.replace('/dashboard');
          } catch (e) {
            setError((e as Error).message);
          }
        })}
      >
        {error && <Alert title="Could not create account">{error}</Alert>}
        <div>
          <Label htmlFor="name">Your name</Label>
          <Input id="name" autoComplete="name" {...register('name')} />
          {err('name')}
        </div>
        <div>
          <Label htmlFor="org">Organization name</Label>
          <Input id="org" autoComplete="organization" {...register('organizationName')} />
          {err('organizationName')}
        </div>
        <div>
          <Label htmlFor="email">Work email</Label>
          <Input id="email" type="email" autoComplete="email" {...register('email')} />
          {err('email')}
        </div>
        <div>
          <Label htmlFor="password" hint="12+ characters, upper, lower, number">Password</Label>
          <Input id="password" type="password" autoComplete="new-password" {...register('password')} />
          {err('password')}
        </div>
        <Button type="submit" className="w-full" loading={formState.isSubmitting}>Create organization</Button>
        <p className="text-xs text-muted">By continuing you agree to the <Link href="/terms" className="underline">Terms</Link> and <Link href="/privacy" className="underline">Privacy Policy</Link>.</p>
      </form>
    </AuthCard>
  );
}
