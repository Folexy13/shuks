import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export function formatCents(cents: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
  }).format(cents / 100);
}

export function ShuksLogo({ light = false }: { light?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-shuks-obsidian text-shuks-gold shadow-sm ring-1 ring-black/10">
        <span className="h-3.5 w-3.5 rounded-full bg-shuks-gold" />
        <span className="absolute -bottom-0.5 right-1.5 h-1.5 w-4 rounded-full bg-shuks-gold" />
      </span>
      <span
        className={`text-lg font-extrabold tracking-tight ${
          light ? 'text-white' : 'text-shuks-obsidian'
        }`}
      >
        Shuks
      </span>
    </span>
  );
}

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'gold' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...props
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-2 font-semibold rounded-xl transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-shuks-gold focus-visible:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed min-h-[44px]';

  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary: 'bg-shuks-obsidian text-white hover:bg-neutral-800 active:scale-[0.99] shadow-sm',
    gold: 'bg-shuks-gold text-shuks-obsidian hover:bg-shuks-goldDark active:scale-[0.99] shadow-sm',
    secondary:
      'bg-white text-shuks-obsidian border border-shuks-border hover:bg-neutral-50 active:scale-[0.99]',
    danger: 'bg-red-600 text-white hover:bg-red-700 active:scale-[0.99] shadow-sm',
    ghost: 'bg-transparent text-neutral-700 hover:bg-neutral-100',
  };

  const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
    sm: 'px-3 py-1.5 text-xs min-h-[36px]',
    md: 'px-4 py-2.5 text-sm',
    lg: 'px-6 py-3 text-sm',
  };

  return (
    <button className={`${base} ${variants[variant]} ${sizes[size]} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function Card({
  className = '',
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-2xl border border-shuks-border bg-white shadow-[0_1px_3px_rgba(17,18,23,0.04)] ${className}`}
    >
      {children}
    </div>
  );
}

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'gold' | 'green' | 'red' | 'blue' | 'obsidian';
  children: React.ReactNode;
}) {
  const styles = {
    neutral: 'bg-neutral-100 text-neutral-700 border-neutral-200',
    gold: 'bg-amber-100 text-amber-900 border-amber-200',
    green: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    red: 'bg-red-50 text-red-700 border-red-200',
    blue: 'bg-sky-50 text-sky-800 border-sky-200',
    obsidian: 'bg-shuks-obsidian text-shuks-gold border-shuks-obsidian',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-tight ${styles[tone]}`}
    >
      {children}
    </span>
  );
}

export function Input({
  label,
  id,
  className = '',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label?: string }) {
  const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);
  return (
    <div className="space-y-1.5">
      {label && (
        <label htmlFor={inputId} className="block text-xs font-semibold text-neutral-700">
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={`w-full rounded-xl border border-shuks-border bg-white px-3.5 py-2.5 text-sm text-shuks-obsidian placeholder:text-neutral-400 focus:border-shuks-obsidian focus:outline-none focus:ring-2 focus:ring-shuks-gold/40 ${className}`}
        {...props}
      />
    </div>
  );
}

export function Skeleton({ className = 'h-6 w-full' }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-neutral-200/80 ${className}`} />;
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
    >
      <div className="flex items-center gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
        <span>{message}</span>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-shuks-border bg-shuks-parchment/60 px-6 py-12 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-neutral-600 shadow-sm ring-1 ring-shuks-border">
        {icon}
      </div>
      <h3 className="text-base font-bold text-shuks-obsidian">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-neutral-600">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
