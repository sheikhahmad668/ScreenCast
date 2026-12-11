import { API_URL } from './config';
import { collectDeviceInfo } from './device-info';

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`${API_URL}/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.message ?? `HTTP ${r.status}`), { status: r.status, code: j.code });
  return j as T;
}

export interface PairingSession {
  pairingId: string;
  code: string;
  claimSecret: string;
  expiresAt: string;
  pairUrl: string;
}
export const requestCode = () => post<PairingSession>('/devices/pairing', { device: collectDeviceInfo() });
export const pairingStatus = (s: PairingSession) =>
  post<{ status: string; organizationName?: string; deviceName?: string; consentRequired: boolean; expiresAt: string }>('/devices/pairing/status', { pairingId: s.pairingId, claimSecret: s.claimSecret });
export const claim = (s: PairingSession, approve: boolean) =>
  post<{ status: string; deviceId: string; screenCode: string; organizationId: string; deviceToken: string }>('/devices/pairing/claim', { pairingId: s.pairingId, claimSecret: s.claimSecret, approve });
