'use client';

import { cn } from '@/lib/utils';
import { getSourceLabel } from '@/lib/connector-catalog';

export function SourceBadge({ source, className }: { source: string; className?: string }) {
  const label = getSourceLabel(source);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border border-line bg-surface-subtle px-2 py-0.5 font-mono text-[11px] font-medium text-ink-muted',
        className
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-ink/50" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
