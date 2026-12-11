'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Loader2, MonitorSmartphone } from 'lucide-react';
import { registerDeviceSchema, type RegisterDeviceInput } from '@screencast/shared-types';
import { api } from '@/lib/api';
import { Alert, Button, Card, Input, Label, PageHeader } from '@/components/ui';

function PairInner() {
  const code = useSearchParams().get('code') ?? '';
  const [error, setError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<{ pairingId: string } | null>(null);
  const { register, handleSubmit, formState, reset } = useForm<RegisterDeviceInput>({ resolver: zodResolver(registerDeviceSchema) as never, defaultValues: { pairingCode: code } });
  useEffect(() => reset({ pairingCode: code }), [code, reset]);
  const status = useQuery({
    queryKey: ['pairing', pairing?.pairingId],
    queryFn: () => api(`/devices/pairing/${pairing!.pairingId}`),
    enabled: !!pairing,
    refetchInterval: (q) => (q.state.data?.status === 'CLAIMED' || q.state.data?.status === 'REJECTED' || q.state.data?.status === 'EXPIRED' ? false : 2000),
  });
  const st = status.data?.status;
  const err = (k: keyof RegisterDeviceInput) => formState.errors[k] && <p className="mt-1 text-xs text-bad">{formState.errors[k]?.message as string}</p>;

  return (
    <>
      <PageHeader title="Pair a screen" description="Open /player on the display. It shows an 8-character code and a QR code that opens this page." />
      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Card>
          {!pairing ? (
            <form noValidate className="grid gap-4 sm:grid-cols-2" onSubmit={handleSubmit(async (v) => {
              setError(null);
              const clean = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x !== undefined && !(typeof x === 'number' && Number.isNaN(x))));
              try {
                setPairing(await api('/devices/register', { method: 'POST', json: clean }));
              } catch (e) {
                setError((e as Error).message);
              }
            })}>
              {error && <div className="sm:col-span-2"><Alert title="Could not register this code">{error}</Alert></div>}
              <div className="sm:col-span-2">
                <Label htmlFor="code">Pairing code shown on the screen</Label>
                <Input id="code" placeholder="ABCD-2345" className="h-14 text-center font-mono text-2xl uppercase tracking-[.3em]" autoComplete="off" {...register('pairingCode')} />
                {err('pairingCode')}
              </div>
              <div className="sm:col-span-2"><Label htmlFor="name">Screen name</Label><Input id="name" placeholder="Lobby display, 2nd floor" {...register('name')} />{err('name')}</div>
              <div><Label htmlFor="country">Country</Label><Input id="country" {...register('country')} /></div>
              <div><Label htmlFor="city">City</Label><Input id="city" {...register('city')} /></div>
              <div className="sm:col-span-2"><Label htmlFor="loc" hint="optional, entered by you">Physical location</Label><Input id="loc" placeholder="Building A, reception" {...register('locationLabel')} /></div>
              {Object.keys(formState.errors).length > 0 && <p className="sm:col-span-2 text-xs text-bad">Check the highlighted fields.</p>}
              <div><Label htmlFor="lat" hint="optional">Latitude</Label><Input id="lat" type="number" step="any" {...register('latitude', { setValueAs: (v) => (v === '' || v === null ? undefined : Number(v)) })} />{err('latitude')}</div>
              <div><Label htmlFor="lng" hint="optional">Longitude</Label><Input id="lng" type="number" step="any" {...register('longitude', { setValueAs: (v) => (v === '' || v === null ? undefined : Number(v)) })} />{err('longitude')}</div>
              <div className="sm:col-span-2"><Button type="submit" loading={formState.isSubmitting}><MonitorSmartphone className="size-4" />Register screen</Button></div>
            </form>
          ) : (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              {st === 'CLAIMED' ? (
                <>
                  <CheckCircle2 className="size-12 text-ok" />
                  <p className="text-lg font-semibold">Screen paired</p>
                  <p className="text-sm text-muted">The device approved remote management and is connecting now.</p>
                  <div className="flex gap-2"><Link href={`/screens/${status.data.deviceId}`}><Button>Open screen</Button></Link><Button variant="outline" onClick={() => { setPairing(null); reset({ pairingCode: '' }); }}>Pair another</Button></div>
                </>
              ) : st === 'REJECTED' ? (
                <Alert title="The device owner declined">Remote management was declined on the screen. No device was registered.</Alert>
              ) : st === 'EXPIRED' ? (
                <Alert title="Pairing expired">The code expired before the screen approved it. Use the new code shown on the screen.</Alert>
              ) : (
                <>
                  <Loader2 className="size-10 animate-spin text-brand" />
                  <p className="text-lg font-semibold">Waiting for approval on the screen</p>
                  <p className="max-w-sm text-sm text-muted">Someone at the display must confirm that your organization may manage it. This protects screens from being taken over with a photographed code.</p>
                </>
              )}
            </div>
          )}
        </Card>
        <Card className="text-sm">
          <h2 className="mb-3 font-semibold">How pairing works</h2>
          <ol className="list-decimal space-y-2 pl-5 text-muted">
            <li>On the display, open <code>/player</code> in a browser (kiosk mode recommended).</li>
            <li>Enter the code it shows, or scan its QR code with your phone.</li>
            <li>Approve on the screen. Codes expire after 10 minutes and work once.</li>
            <li>The screen receives its own credential and connects securely.</li>
          </ol>
          <p className="mt-4 text-xs text-muted">Location is only what you type here. Screens never send their GPS position.</p>
        </Card>
      </div>
    </>
  );
}

export default function PairPage() {
  return <Suspense><PairInner /></Suspense>;
}
