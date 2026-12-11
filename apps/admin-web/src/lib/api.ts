'use client';

/** Thin fetch client: bearer access token in memory, transparent refresh via httpOnly cookie. */
let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
const listeners = new Set<(t: string | null) => void>();

export function setAccessToken(t: string | null) {
  accessToken = t;
  listeners.forEach((l) => l(t));
}
export const getAccessToken = () => accessToken;
export function onTokenChange(l: (t: string | null) => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public body: any,
  ) {
    super(message);
  }
}

const ORG_KEY = 'scgp.org';
/** The organization this browser last switched to (sent on refresh; the server checks membership). */
export const preferredOrg = () => (typeof localStorage === 'undefined' ? null : localStorage.getItem(ORG_KEY));

export async function refreshSession(organizationId?: string): Promise<boolean> {
  if (organizationId) {
    localStorage.setItem(ORG_KEY, organizationId);
    await refreshing;
    refreshing = null;
  }
  refreshing ??= (async () => {
    try {
      const org = organizationId ?? preferredOrg();
      const r = await fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(org ? { organizationId: org } : {}) });
      if (!r.ok) {
        setAccessToken(null);
        return false;
      }
      setAccessToken((await r.json()).accessToken);
      return true;
    } catch {
      return false;
    } finally {
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set('authorization', `Bearer ${accessToken}`);
  if (init.json !== undefined) headers.set('content-type', 'application/json');
  const res = await fetch(`/api/v1${path}`, { ...init, headers, credentials: 'same-origin', body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refreshSession()) return api<T>(path, init, false);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const issues = body.issues?.map((i: any) => `${i.path ? i.path + ': ' : ''}${i.message}`).join('; ');
    throw new ApiError(res.status, body.code ?? 'ERROR', issues || body.message || `Request failed (${res.status})`, body);
  }
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get('content-type') ?? '';
  return (ct.includes('json') ? res.json() : res.text()) as Promise<T>;
}

/** Realtime origin. Empty means "same origin as the dashboard" (single-port gateway / reverse proxy). */
export const API_PUBLIC_URL = process.env.NEXT_PUBLIC_API_URL || (typeof window !== 'undefined' ? window.location.origin : 'http://localhost:4000');
