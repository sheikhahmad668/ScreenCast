import { describe, expect, it, vi } from 'vitest';
import type { PlayerAdapter } from '@screencast/provider-adapters';
import { PlayerController } from './controller';
import { SeenCommands } from './storage';

const ORG = '11111111-1111-4111-8111-111111111111';
const DEV = '22222222-2222-4222-8222-222222222222';
const BC = '33333333-3333-4333-8333-333333333333';
let n = 0;
const uuid = () => `44444444-4444-4444-8444-${String(++n).padStart(12, '0')}`;

function fakeSocket() {
  const handlers: Record<string, (...a: any[]) => void> = {};
  const emitted: [string, any][] = [];
  return {
    handlers,
    emitted,
    on: (ev: string, fn: (...a: any[]) => void) => (handlers[ev] = fn),
    emit: (ev: string, payload: any) => emitted.push([ev, payload]),
    close: vi.fn(),
  };
}
function fakeAdapter(): PlayerAdapter & { calls: string[] } {
  const calls: string[] = [];
  let events: any;
  return {
    calls,
    provider: 'YOUTUBE',
    init: async (_c, e) => void (events = e),
    load: async () => { calls.push('load'); events.onState('PLAYING'); },
    play: async () => void calls.push('play'),
    pause: async () => void calls.push('pause'),
    stop: async () => void calls.push('stop'),
    seek: async () => void calls.push('seek'),
    setVolume: async () => void calls.push('volume'),
    getStatus: () => ({ state: 'PLAYING', positionSeconds: 1, volume: 0, muted: true }),
    destroy: () => void calls.push('destroy'),
  };
}
function cmd(type: string, over: Record<string, unknown> = {}) {
  const now = Date.now();
  return { messageId: uuid(), version: 1, type, organizationId: ORG, deviceId: DEV, broadcastId: BC, issuedAt: new Date(now).toISOString(), expiresAt: new Date(now + 60_000).toISOString(), correlationId: uuid(), payload: {}, ...over };
}
const LOAD = (over = {}) => cmd('LOAD', { payload: { media: { provider: 'YOUTUBE', videoId: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, config: { muted: true } }, ...over });

function setup() {
  const sock = fakeSocket();
  const adapter = fakeAdapter();
  const revoked = vi.fn();
  const c = new PlayerController({
    credential: { deviceId: DEV, organizationId: ORG, screenCode: 'SCR-00000001', token: 't' },
    apiUrl: 'http://x',
    container: () => document.createElement('div'),
    createAdapter: (p) => (p === 'YOUTUBE' ? adapter : null),
    seen: new SeenCommands(sessionStorage),
    onUi: () => undefined,
    onRevoked: revoked,
    socketFactory: () => sock as never,
  });
  c.start();
  const acks = () => sock.emitted.filter(([e]) => e === 'ack').map(([, a]) => a);
  const states = () => sock.emitted.filter(([e]) => e === 'state').map(([, a]) => a);
  return { c, sock, adapter, acks, states, revoked };
}

describe('PlayerController', () => {
  it('acknowledges receipt, executes LOAD and reports PLAYING from the adapter', async () => {
    const { c, adapter, acks, states } = setup();
    const l = LOAD();
    await c.handle(l);
    expect(acks().map((a) => a.status)).toEqual(['RECEIVED', 'EXECUTED']);
    expect(adapter.calls).toContain('load');
    expect(states().at(-1)).toMatchObject({ state: 'PLAYING', broadcastId: BC });
  });

  it('rejects expired, duplicate and misaddressed commands without executing them', async () => {
    const { c, adapter, acks } = setup();
    await c.handle(cmd('PLAY', { expiresAt: new Date(Date.now() - 1).toISOString() }));
    expect(acks()[0]).toMatchObject({ status: 'REJECTED', errorCode: 'COMMAND_EXPIRED' });
    const l = LOAD();
    await c.handle(l);
    await c.handle(l);
    expect(acks().at(-1)).toMatchObject({ status: 'REJECTED', errorCode: 'COMMAND_DUPLICATE' });
    expect(adapter.calls.filter((x) => x === 'load')).toHaveLength(1);
    await c.handle(cmd('STOP', { deviceId: '55555555-5555-4555-8555-555555555555' }));
    expect(acks().at(-1)).toMatchObject({ status: 'REJECTED', errorCode: 'COMMAND_NOT_FOR_DEVICE' });
  });

  it('does not reload content it is already showing on reconnect sync', async () => {
    const { c, adapter } = setup();
    await c.handle(LOAD());
    await c.handle(LOAD({ payload: { media: { provider: 'YOUTUBE', videoId: 'dQw4w9WgXcQ', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }, reason: 'reconnect_sync' } }));
    expect(adapter.calls.filter((x) => x === 'load')).toHaveLength(1);
  });

  it('fails unsupported providers and commands with nothing loaded', async () => {
    const { c, acks } = setup();
    await c.handle(cmd('PAUSE'));
    expect(acks().at(-1)).toMatchObject({ status: 'FAILED', errorCode: 'INVALID_PARAMETER' });
    await c.handle(cmd('LOAD', { payload: { media: { provider: 'VIMEO', videoId: '1', url: 'https://vimeo.com/1' } } }));
    expect(acks().at(-1)).toMatchObject({ status: 'FAILED', errorCode: 'UNSUPPORTED_PROVIDER' });
  });

  it('stops playback and reports IDLE; REVOKE clears the device', async () => {
    vi.useFakeTimers();
    const { c, adapter, states, revoked } = setup();
    await c.handle(LOAD());
    await c.handle(cmd('STOP'));
    expect(adapter.calls).toContain('stop');
    expect(states().at(-1)).toMatchObject({ state: 'IDLE', broadcastId: null });
    await c.handle(cmd('REVOKE', { broadcastId: undefined }));
    vi.runAllTimers();
    expect(revoked).toHaveBeenCalled();
    vi.useRealTimers();
  });
});

describe('PlayerController recovery and playlists', () => {
  const M = (id: string) => ({ provider: 'YOUTUBE', videoId: id, url: `https://www.youtube.com/watch?v=${id}` });
  function scripted(script: (id: string, ev: any) => void, frozen = false) {
    const sock = fakeSocket();
    const loads: string[] = [];
    let events: any;
    let pos = 1;
    const adapter: PlayerAdapter & { setPos: (n: number) => void } = {
      provider: 'YOUTUBE',
      init: async (_c, e) => void (events = e),
      load: async (m) => { loads.push(m.videoId); script(m.videoId, events); },
      play: async () => undefined, pause: async () => undefined, stop: async () => undefined,
      getStatus: () => ({ state: 'PLAYING', positionSeconds: frozen ? pos : pos++, volume: 0, muted: true }),
      destroy: () => undefined,
      setPos: (n) => (pos = n),
    };
    const c = new PlayerController({
      credential: { deviceId: DEV, organizationId: ORG, screenCode: 'SCR-00000001', token: 't' },
      apiUrl: 'http://x', container: () => document.createElement('div'),
      createAdapter: () => adapter, seen: new SeenCommands(sessionStorage), onUi: () => undefined, onRevoked: () => undefined,
      socketFactory: () => sock as never,
      recovery: { retryBaseMs: 10, watchdogIntervalMs: 20, maxRetries: 2 },
    });
    c.start();
    const states = () => sock.emitted.filter(([e]) => e === 'state').map(([, a]) => a);
    return { c, loads, states, adapter, events: () => events };
  }
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('advances through a playlist on ENDED, loops, and reports the item index', async () => {
    const { c, loads, states, events } = scripted((_id, ev) => ev.onState('PLAYING'));
    await c.handle(cmd('LOAD', { payload: { media: M('aaaaaaaaaaa'), playlist: [M('aaaaaaaaaaa'), M('bbbbbbbbbbb')], config: { loop: true } } }));
    expect(states().at(-1)).toMatchObject({ state: 'PLAYING', itemIndex: 0 });
    events().onState('ENDED');
    await wait(0);
    expect(states().at(-1)).toMatchObject({ state: 'PLAYING', itemIndex: 1 });
    events().onState('ENDED');
    await wait(0);
    expect(loads).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'aaaaaaaaaaa']);
    expect(states().at(-1)).toMatchObject({ itemIndex: 0 });
  });

  it('retries transient errors with backoff, then switches to fallback content', async () => {
    const { c, loads, states } = scripted((id, ev) => (id === 'fffffffffff' ? ev.onState('PLAYING') : ev.onError('HTML5_ERROR', 'decoder failed')));
    await c.handle(cmd('LOAD', { payload: { media: M('aaaaaaaaaaa'), fallback: M('fffffffffff') } }));
    await wait(800);
    expect(loads).toEqual(['aaaaaaaaaaa', 'aaaaaaaaaaa', 'aaaaaaaaaaa', 'fffffffffff']);
    const errors = states().filter((s) => s.state === 'ERROR');
    expect(errors).toHaveLength(3);
    expect(errors.every((s) => s.recovering === true)).toBe(true); // server must not treat these as final
    expect(states().at(-1)).toMatchObject({ state: 'PLAYING', fallbackActive: true, broadcastId: BC });
  });

  it('skips an embed-disabled playlist item without retrying it', async () => {
    const { c, loads, states } = scripted((id, ev) => (id === 'aaaaaaaaaaa' ? ev.onError('EMBED_DISABLED', 'no embeds') : ev.onState('PLAYING')));
    await c.handle(cmd('LOAD', { payload: { media: M('aaaaaaaaaaa'), playlist: [M('aaaaaaaaaaa'), M('bbbbbbbbbbb')] } }));
    await wait(700);
    expect(loads).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb']);
    expect(states().at(-1)).toMatchObject({ state: 'PLAYING', itemIndex: 1 });
  });

  it('reloads a frozen player whose position stops advancing', async () => {
    const { c, loads } = scripted((_id, ev) => ev.onState('PLAYING'), true);
    await c.handle(cmd('LOAD', { payload: { media: M('aaaaaaaaaaa') } }));
    await wait(120);
    expect(loads.length).toBeGreaterThan(1);
    c.stop();
  });
});
