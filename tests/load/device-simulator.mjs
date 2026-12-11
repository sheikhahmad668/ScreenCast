/**
 * Control-plane load test against YOUR OWN staging API (never production, never a third party).
 *
 * Opens one Socket.IO connection per simulated screen, spread across worker processes and API
 * endpoints, and behaves like a real player: heartbeats every 30 s (jittered), RECEIVED/EXECUTED
 * acks and PLAYING/PAUSED/IDLE state reports. No video provider is ever contacted.
 *
 * Scenario and measurements:
 *   1. connection ramp (rate, failures)
 *   2. broadcast to every screen: API latency, LOAD fan-out time, time until the API reports
 *      device-confirmed playback for all connected screens
 *   3. pause all: time until every screen received PAUSE
 *   4. reconnect storm (optional): every screen drops and reconnects; time until all are back
 *      online and re-synced with a fresh LOAD
 *   5. stop all: time until every screen received STOP
 *      (or, with --play-seconds N: play N seconds, then every screen reports ENDED once and
 *      switches off, like the real player's auto switch-off)
 *
 *   node tests/load/device-simulator.mjs --devices /tmp/load.json --api http://localhost:4000[,http://localhost:4001]
 *        [--workers 4] [--ramp 1000] [--storm] [--play-seconds 20] [--out result.json] [--url https://youtu.be/...]
 */
import { fork } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] === undefined ? 'true' : all[i + 1]]] : acc), []),
);

if (process.env.SIM_WORKER) await worker();
else await main();

