import { Bird } from 'lucide-react';
import { cn } from '@/lib/cn';

export function Logo({
  compact = false,
  subtitle = 'AI GATEWAY',
  className,
}: {
  compact?: boolean;
  subtitle?: string;
  className?: string;
}) {
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-fg shadow-[0_4px_12px_-4px_rgba(8,127,117,0.5)]"
        aria-hidden
      >
        <Bird className="h-[19px] w-[19px]" strokeWidth={2.2} />
      </span>
      {compact ? null : (
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[16px] font-bold tracking-tight text-fg">
            Duck2Api
          </span>
          {subtitle ? (
            <span className="mt-0.5 block truncate text-[9px] font-medium tracking-[0.17em] text-faint">{subtitle}</span>
          ) : null}
        </span>
      )}
    </div>
  );
}
