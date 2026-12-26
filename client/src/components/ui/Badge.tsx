import type { ReactNode } from 'react';

type BadgeVariant = 'green' | 'yellow' | 'slate' | 'red';

interface BadgeProps {
  children: ReactNode;
  variant?: BadgeVariant;
  className?: string;
}

const variantClasses: Record<BadgeVariant, string> = {
  green: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  yellow: 'bg-yellow-400/15 text-yellow-300 border-yellow-400/30',
  slate: 'bg-slate-800/90 text-slate-300 border-slate-700',
  red: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

export function Badge({ children, variant = 'slate', className = '' }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wider uppercase ${variantClasses[variant]} ${className}`}
    >
      {children}
    </span>
  );
}
