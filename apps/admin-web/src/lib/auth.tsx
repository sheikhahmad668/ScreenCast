'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { api, refreshSession, setAccessToken } from './api';

export interface Me {
  user: { id: string; email: string; name: string; timezone: string; mfaEnabled?: boolean; isSuperAdmin?: boolean };
  organization: { id: string; name: string; slug: string };
  role: { key: string; name: string };
  permissions: string[];
}

interface AuthState {
  me: Me | null;
  loading: boolean;
  can: (perm: string) => boolean;
  /** Resolves to an MFA token when the account has two-step sign-in on. */
  login: (email: string, password: string) => Promise<{ mfaToken: string } | null>;
  loginMfa: (mfaToken: string, code: string) => Promise<void>;
  /** Starts a session from an access token issued elsewhere (invitation accept). */
  adopt: (accessToken: string) => Promise<void>;
  reload: () => Promise<void>;
  register: (input: { name: string; email: string; password: string; organizationName: string }) => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => setMe(await api<Me>('/auth/me')), []);

  useEffect(() => {
    (async () => {
      if (await refreshSession()) await loadMe().catch(() => setMe(null));
      setLoading(false);
    })();
  }, [loadMe]);

  const value: AuthState = {
    me,
    loading,
    can: (p) => !!me?.permissions.includes(p),
    async login(email, password) {
      const r = await api<{ accessToken?: string; mfaRequired?: boolean; mfaToken?: string }>('/auth/login', { method: 'POST', json: { email, password } });
      if (r.mfaRequired && r.mfaToken) return { mfaToken: r.mfaToken };
      setAccessToken(r.accessToken!);
      await loadMe();
      return null;
    },
    async loginMfa(mfaToken, code) {
      const r = await api<{ accessToken: string }>('/auth/login/mfa', { method: 'POST', json: { mfaToken, code } });
      setAccessToken(r.accessToken);
      await loadMe();
    },
    async adopt(accessToken) {
      setAccessToken(accessToken);
      await loadMe();
    },
    reload: loadMe,
    async register(input) {
      const r = await api<{ accessToken: string }>('/auth/register', { method: 'POST', json: input });
      setAccessToken(r.accessToken);
      await loadMe();
    },
    async logout() {
      await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
      setAccessToken(null);
      setMe(null);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}

/** Redirects to /login when there is no session. */
export function useRequireAuth() {
  const a = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!a.loading && !a.me) router.replace(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  }, [a.loading, a.me, router]);
  return a;
}
