export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5 font-semibold tracking-tight">
      <svg viewBox="0 0 32 32" className="size-8 shrink-0" aria-hidden>
        <defs>
          <linearGradient id="lg" x1="0" x2="1" y1="0" y2="1">
            <stop offset="0" stopColor="#2563EB" />
            <stop offset=".55" stopColor="#6366F1" />
            <stop offset="1" stopColor="#06B6D4" />
          </linearGradient>
        </defs>
        <rect width="32" height="32" rx="9" fill="url(#lg)" />
        <rect x="7" y="9" width="18" height="12" rx="2.5" fill="none" stroke="#fff" strokeWidth="2" />
        <path d="M13 24h6M16 21v3" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
        <circle cx="16" cy="15" r="2.2" fill="#fff" />
      </svg>
      {!compact && (
        <span className="leading-tight">
          ScreenCast <span className="bg-gradient-to-r from-brand via-indigo to-cyan bg-clip-text text-transparent">Global Pro</span>
        </span>
      )}
    </span>
  );
}
