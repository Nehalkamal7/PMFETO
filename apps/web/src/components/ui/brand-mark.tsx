'use client';

import { cn } from '@/lib/utils';

export function BrandMark({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5 select-none', className)}>
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line-strong bg-accent text-accent-fg">
        <svg
          width="15"
          height="15"
          viewBox="0 0 16 16"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <rect x="2" y="2" width="5" height="5" rx="1" fill="currentColor" />
          <rect x="9" y="2" width="5" height="5" rx="1" fill="currentColor" fillOpacity="0.45" />
          <rect x="2" y="9" width="5" height="5" rx="1" fill="currentColor" fillOpacity="0.45" />
          <rect x="9" y="9" width="5" height="5" rx="1" fill="currentColor" />
        </svg>
      </span>
      <span className="text-sm font-semibold tracking-tight text-ink">pmfetoai</span>
    </span>
  );
}
