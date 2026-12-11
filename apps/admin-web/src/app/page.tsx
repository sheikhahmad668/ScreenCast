import Link from 'next/link';
import type { Metadata } from 'next';
import { Building2, CalendarClock, CheckCircle2, Globe2, GraduationCap, Lock, MonitorSmartphone, Radio, ShieldCheck, ShoppingBag, Store, Wifi, Zap, Presentation } from 'lucide-react';
import { Logo } from '@/components/logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { ContactForm } from '@/components/contact-form';

export const metadata: Metadata = { alternates: { canonical: '/' } };

const features = [
  { icon: MonitorSmartphone, t: 'Secure screen pairing', d: 'One-time codes and QR pairing, approved on the display itself. Each screen gets its own revocable credential.' },
  { icon: Radio, t: 'One-click broadcasts', d: 'Paste a video link, pick screens individually, by city or country, and start. Instructions reach screens in real time.' },
  { icon: CheckCircle2, t: 'Real playback status', d: 'Delivered, playing, paused, failed: every state comes from the screen’s own player, never assumed.' },
  { icon: Zap, t: 'Control plane, not video plane', d: 'Screens stream directly from the provider. ScreenCast sends instructions only, so it never stores or re-hosts video.' },
  { icon: CalendarClock, t: 'Scheduling', d: 'Start now or at a set time, end automatically. Expired broadcasts never restart after an outage.' },
  { icon: ShieldCheck, t: 'Enterprise security', d: 'Role-based access enforced on the server, strict organization isolation, audit logs and emergency stop.' },
];
const steps = [
  ['Open the player', 'Load /player on any display browser: PC, Android TV, Raspberry Pi, ChromeOS, smart TV or signage player.'],
  ['Pair it', 'Enter the code it shows in the dashboard and approve on the display.'],
  ['Paste a link', 'ScreenCast validates the video with the provider and shows what can be controlled.'],
  ['Go live', 'Selected screens load the official player and report back exactly what they are doing.'],
];
const industries = [[Store, 'Retail networks'], [GraduationCap, 'Education'], [Building2, 'Corporate communications'], [Presentation, 'Conferences and events'], [ShoppingBag, 'Advertising displays'], [Globe2, 'International organizations']] as const;
const plans = [
  ['Starter', '10 screens', '$29', 'per month'],
  ['Professional', '100 screens', '$199', 'per month'],
  ['Business', '1,000 screens', '$1,499', 'per month'],
  ['Enterprise', '10,000 screens', 'Custom', 'annual contract'],
  ['Global Enterprise', 'Up to 100,000 screens', 'Custom', 'subject to infrastructure approval'],
];
const faq = [
  ['Does ScreenCast download or re-host videos?', 'No. Each screen plays the video through the provider’s official embedded player. ScreenCast stores only the link, metadata and playback reports.'],
  ['Which video platforms work?', 'YouTube today. Vimeo, Facebook and authorized MP4/HLS/DASH streams are on the roadmap. TikTok, Instagram and X embeds cannot be remote-controlled, so the app tells you before you broadcast.'],
  ['Can it generate views or engagement?', 'No. Screens are real, authorized displays and every broadcast plays with the provider’s branding and ads. Analytics are device telemetry, not audience counts.'],
  ['How many screens are supported?', 'The architecture is designed to scale horizontally toward 100,000 screens. Capacity is validated through staged load tests before any plan above 10,000 screens is approved.'],
];

