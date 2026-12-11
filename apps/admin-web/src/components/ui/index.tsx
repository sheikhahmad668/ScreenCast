'use client';
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
const variants: Record<Variant, string> = {
  primary: 'bg-brand text-white hover:bg-brand-600 shadow-sm shadow-brand/30',
  secondary: 'surface-2 text-[var(--text)] hover:brightness-95 dark:hover:brightness-125 border border-line',
  ghost: 'hover:bg-black/5 dark:hover:bg-white/5',
  danger: 'bg-bad text-white hover:bg-red-600',
  outline: 'border border-line hover:bg-black/5 dark:hover:bg-white/5',
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean }>(
  ({ className, variant = 'primary', size = 'md', loading, disabled, children, ...p }, ref) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-all active:scale-[.98] disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
        size === 'sm' ? 'h-8 px-3 text-sm' : size === 'lg' ? 'h-12 px-6 text-base' : 'h-10 px-4 text-sm',
        variants[variant],
        className,
      )}
      {...p}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  ),
);
Button.displayName = 'Button';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn('h-10 w-full rounded-lg border border-line bg-[var(--surface)] px-3 text-sm outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/25 placeholder:text-[var(--muted)]', className)} {...p} />
));
Input.displayName = 'Input';

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...p }, ref) => (
  <select ref={ref} className={cn('h-10 rounded-lg border border-line bg-[var(--surface)] px-3 text-sm outline-none focus:border-brand focus:ring-2 focus:ring-brand/25', className)} {...p} />
));
Select.displayName = 'Select';

export function Label({ children, htmlFor, hint }: { children: ReactNode; htmlFor?: string; hint?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium">
      {children}
      {hint && <span className="ml-2 font-normal text-muted">{hint}</span>}
    </label>
  );
}

export function Card({ className, children, ...p }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('surface rounded-[var(--radius-card)] p-5 shadow-sm shadow-black/5', className)} {...p}>
      {children}
    </div>
  );
}

export function CardTitle({ children, action, icon }: { children: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-4 flex items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold tracking-wide">
        {icon}
        {children}
      </h2>
      {action}
    </div>
  );
}

const tones = {
  green: 'bg-ok/12 text-ok ring-ok/25',
  red: 'bg-bad/12 text-bad ring-bad/25',
  amber: 'bg-warn/12 text-warn ring-warn/25',
  blue: 'bg-brand/12 text-brand ring-brand/25 dark:text-blue-300',
  cyan: 'bg-cyan/12 text-cyan ring-cyan/25',
  indigo: 'bg-indigo/12 text-indigo ring-indigo/25 dark:text-indigo-300',
  gray: 'bg-slate-500/12 text-muted ring-slate-500/20',
};
export type Tone = keyof typeof tones;
export function Badge({ tone = 'gray', children, dot, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', tones[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function Alert({ tone = 'red', title, children }: { tone?: 'red' | 'amber' | 'blue' | 'green'; title?: string; children?: ReactNode }) {
  const c = { red: 'border-bad/30 bg-bad/8', amber: 'border-warn/30 bg-warn/8', blue: 'border-brand/30 bg-brand/8', green: 'border-ok/30 bg-ok/8' }[tone];
  return (
    <div role={tone === 'red' ? 'alert' : 'status'} className={cn('rounded-lg border px-4 py-3 text-sm', c)}>
      {title && <p className="font-semibold">{title}</p>}
      {children && <div className={cn(title && 'mt-1', 'text-muted')}>{children}</div>}
    </div>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
      {icon && <div className="text-muted">{icon}</div>}
      <p className="font-medium">{title}</p>
      {children && <div className="max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-slate-400/15', className)} />;
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
