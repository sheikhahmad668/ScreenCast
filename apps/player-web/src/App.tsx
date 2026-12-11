import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { Media } from '@screencast/shared-types';
import { API_URL, TEST_ADAPTER_ALLOWED } from './config';
import { clearCredential, loadCredential, saveCredential, SeenCommands, type DeviceCredential } from './storage';
import { claim, pairingStatus, requestCode, type PairingSession } from './pairing';
import { PlayerController, type UiState } from './controller';
import { YouTubeAdapter } from './adapters/youtube';
import { TestPatternAdapter } from './adapters/test-pattern';

const params = new URLSearchParams(location.search);
const useTestAdapter = TEST_ADAPTER_ALLOWED && params.get('testAdapter') === '1';
const orientation = params.get('orientation'); // ?orientation=portrait rotates the stage for portrait-mounted screens
/** Local preview windows (?autoclose=1): the screen switches off when the video ends. */
const autoClose = params.get('autoclose') === '1';
const wallCount = Math.min(4, Math.max(0, Number(params.get('wall')) || 0));
const SCREEN_OFF_MSG = 'scgp:screen-off';

function Brand() {
  return (
    <div className="brand">
      <svg viewBox="0 0 32 32" width="40" height="40" aria-hidden><rect width="32" height="32" rx="9" fill="#2563EB" /><rect x="7" y="9" width="18" height="12" rx="2.5" fill="none" stroke="#fff" strokeWidth="2" /><path d="M13 24h6M16 21v3" stroke="#fff" strokeWidth="2" strokeLinecap="round" /><circle cx="16" cy="15" r="2.2" fill="#fff" /></svg>
      <span>ScreenCast <b>Global Pro</b></span>
    </div>
  );
}