function NetworkHero() {
  const nodes = [[60, 70], [180, 40], [300, 90], [420, 50], [520, 120], [110, 190], [250, 210], [390, 200], [500, 250], [70, 290], [200, 310], [340, 300], [460, 330]];
  return (
    <svg viewBox="0 0 580 380" className="h-auto w-full" role="img" aria-label="Animated illustration of a central dashboard connected to screens worldwide">
      <defs><radialGradient id="g" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#6366F1" stopOpacity=".55" /><stop offset="1" stopColor="#6366F1" stopOpacity="0" /></radialGradient></defs>
      <circle cx="290" cy="190" r="170" fill="url(#g)" />
      {nodes.map(([x, y], i) => <line key={`l${i}`} x1="290" y1="190" x2={x} y2={y} stroke="#06B6D4" strokeOpacity=".55" strokeWidth="1.2" className="animate-dash" />)}
      {nodes.map(([x, y], i) => (
        <g key={`n${i}`}>
          <rect x={x - 13} y={y - 9} width="26" height="17" rx="3" fill="#111827" stroke="#2563EB" strokeWidth="1.5" />
          <circle cx={x + 9} cy={y - 5} r="2.2" fill={i % 5 === 3 ? '#F59E0B' : '#22C55E'} className="animate-pulse-dot" style={{ animationDelay: `${i * 0.2}s` }} />
        </g>
      ))}
      <rect x="250" y="160" width="80" height="60" rx="10" fill="#2563EB" />
      <rect x="262" y="172" width="56" height="30" rx="3" fill="#080D19" />
      <path d="M284 180l12 7-12 7z" fill="#06B6D4" />
    </svg>
  );
}

