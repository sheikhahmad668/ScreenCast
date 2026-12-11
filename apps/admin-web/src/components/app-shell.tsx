'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PERMISSIONS } from '@screencast/shared-types';
import {
  Activity, BarChart3, Bell, Building2, CalendarClock, ChevronsLeft, ChevronsRight, CreditCard, FileClock, Film, Globe2, KeyRound,
  LayoutDashboard, LifeBuoy, ListVideo, LogOut, Menu, Monitor, MonitorPlay, PlusCircle, Radio, Settings, Users, X, Layers,
} from 'lucide-react';
import { useAuth, useRequireAuth } from '@/lib/auth';
import { useRealtime } from '@/lib/realtime';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Logo } from './logo';
import { ThemeToggle } from './theme-toggle';
import { Skeleton } from './ui';

interface NavItem {
  href: string;
  label: string;
  icon: typeof Monitor;
  perm?: string;
  /** Not built yet: shown disabled with the phase it ships in (never a fake page). */
  phase?: number; // kept for future items that are not built yet
  /** Only shown when this installation enables local preview screens (one-click launcher). */
  localOnly?: boolean;
}
const NAV: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/screens', label: 'All Screens', icon: Monitor, perm: PERMISSIONS.DEVICES_READ },
  { href: '/groups', label: 'Screen Groups', icon: Layers, perm: PERMISSIONS.GROUPS_READ },
  { href: '/broadcasts', label: 'Live Broadcasts', icon: Radio, perm: PERMISSIONS.BROADCASTS_READ },
  { href: '/broadcasts/new', label: 'New Broadcast', icon: PlusCircle, perm: PERMISSIONS.BROADCASTS_MANAGE },
  { href: '/preview', label: 'Preview on this Computer', icon: MonitorPlay, perm: PERMISSIONS.DEVICES_MANAGE, localOnly: true },
  { href: '/videos', label: 'Video Sources', icon: Film, perm: PERMISSIONS.VIDEOS_READ },
  { href: '/playlists', label: 'Playlists', icon: ListVideo, perm: PERMISSIONS.VIDEOS_READ },
  { href: '/scheduler', label: 'Broadcast Scheduler', icon: CalendarClock, perm: PERMISSIONS.BROADCASTS_READ },
  { href: '/map', label: 'Global Screen Map', icon: Globe2, perm: PERMISSIONS.DEVICES_READ },
  { href: '/monitoring', label: 'Device Monitoring', icon: Activity, perm: PERMISSIONS.DEVICES_READ },
  { href: '/analytics', label: 'Analytics', icon: BarChart3, perm: PERMISSIONS.ANALYTICS_READ },
  { href: '/notifications', label: 'Notifications', icon: Bell, perm: PERMISSIONS.NOTIFICATIONS_READ },
  { href: '/organizations', label: 'Organizations', icon: Building2 },
  { href: '/users', label: 'Users and Roles', icon: Users, perm: PERMISSIONS.USERS_READ },
  { href: '/api-keys', label: 'API Management', icon: KeyRound, perm: PERMISSIONS.ORG_MANAGE },
  { href: '/audit-logs', label: 'Audit Logs', icon: FileClock, perm: PERMISSIONS.AUDIT_READ },
  { href: '/billing', label: 'Subscription and Billing', icon: CreditCard, perm: PERMISSIONS.ORG_READ },
  { href: '/settings', label: 'System Settings', icon: Settings },
  { href: '/help', label: 'Help Center', icon: LifeBuoy },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { me, loading, can, logout } = useRequireAuth();
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const live = useRealtime();
  const unread = useQuery({ queryKey: ['notifications', 'unread'], queryFn: () => api('/notifications?pageSize=1'), enabled: !!me, refetchInterval: 60_000 });
  const features = useQuery({ queryKey: ['features'], queryFn: () => api<{ localScreens: boolean }>('/system/features'), enabled: !!me, staleTime: 5 * 60_000 });

  if (loading || !me) {
    return (
      <div className="grid min-h-screen place-items-center">
        <Skeleton className="h-8 w-48" />
      </div>
    );
  }
  const items = NAV.filter((n) => (!n.perm || can(n.perm)) && (!n.localOnly || features.data?.localScreens));
  const active = (href: string) => pathname === href || (href !== '/dashboard' && href !== '/broadcasts' && pathname.startsWith(href + '/')) || (href === '/broadcasts' && pathname.startsWith('/broadcasts/') && !pathname.startsWith('/broadcasts/new'));

  const nav = (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-3">
      {items.map((n) => {
        const Icon = n.icon;
        const content = (
          <>
            <Icon className="size-[18px] shrink-0" aria-hidden />
            {!collapsed && <span className="flex-1 truncate">{n.label}</span>}
            {!collapsed && n.phase && <span className="rounded bg-slate-500/15 px-1.5 text-[10px] font-semibold uppercase tracking-wide">Phase {n.phase}</span>}
            {!collapsed && n.href === '/notifications' && unread.data?.unread > 0 && <span className="rounded-full bg-brand px-1.5 text-[10px] font-semibold text-white">{unread.data.unread}</span>}
          </>
        );
        const cls = cn('flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm transition', collapsed && 'justify-center');
        if (n.phase)
          return (
            <span key={n.href} title={`${n.label}: planned for Phase ${n.phase}`} aria-disabled className={cn(cls, 'cursor-not-allowed text-muted opacity-55')}>
              {content}
            </span>
          );
        return (
          <Link key={n.href} href={n.href} onClick={() => setMobileOpen(false)} title={collapsed ? n.label : undefined} aria-current={active(n.href) ? 'page' : undefined}
            className={cn(cls, active(n.href) ? 'bg-brand/12 font-medium text-brand dark:text-blue-300' : 'text-muted hover:bg-black/5 hover:text-[var(--text)] dark:hover:bg-white/5')}>
            {content}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className={cn('surface sticky top-0 hidden h-screen shrink-0 flex-col border-y-0 border-l-0 transition-[width] lg:flex', collapsed ? 'w-[68px]' : 'w-64')}>
        <div className={cn('flex h-16 items-center border-b border-line px-4', collapsed && 'justify-center px-0')}>
          <Link href="/dashboard"><Logo compact={collapsed} /></Link>
        </div>
        {nav}
        <button onClick={() => setCollapsed(!collapsed)} className="m-2 flex h-9 items-center justify-center gap-2 rounded-lg text-sm text-muted hover:bg-black/5 dark:hover:bg-white/5" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {collapsed ? <ChevronsRight className="size-4" /> : <><ChevronsLeft className="size-4" /> Collapse</>}
        </button>
      </aside>
      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <aside className="surface absolute inset-y-0 left-0 flex w-72 flex-col">
            <div className="flex h-16 items-center justify-between border-b border-line px-4">
              <Logo />
              <button onClick={() => setMobileOpen(false)} aria-label="Close menu"><X className="size-5" /></button>
            </div>
            {nav}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-[var(--bg)]/80 px-4 backdrop-blur sm:px-6">
          <button className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu"><Menu className="size-5" /></button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{me.organization.name}</p>
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <span className={cn('size-1.5 rounded-full', live ? 'animate-pulse-dot bg-ok' : 'bg-warn')} />
              {live ? 'Live updates connected' : 'Connecting live updates…'}
            </p>
          </div>
          <ThemeToggle />
          <div className="hidden text-right sm:block">
            <p className="text-sm font-medium">{me.user.name}</p>
            <p className="text-xs text-muted">{me.role.name}</p>
          </div>
          <button onClick={() => logout().then(() => (window.location.href = '/login'))} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-black/5 hover:text-[var(--text)] dark:hover:bg-white/5" aria-label="Sign out">
            <LogOut className="size-4" />
          </button>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1400px] flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}

export function useCan() {
  return useAuth().can;
}