// ───────────────────────────────── coordinator ─────────────────────────────────
async function main() {
  const seed = JSON.parse(readFileSync(args.devices ?? '/tmp/load-devices.json', 'utf8'));
  const apis = (args.api ?? 'http://localhost:4000').split(',');
  const nWorkers = Number(args.workers ?? 4);
  const ramp = Number(args.ramp ?? 1000);
  const N = seed.devices.length;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const totals = () => workers.reduce((t, w) => ({ connected: t.connected + w.s.connected, failed: t.failed + w.s.failed, retries: t.retries + (w.s.retries ?? 0), ended: t.ended + (w.s.ended ?? 0), rssMb: t.rssMb + (w.s.rssMb ?? 0), cmd: mergeCmd(t.cmd, w.s.cmd) }), { connected: 0, failed: 0, retries: 0, ended: 0, rssMb: 0, cmd: {} });
  const mergeCmd = (a, b) => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b ?? {})) out[k] = { n: (out[k]?.n ?? 0) + v.n, last: Math.max(out[k]?.last ?? 0, v.last) };
    return out;
  };
  const workers = [];
  const per = Math.ceil(N / nWorkers);
  for (let w = 0; w < nWorkers; w++) {
    const slice = seed.devices.slice(w * per, (w + 1) * per);
    const child = fork(fileURLToPath(import.meta.url), [], { env: { ...process.env, SIM_WORKER: '1' }, execArgv: ['--max-old-space-size=4096'] });
    const entry = { child, seq: 0, s: { connected: 0, failed: 0, cmd: {} } };
    child.on('message', (m) => {
      if (m.type === 'stats') {
        entry.s = m.stats;
        entry.seq = m.seq;
      }
    });
    child.send({ type: 'init', devices: slice, apis, ramp: Math.max(1, Math.round(ramp / nWorkers)), offset: w });
    workers.push(entry);
  }
  const broadcastAll = (msg) => workers.forEach((w) => w.child.send(msg));
  const resetAll = async () => {
    broadcastAll({ type: 'reset' });
    await refresh();
  };
  // Every number comes from a fresh report of EVERY worker (never a cached one).
  let seq = 0;
  const refresh = async () => {
    const want = ++seq;
    broadcastAll({ type: 'report', seq: want });
    const until = Date.now() + 30_000;
    while (workers.some((w) => w.seq < want) && Date.now() < until) await sleep(20);
    return totals();
  };
  const result = { devices: N, workers: nWorkers, apis: apis.length };

  // 1. ramp
  const t0 = Date.now();
  broadcastAll({ type: 'connect' });
  let t = await refresh();
  while (t.connected + t.failed < N && Date.now() - t0 < 600_000) {
    await sleep(1000);
    t = await refresh();
    process.stdout.write(`\r  connected ${t.connected}/${N}, failed ${t.failed}   `);
  }
  console.log('');
  result.connected = t.connected;
  result.connectFailed = t.failed;
  result.connectRetries = t.retries;
  result.connectSeconds = +((Date.now() - t0) / 1000).toFixed(1);
  console.log(`connections: ${t.connected}/${N} ok, ${t.failed} failed, ${t.retries} retried, ${result.connectSeconds}s`);

  const call = async (method, path, body, token) => {
    const r = await fetch(`${apis[0]}/api/v1${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    try {
      return JSON.parse(text);
    } catch {
      return { status: r.status, text };
    }
  };
  const login = await call('POST', '/auth/login', seed.admin);
  if (!login.accessToken) throw new Error(`login failed: ${JSON.stringify(login)}`);
  await sleep(3000); // let presence settle
  const waitCmd = async (type, target, since, limitMs) => {
    let s = await refresh();
    while ((s.cmd[type]?.n ?? 0) < target && Date.now() - since < limitMs) {
      await sleep(250);
      s = await refresh();
    }
    return { n: s.cmd[type]?.n ?? 0, lastMs: (s.cmd[type]?.last ?? since) - since };
  };

  // 2. broadcast
  await resetAll();
  const b0 = Date.now();
  const bc = await call('POST', '/broadcasts', { name: `[LOAD TEST] fan-out ${N}`, url: args.url ?? 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', targets: { allDevices: true }, confirmOrgWide: true, contentAuthorized: true }, login.accessToken);
  result.broadcastApiMs = Date.now() - b0;
  if (!bc.id) throw new Error(`broadcast failed: ${JSON.stringify(bc)}`);
  const load = await waitCmd('LOAD', t.connected, b0, 180_000);
  result.loadReceived = load.n;
  result.loadFanoutMs = load.lastMs;
  let summary;
  while (Date.now() - b0 < 600_000) {
    summary = (await call('GET', `/broadcasts/${bc.id}/status`, undefined, login.accessToken)).summary;
    if (summary?.confirmedPlayback >= t.connected) break;
    await sleep(500);
  }
  result.confirmedPlayback = summary?.confirmedPlayback ?? 0;
  result.confirmSeconds = +((Date.now() - b0) / 1000).toFixed(1);
  console.log(`broadcast: API ${result.broadcastApiMs} ms, LOAD at ${load.n}/${t.connected} by ${load.lastMs} ms, confirmed playback ${result.confirmedPlayback} in ${result.confirmSeconds}s`);

  // 3. pause
  const p0 = Date.now();
  const pr = await call('POST', `/broadcasts/${bc.id}/pause`, {}, login.accessToken);
  result.pauseApiMs = Date.now() - p0;
  const pause = await waitCmd('PAUSE', t.connected, p0, 120_000);
  result.pauseReceived = pause.n;
  result.pauseFanoutMs = pause.lastMs;
  console.log(`pause: API ${result.pauseApiMs} ms (${pr.sent ?? '?'} sent), PAUSE at ${pause.n}/${t.connected} by ${pause.lastMs} ms`);
  await call('POST', `/broadcasts/${bc.id}/play`, {}, login.accessToken);
  await sleep(2000);

  // 4. reconnect storm
  if (args.storm) {
    await resetAll();
    const s0 = Date.now();
    broadcastAll({ type: 'storm' });
    const resync = await waitCmd('LOAD', t.connected, s0, 600_000);
    let after = await refresh();
    while (after.connected < t.connected && Date.now() - s0 < 600_000) {
      await sleep(500);
      after = await refresh();
    }
    result.stormReconnected = after.connected;
    result.stormRetries = after.retries - t.retries;
    result.stormResynced = resync.n;
    result.stormSeconds = +(resync.lastMs / 1000).toFixed(1);
    console.log(`reconnect storm: ${after.connected} back online, ${resync.n} re-synced with a fresh LOAD in ${result.stormSeconds}s`);
  }

  // 5a. play once, then end and switch off (--play-seconds N): every screen reports ENDED once
  //     and disconnects, like the real player's auto switch-off.
  if (args['play-seconds']) {
    const secs = Number(args['play-seconds']);
    console.log(`playing for ${secs}s, then every screen reports ENDED and switches off...`);
    await sleep(secs * 1000);
    const e0 = Date.now();
    broadcastAll({ type: 'end' });
    let s = await refresh();
    while ((s.ended ?? 0) < t.connected && Date.now() - e0 < 300_000) {
      await sleep(500);
      s = await refresh();
    }
    result.ended = s.ended ?? 0;
    result.endSeconds = +((Date.now() - e0) / 1000).toFixed(1);
    // Server view: how many screens of this org are still online after the switch-off.
    let online = -1;
    while (Date.now() - e0 < 300_000) {
      online = (await call('GET', '/devices?pageSize=1&connection=ONLINE', undefined, login.accessToken)).total ?? -1;
      if (online === 0) break;
      await sleep(1000);
    }
    result.serverOnlineAfterSwitchOff = online;
    result.switchOffSeconds = +((Date.now() - e0) / 1000).toFixed(1);
    const st = (await call('GET', `/broadcasts/${bc.id}/status`, undefined, login.accessToken)).summary;
    result.broadcastSummaryAfterEnd = st;
    console.log(`end: ${result.ended}/${t.connected} reported ENDED and switched off in ${result.endSeconds}s; server shows ${online} online after ${result.switchOffSeconds}s`);
    const health = await call('GET', '/system/health/details', undefined, login.accessToken);
    result.serverIngest = health.realtime?.ingest;
    result.serverMemory = health.memory;
    console.log(JSON.stringify(result));
    if (args.out) writeFileSync(args.out, JSON.stringify(result, null, 2));
    broadcastAll({ type: 'close' });
    await sleep(1500);
    process.exit(0);
  }

  // 5. stop
  await resetAll();
  const x0 = Date.now();
  await call('POST', `/broadcasts/${bc.id}/stop`, {}, login.accessToken);
  result.stopApiMs = Date.now() - x0;
  const stop = await waitCmd('STOP', t.connected, x0, 120_000);
  result.stopReceived = stop.n;
  result.stopFanoutMs = stop.lastMs;
  console.log(`stop: API ${result.stopApiMs} ms, STOP at ${stop.n}/${t.connected} by ${stop.lastMs} ms`);

  const health = await call('GET', '/system/health/details', undefined, login.accessToken);
  result.serverIngest = health.realtime?.ingest;
  broadcastAll({ type: 'close' });
  await sleep(1500);
  console.log(JSON.stringify(result));
  if (args.out) writeFileSync(args.out, JSON.stringify(result, null, 2));
  process.exit(0);
}

// ───────────────────────────────── worker ─────────────────────────────────
async function worker() {
  const { io } = await import('socket.io-client');
  let cfg;
  const sockets = [];
  const stats = { connected: 0, failed: 0, retries: 0, cmd: {} };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Like the real player, a failed connection is retried with jittered backoff (up to 5 tries).
  // `retries` counts those retries; `failed` counts screens that never got through.
  const open = (d, i, attempt = 0) => {
    const api = cfg.apis[(i + cfg.offset) % cfg.apis.length];
    const s = io(`${api}/device`, { path: '/realtime', transports: ['websocket'], auth: { token: d.token }, reconnection: false, forceNew: true, timeout: 60_000 });
    s.on('hello', () => {
      stats.connected++;
      s.__counted = true;
    });
    s.on('connect_error', () => {
      clearTimeout(s.__hb);
      s.close();
      if (attempt >= 5) return stats.failed++;
      stats.retries++;
      setTimeout(() => (sockets[i] = open(d, i, attempt + 1)), 1000 * 2 ** attempt * (0.5 + Math.random()));
    });
    s.on('disconnect', () => {
      if (s.__counted) stats.connected--;
      s.__counted = false;
    });
    s.on('cmd', (c) => {
      const e = (stats.cmd[c.type] ??= { n: 0, last: 0 });
      e.n++;
      e.last = Date.now();
      s.emit('ack', { messageId: c.messageId, status: 'RECEIVED' });
      s.emit('ack', { messageId: c.messageId, status: 'EXECUTED' });
      if (c.broadcastId) s.__bid = c.broadcastId;
      const state = { LOAD: 'PLAYING', PLAY: 'PLAYING', PAUSE: 'PAUSED', STOP: 'IDLE', EMERGENCY_STOP: 'IDLE' }[c.type];
      if (state) s.emit('state', { state, broadcastId: state === 'IDLE' ? undefined : c.broadcastId, positionSeconds: 0 });
    });
    // Real players send a heartbeat every 30 s; jitter spreads them like real fleets.
    const hb = setTimeout(function beat() {
      if (s.connected) s.emit('hb', { rttMs: 20, playerVersion: 'load-sim', resolution: '1920x1080' });
      s.__hb = setTimeout(beat, 30_000);
    }, Math.random() * 30_000);
    s.__hb = hb;
    return s;
  };
  const connectAll = async (devices) => {
    for (let i = 0; i < devices.length; i++) {
      sockets[i] = open(devices[i], i);
      if ((i + 1) % cfg.ramp === 0) await sleep(1000);
    }
  };

  process.on('message', async (m) => {
    if (m.type === 'init') cfg = m;
    if (m.type === 'connect') await connectAll(cfg.devices);
    if (m.type === 'report') {
      stats.rssMb = Math.round(process.memoryUsage().rss / 1e6);
      process.send({ type: 'stats', stats, seq: m.seq });
    }
    if (m.type === 'end') {
      // Video finished once: report ENDED, then switch the screen off (disconnect).
      stats.ended ??= 0;
      for (const s of sockets) {
        if (!s?.connected) continue;
        s.emit('state', { state: 'ENDED', broadcastId: s.__bid, positionSeconds: 0 });
        stats.ended++;
      }
      await sleep(2000); // let the ENDED reports flush before disconnecting
      for (const s of sockets) {
        clearTimeout(s?.__hb);
        s?.close();
      }
    }
    if (m.type === 'reset') stats.cmd = {};
    if (m.type === 'storm') {
      for (const s of sockets) {
        clearTimeout(s.__hb);
        s.close();
      }
      await sleep(500);
      await connectAll(cfg.devices);
    }
    if (m.type === 'close') {
      for (const s of sockets) {
        clearTimeout(s.__hb);
        s.close();
      }
      setTimeout(() => process.exit(0), 500);
    }
  });
}
