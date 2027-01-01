import { Bird } from 'lucide-react';
import { cn } from '@/lib/cn';

export function Logo({
  compact = false,
  subtitle = '管理后台',
  className,
}: {
  compact?: boolean;
  subtitle?: string;
  className?: string;
}) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <span
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-fg shadow-sm"
        aria-hidden
      >
        <Bird className="h-[19px] w-[19px]" strokeWidth={2.2} />
      </span>
      {compact ? null : (
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[15px] font-semibold tracking-tight text-fg">
            Duck2Api
          </span>
          {subtitle ? (
            <span className="block truncate text-[11px] text-faint">{subtitle}</span>
          ) : null}
        </span>
      )}
    </div>
  );
}