export default function Landing() {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-line bg-[var(--bg)]/80 backdrop-blur">
        <nav aria-label="Primary" className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-4 sm:px-6">
          <Link href="/" aria-label="ScreenCast Global Pro home"><Logo /></Link>
          <div className="ml-auto hidden items-center gap-6 text-sm text-muted md:flex">
            <a href="#features" className="hover:text-[var(--text)]">Features</a><a href="#how" className="hover:text-[var(--text)]">How it works</a><a href="#security" className="hover:text-[var(--text)]">Security</a><a href="#pricing" className="hover:text-[var(--text)]">Pricing</a><a href="#faq" className="hover:text-[var(--text)]">FAQ</a>
          </div>
          <div className="ml-auto flex items-center gap-2 md:ml-0">
            <ThemeToggle />
            <Link href="/login" className="rounded-lg px-3 py-2 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5">Sign in</Link>
            <Link href="/register" className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white shadow-sm shadow-brand/30 hover:bg-brand-600">Get started</Link>
          </div>
        </nav>
      </header>
      <main id="main">
        <section className="bg-grid relative overflow-hidden">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(37,99,235,.22),transparent_60%)]" />
          <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-28">
            <div>
              <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-xs text-muted"><Wifi className="size-3.5 text-cyan" />Remote screen management and video broadcasting</p>
              <h1 className="text-4xl font-semibold leading-tight tracking-tight sm:text-5xl lg:text-6xl">One Dashboard. <span className="bg-gradient-to-r from-brand via-indigo to-cyan bg-clip-text text-transparent">Thousands of Screens.</span> Global Control.</h1>
              <p className="mt-5 max-w-xl text-lg text-muted">Pair authorized displays anywhere in the world, paste a video link, and start playback on one screen or a whole network, with every status confirmed by the screen itself.</p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/register" className="rounded-lg bg-brand px-6 py-3 font-medium text-white shadow-lg shadow-brand/30 hover:bg-brand-600">Create your organization</Link>
                <a href="#how" className="rounded-lg border border-line px-6 py-3 font-medium hover:bg-black/5 dark:hover:bg-white/5">See how it works</a>
              </div>
              <p className="mt-6 text-sm text-muted">Works with: <b className="text-[var(--text)]">YouTube</b> today · Vimeo, Facebook, MP4/HLS/DASH on the roadmap</p>
            </div>
            <NetworkHero />
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
          <div className="surface overflow-hidden rounded-2xl p-2 shadow-2xl shadow-brand/10">
            <div className="rounded-xl bg-[var(--bg)] p-5">
              <p className="mb-4 text-xs uppercase tracking-wide text-muted">Dashboard preview (illustration)</p>
              <div className="grid gap-3 sm:grid-cols-4">
                {['Total screens', 'Online', 'Playing', 'Active broadcasts'].map((l) => <div key={l} className="surface rounded-xl p-4"><p className="text-xs text-muted">{l}</p><div className="mt-2 h-6 w-16 rounded bg-slate-400/20" /></div>)}
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-3"><div className="surface h-40 rounded-xl" /><div className="surface h-40 rounded-xl sm:col-span-2" /></div>
            </div>
          </div>
        </section>

        <section id="features" className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight">Built for real display networks</h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((f) => (
              <div key={f.t} className="surface rounded-2xl p-6 transition hover:-translate-y-0.5"><f.icon className="size-6 text-brand" aria-hidden /><h3 className="mt-4 font-semibold">{f.t}</h3><p className="mt-2 text-sm text-muted">{f.d}</p></div>
            ))}
          </div>
        </section>

        <section id="how" className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight">How it works</h2>
          <ol className="mt-8 grid gap-4 md:grid-cols-4">
            {steps.map(([t, d], i) => <li key={t} className="surface rounded-2xl p-6"><span className="grid size-8 place-items-center rounded-full bg-brand text-sm font-semibold text-white">{i + 1}</span><h3 className="mt-4 font-semibold">{t}</h3><p className="mt-2 text-sm text-muted">{d}</p></li>)}
          </ol>
        </section>

        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight">Use cases</h2>
          <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            {industries.map(([Icon, l]) => <div key={l} className="surface flex flex-col items-center gap-3 rounded-2xl p-5 text-center text-sm"><Icon className="size-6 text-cyan" aria-hidden />{l}</div>)}
          </div>
        </section>

        <section id="security" className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
          <div className="surface grid gap-8 rounded-2xl p-8 lg:grid-cols-2">
            <div><Lock className="size-8 text-brand" aria-hidden /><h2 className="mt-4 text-3xl font-semibold tracking-tight">Security by design</h2><p className="mt-3 text-muted">Screens can only be managed after someone at the display approves it. Every request is authorized on the server and scoped to your organization.</p></div>
            <ul className="grid gap-2 text-sm sm:grid-cols-2">
              {['Argon2id password hashing', 'Short-lived tokens with rotation', 'Per-device revocable credentials', 'Strict organization isolation', 'Expiring, de-duplicated, device-addressed commands', 'Audit log of every action', 'Provider allowlist and SSRF-safe validation', 'Organization-wide emergency stop'].map((s) => <li key={s} className="flex items-center gap-2"><CheckCircle2 className="size-4 shrink-0 text-ok" aria-hidden />{s}</li>)}
            </ul>
          </div>
        </section>

        <section id="pricing" className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight">Pricing by managed screens</h2>
          <p className="mt-2 text-muted">Priced on device management, never on views or engagement.</p>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {plans.map(([n, s, p, per]) => <div key={n} className="surface flex flex-col rounded-2xl p-6"><h3 className="font-semibold">{n}</h3><p className="text-sm text-muted">{s}</p><p className="mt-4 text-3xl font-semibold">{p}</p><p className="text-xs text-muted">{per}</p><Link href="/register" className="mt-6 rounded-lg border border-line py-2 text-center text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5">{p === 'Custom' ? 'Contact sales' : 'Start'}</Link></div>)}
          </div>
        </section>

        <section id="faq" className="mx-auto max-w-4xl px-4 py-16 sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight">Frequently asked questions</h2>
          <div className="mt-6 space-y-3">{faq.map(([q, a]) => <details key={q} className="surface rounded-xl p-5"><summary className="cursor-pointer font-medium">{q}</summary><p className="mt-3 text-sm text-muted">{a}</p></details>)}</div>
        </section>

        <section id="contact" className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight">Contact us</h2>
          <ContactForm />
        </section>
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-10 text-sm text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Logo />
          <p>© {new Date().getFullYear()} ScreenCast Global Pro</p>
          <div className="flex gap-4"><Link href="/privacy" className="hover:text-[var(--text)]">Privacy</Link><Link href="/terms" className="hover:text-[var(--text)]">Terms</Link><Link href="/login" className="hover:text-[var(--text)]">Sign in</Link></div>
        </div>
      </footer>
    </div>
  );
}
