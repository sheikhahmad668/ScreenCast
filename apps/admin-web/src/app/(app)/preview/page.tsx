'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { MonitorPlay } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Alert, Button, Card, CardTitle, Input, Label, PageHeader } from '@/components/ui';

interface LocalScreen { deviceId: string; screenCode: string; name: string; organizationId: string; deviceToken: string }
type Phase = 'idle' | 'checking' | 'creating' | 'connecting' | 'starting' | 'playing' | 'error';

const PHASE_TEXT: Record<Phase, string> = {
  idle: '',
  checking: 'Checking the video…',
  creating: 'Creating the screens…',
  connecting: 'Waiting for the screens to connect…',
  starting: 'Starting the broadcast…',
  playing: 'Playing. The screens switch off by themselves when the video ends.',
  error: '',
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Preview on this computer: type a link and a number of screens (up to 4). The screens are created
 * and paired automatically as player windows on this computer, play the video once, and switch off
 * when it ends. Only available in the local one-click setup.
 */
export default function PreviewPage() {
  const { can } = useAuth();
  const features = useQuery({ queryKey: ['features'], queryFn: () => api<{ localScreens: boolean; localScreenLimit: number }>('/system/features') });
  const limit = features.data?.localScreenLimit ?? 4;
  const [url, setUrl] = useState('');
  const [count, setCount] = useState(2);
  const [sound, setSound] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [broadcastId, setBroadcastId] = useState<string | null>(null);
  const busy = ['checking', 'creating', 'connecting', 'starting'].includes(phase);

  const run = async () => {
    setError(null);
    setBroadcastId(null);
    // Open the window inside the click so the browser does not block it as a pop-up.
    const win = window.open('about:blank', 'scgp-preview', 'width=1280,height=760');
    try {
      setPhase('checking');
      const report = await api<{ broadcastable: boolean; reasons?: string[]; title?: string }>('/videos/validate', { method: 'POST', json: { url } });
      if (!report.broadcastable) throw new Error(report.reasons?.join(' ') || 'This video cannot be broadcast.');

      setPhase('creating');
      const { screens } = await api<{ screens: LocalScreen[] }>('/devices/local-screens', { method: 'POST', json: { count } });
      screens.forEach((s, i) => {
        // The player (same origin, behind the local gateway) reads its credential from this key.
        localStorage.setItem(`scgp.device.v1.local${i + 1}`, JSON.stringify({ deviceId: s.deviceId, organizationId: s.organizationId, screenCode: s.screenCode, token: s.deviceToken }));
        localStorage.removeItem(`scgp.seen.v1.local${i + 1}`);
      });
      if (!win || win.closed) throw new Error('Your browser blocked the screen window. Allow pop-ups for this site and try again.');
      win.location.href = `/player/?wall=${screens.length}`;

      setPhase('connecting');
      const ids = screens.map((s) => s.deviceId);
      const until = Date.now() + 60_000;
      for (;;) {
        const rows = await Promise.all(ids.map((id) => api<{ liveStatus?: { connection?: string } }>(`/devices/${id}`)));
        if (rows.every((r) => r.liveStatus?.connection === 'ONLINE')) break;
        if (Date.now() > until) throw new Error('The screens did not connect within a minute. Is the screen window still open?');
        await sleep(1000);
      }

      setPhase('starting');
      const b = await api<{ id: string }>('/broadcasts', {
        method: 'POST',
        json: {
          name: `Preview on this computer (${screens.length} screen${screens.length > 1 ? 's' : ''})`,
          url,
          targets: { deviceIds: ids },
          config: { muted: !sound, loop: false },
          startImmediately: true,
          contentAuthorized: true,
        },
      });
      setBroadcastId(b.id);
      setPhase('playing');
    } catch (e) {
      setPhase('error');
      setError((e as Error).message);
    }
  };

  if (features.data && !features.data.localScreens) {
    return (
      <div className="space-y-6">
        <PageHeader title="Preview on this computer" />
        <Alert tone="amber" title="Not available on this installation">This preview runs only in the local one-click setup. Pair real screens from All Screens instead.</Alert>
      </div>
    );
  }

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Preview on this computer" description="Type a video link and how many screens you want. The screens are created on this computer automatically, play the video once, and switch off when it ends." />
      <Card className="space-y-4">
        <CardTitle icon={<MonitorPlay className="size-4" />}>Quick preview</CardTitle>
        <div>
          <Label htmlFor="pv-url">Video link</Label>
          <Input id="pv-url" placeholder="https://youtu.be/..." value={url} onChange={(e) => setUrl(e.target.value)} disabled={busy} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="pv-count" hint={`1 to ${limit}`}>Number of screens</Label>
            <Input id="pv-count" type="number" min={1} max={limit} value={count} onChange={(e) => setCount(Math.min(limit, Math.max(1, Number(e.target.value) || 1)))} disabled={busy} />
          </div>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} disabled={busy} />
            Play sound (you may need to click the screen window once)
          </label>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} disabled={busy} />
          I am authorized to display this content.
        </label>
        <p className="text-sm text-muted">
          Each screen plays the real video from the provider, so this preview is limited to {limit} screens on one computer. To test large numbers of screens, use the simulated-screen load test (no video traffic) described in docs/TESTING.md.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={run} loading={busy} disabled={!url.trim() || !authorized || busy || !can('devices:manage') || !can('broadcasts:manage')}>Create screens and play</Button>
          {phase !== 'idle' && phase !== 'error' && <span className="text-sm text-muted" role="status" data-testid="preview-phase">{PHASE_TEXT[phase]}</span>}
        </div>
        {error && <Alert tone="red" title="The preview could not start">{error}</Alert>}
        {broadcastId && (
          <Alert tone="green" title="Broadcast started">
            Watch the screens in the new window. <Link className="underline" href={`/broadcasts/${broadcastId}`}>Open the broadcast</Link> to see each screen confirm playback.
          </Alert>
        )}
      </Card>
    </div>
  );
}
