import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { validateIncomingCommand, commandEnvelopeSchema, formatScreenCode, parseScreenCode, createBroadcastSchema, registerDeviceSchema } from './index';

const org = randomUUID();
const dev = randomUUID();
function cmd(over: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    messageId: randomUUID(),
    version: 1,
    type: 'PLAY',
    organizationId: org,
    deviceId: dev,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30_000).toISOString(),
    correlationId: randomUUID(),
    payload: {},
    ...over,
  };
}

describe('validateIncomingCommand', () => {
  it('accepts a valid command', () => {
    const r = validateIncomingCommand(cmd(), { deviceId: dev, organizationId: org });
    expect(r.ok).toBe(true);
  });
  it('rejects expired commands', () => {
    const r = validateIncomingCommand(cmd({ expiresAt: new Date(Date.now() - 1000).toISOString() }), { deviceId: dev, organizationId: org });
    expect(r).toMatchObject({ ok: false, code: 'COMMAND_EXPIRED' });
  });
  it('rejects duplicates', () => {
    const c = cmd();
    const seen = new Set<string>([c.messageId]);
    const r = validateIncomingCommand(c, { deviceId: dev, organizationId: org, seen: (id) => seen.has(id) });
    expect(r).toMatchObject({ ok: false, code: 'COMMAND_DUPLICATE' });
  });
  it('rejects commands for another device or organization', () => {
    expect(validateIncomingCommand(cmd({ deviceId: randomUUID() }), { deviceId: dev, organizationId: org })).toMatchObject({ ok: false, code: 'COMMAND_NOT_FOR_DEVICE' });
    expect(validateIncomingCommand(cmd({ organizationId: randomUUID() }), { deviceId: dev, organizationId: org })).toMatchObject({ ok: false, code: 'COMMAND_NOT_FOR_DEVICE' });
  });
  it('rejects unknown protocol versions and malformed envelopes', () => {
    expect(validateIncomingCommand(cmd({ version: 2 }), { deviceId: dev, organizationId: org })).toMatchObject({ ok: false, code: 'INVALID_PARAMETER' });
    expect(validateIncomingCommand({ hello: 1 }, { deviceId: dev, organizationId: org }).ok).toBe(false);
    expect(commandEnvelopeSchema.safeParse(cmd({ type: 'SELF_DESTRUCT' })).success).toBe(false);
  });
});

describe('screen codes', () => {
  it('formats and parses', () => {
    expect(formatScreenCode(1)).toBe('SCR-00000001');
    expect(parseScreenCode('scr-00000042')).toBe(42);
    expect(parseScreenCode('ABC')).toBeNull();
  });
});

describe('api schemas', () => {
  it('requires content authorization and org-wide confirmation', () => {
    const base = { name: 'x', url: 'https://youtu.be/dQw4w9WgXcQ', targets: { allDevices: true }, contentAuthorized: true };
    expect(createBroadcastSchema.safeParse(base).success).toBe(false);
    expect(createBroadcastSchema.safeParse({ ...base, confirmOrgWide: true }).success).toBe(true);
    expect(createBroadcastSchema.safeParse({ ...base, confirmOrgWide: true, contentAuthorized: false }).success).toBe(false);
  });
  it('normalises pairing codes', () => {
    expect(registerDeviceSchema.parse({ pairingCode: 'abcd-2345', name: 'Lobby' }).pairingCode).toBe('ABCD-2345');
    expect(registerDeviceSchema.safeParse({ pairingCode: 'ABCD-1O00', name: 'x' }).success).toBe(false);
  });
});