function Pairing({ onPaired }: { onPaired: (c: DeviceCredential) => void }) {
  const [session, setSession] = useState<PairingSession | null>(null);
  const [qr, setQr] = useState('');
  const [status, setStatus] = useState<{ status: string; organizationName?: string; deviceName?: string; consentRequired: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);

  const newCode = useCallback(async () => {
    setStatus(null);
    try {
      const s = await requestCode();
      setSession(s);
      setError(null);
      setQr(await QRCode.toDataURL(s.pairUrl, { margin: 0, width: 512 }));
    } catch (e) {
      setError((e as Error).message);
      setTimeout(newCode, 10_000);
    }
  }, []);
  useEffect(() => void newCode(), [newCode]);

  useEffect(() => {
    if (!session) return;
    const t = setInterval(async () => {
      setLeft(Math.max(0, Math.round((new Date(session.expiresAt).getTime() - Date.now()) / 1000)));
      try {
        const st = await pairingStatus(session);
        setStatus(st);
        if (st.status === 'EXPIRED' || st.status === 'REJECTED') void newCode();
        if (st.status === 'REGISTERED' && !st.consentRequired) await approve(true);
      } catch {
        /* transient network error: keep polling */
      }
    }, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const approve = async (ok: boolean) => {
    if (!session) return;
    try {
      const r = await claim(session, ok);
      if (r.status === 'CLAIMED') onPaired({ deviceId: r.deviceId, organizationId: r.organizationId, screenCode: r.screenCode, token: r.deviceToken });
      else void newCode();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  useEffect(() => document.body.classList.add('show-cursor'), []);

  if (status?.status === 'REGISTERED' && status.consentRequired) {
    return (
      <div className="center"><div className="grid-bg" />
        <div className="card" role="dialog" aria-labelledby="consent-title">
          <h1 id="consent-title" className="big">Allow remote management?</h1>
          <p className="muted"><b style={{ color: '#fff' }}>{status.organizationName}</b> wants to manage this screen as “{status.deviceName}”. It will be able to start and stop online video playback here and see this screen’s status.</p>
          <div className="btns">
            <button onClick={() => approve(true)} autoFocus>Allow</button>
            <button className="secondary" onClick={() => approve(false)}>Decline</button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="center"><div className="grid-bg" />
      <Brand />
      <p className="muted">To pair this screen, open <b>Pair a screen</b> in the dashboard and enter this code, or scan the QR code.</p>
      {session ? <div className="code" data-testid="pairing-code">{session.code}</div> : <p className="muted">Requesting a pairing code…</p>}
      {qr && <img className="qr" src={qr} alt="QR code that opens the pairing page" />}
      {session && <p className="muted">Code expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}. A new code appears automatically.</p>}
      {error && <p className="muted err">{error}</p>}
    </div>
  );
}

function Player({ credential, onRevoked }: { credential: DeviceCredential; onRevoked: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const ctl = useRef<PlayerController | null>(null);
  const [ui, setUi] = useState<UiState | null>(null);
  const [quiet, setQuiet] = useState(false);
  const [off, setOff] = useState(false);

  useEffect(() => {
    const c = new PlayerController({
      credential,
      apiUrl: API_URL,
      container: () => host.current!,
      createAdapter: (p: Media['provider']) => (p === 'YOUTUBE' ? (useTestAdapter ? new TestPatternAdapter(Number(params.get('testDuration')) || null, (params.get('testFail') ?? '').split(',').filter(Boolean)) : new YouTubeAdapter()) : null),
      seen: new SeenCommands(),
      onUi: setUi,
      onRevoked,
    });
    ctl.current = c;
    c.start();
    // Keep the display awake where supported.
    let lock: { release(): Promise<void> } | null = null;
    (navigator as unknown as { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen').then((l) => (lock = l)).catch(() => undefined);
    return () => {
      c.stop();
      void lock?.release();
    };
  }, [credential, onRevoked]);

  // Local preview: when the video has finished, disconnect and switch this screen off.
  useEffect(() => {
    if (!autoClose || ui?.playback !== 'ENDED' || off) return;
    const t = setTimeout(() => {
      ctl.current?.stop();
      setOff(true);
      if (window.parent !== window) window.parent.postMessage({ type: SCREEN_OFF_MSG }, location.origin);
      else if (window.opener) window.close();
    }, 1500); // let the ENDED report reach the server first
    return () => clearTimeout(t);
  }, [ui?.playback, off]);

  useEffect(() => {
    setQuiet(false);
    const t = setTimeout(() => setQuiet(true), 8000);
    return () => clearTimeout(t);
  }, [ui?.connection, ui?.playback, ui?.itemIndex, ui?.fallbackActive]);

  if (off) {
    return (
      <div className="center screen-off" data-testid="screen-off"><p className="muted">Video finished. Screen off.</p></div>
    );
  }
  const showing = ui?.media && ui.playback !== 'IDLE';
  const conn = ui?.connection ?? 'connecting';
  return (
    <div className={`stage ${orientation === 'portrait' ? 'portrait' : ''}`} onClick={() => { if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => undefined); }}>
      <div className="player-host" ref={host} style={{ visibility: showing ? 'visible' : 'hidden' }} />
      {!showing && (
        <div className="center"><div className="grid-bg" />
          <Brand />
          <p className="big" data-testid="screen-name">{ui?.hello?.name ?? 'Connecting…'}</p>
          <p className="muted">{ui?.hello ? `${ui.hello.screenCode} · ${ui.hello.organizationName}` : credential.screenCode}</p>
          <p className="muted" data-testid="waiting">{ui?.deactivated ? 'This screen is deactivated by its administrator.' : conn === 'online' ? 'Ready. Waiting for a broadcast.' : 'Connecting to the control server…'}</p>
          {ui?.error && <p className="muted err">{ui.error.code}: {ui.error.message}</p>}
        </div>
      )}
      {showing && ui?.playback === 'ERROR' && ui.error && (
        <div className="center"><Brand /><p className="big err">This video cannot play here</p><p className="muted">{ui.error.message}</p></div>
      )}
      {ui?.needsTap && (
        <div className="tap"><button onClick={(e) => { e.stopPropagation(); void ctl.current?.tapToPlay(); }}>Tap to start playback</button></div>
      )}
      <div className={`status ${quiet && conn === 'online' ? 'quiet' : ''}`} data-testid="connection" role="status">
        <span className={`dot ${conn === 'online' ? '' : conn}`} />
        {conn === 'online' ? 'Connected' : conn === 'offline' ? (showing ? 'Offline, playback continues' : 'Offline, reconnecting…') : 'Connecting…'}
        {showing && ui?.itemCount ? <span data-testid="playlist-pos">{` · Item ${(ui.itemIndex ?? 0) + 1} of ${ui.itemCount}`}</span> : null}
        {showing && ui?.fallbackActive ? <span data-testid="fallback">{' · Fallback content'}</span> : null}
        {useTestAdapter && ' · TEST ADAPTER'}
      </div>
    </div>
  );
}

/** /player/?wall=N : N local preview screens in one window (credentials were stored by the dashboard). */
function Wall({ count }: { count: number }) {
  const [offCount, setOffCount] = useState(0);
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin === location.origin && e.data?.type === SCREEN_OFF_MSG) setOffCount((n) => n + 1);
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);
  const allOff = offCount >= count;
  useEffect(() => {
    if (!allOff) return;
    const t = setTimeout(() => window.close(), 3000); // closes when the dashboard opened this window
    return () => clearTimeout(t);
  }, [allOff]);
  if (allOff) {
    return (
      <div className="center screen-off" data-testid="wall-off"><p className="big">Video finished</p><p className="muted">All {count} screens are off. You can close this window.</p></div>
    );
  }
  const cols = Math.ceil(Math.sqrt(count));
  const passThrough = ['testAdapter', 'testDuration'].map((k) => (params.get(k) ? `&${k}=${encodeURIComponent(params.get(k)!)}` : '')).join('');
  return (
    <div className="wall" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
      {Array.from({ length: count }, (_, i) => (
        <iframe key={i} title={`Screen ${i + 1}`} src={`${location.pathname}?screen=local${i + 1}&autoclose=1${passThrough}`} allow="autoplay; fullscreen; encrypted-media" />
      ))}
    </div>
  );
}

export function App() {
  if (wallCount > 0) return <Wall count={wallCount} />;
  return <PairedApp />;
}

function PairedApp() {
  const [cred, setCred] = useState<DeviceCredential | null>(() => loadCredential());
  const onRevoked = useCallback(() => {
    clearCredential();
    setCred(null);
  }, []);
  if (!cred) return <Pairing onPaired={(c) => { saveCredential(c); setCred(c); }} />;
  return <Player credential={cred} onRevoked={onRevoked} />;
}
