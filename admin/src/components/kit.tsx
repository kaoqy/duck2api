import {
  useId,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  RefreshCw,
  Search,
  X,
  type LucideIcon,
} from 'lucide-react';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useCopy, useDialog } from '@/lib/hooks';

/* ------------------------------- Button -------------------------------- */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost';
type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: 'border border-transparent bg-accent text-accent-fg shadow-sm hover:bg-accent/90',
  secondary: 'border border-line bg-surface text-fg shadow-sm hover:border-line-strong hover:bg-surface-2',
  ghost: 'text-muted hover:bg-surface-3 hover:text-fg',
  danger: 'bg-danger text-white hover:bg-danger/90',
  'danger-ghost': 'text-danger hover:bg-danger-soft',
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  sm: 'h-9 gap-1.5 px-3 text-[12px]',
  md: 'h-10 gap-2 px-4 text-[13px]',
  lg: 'h-11 gap-2 px-5 text-[13.5px]',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  iconRight?: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  iconRight,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      className={cn(
        'inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        BUTTON_VARIANT[variant],
        BUTTON_SIZE[size],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : icon}
      {children}
      {!loading && iconRight}
    </button>
  );
}

/* ------------------------------- Layout -------------------------------- */

export function Card({
  className,
  children,
  ...rest
}: { className?: string; children: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('rounded-xl border border-line bg-surface shadow-card', className)} {...rest}>
      {children}
    </div>
  );
}

export function Section({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  const hasHeader = Boolean(title || description || actions);
  return (
    <Card className={className}>
      {hasHeader ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/80 px-5 py-4 sm:px-6 sm:py-5">
          <div className="min-w-0">
            {title ? (
              <h2 className="text-[14px] font-semibold leading-6 text-fg">{title}</h2>
            ) : null}
            {description ? (
              <p className="mt-1 text-[12.5px] leading-5 text-muted">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={cn(bodyClassName ?? 'p-5 sm:p-6')}>{children}</div>
    </Card>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow = 'WORKSPACE',
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? <p className="page-eyebrow mb-2 flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />{eyebrow}</p> : null}
        <h1 className="text-[26px] font-bold leading-tight tracking-[-0.035em] text-fg sm:text-[28px]">{title}</h1>
        {description ? (
          <p className="mt-2 max-w-[70ch] text-[13px] leading-6 text-muted">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/* -------------------------------- Badge --------------------------------- */

type BadgeTone = 'gray' | 'blue' | 'green' | 'amber' | 'red';

const BADGE_TONE: Record<BadgeTone, string> = {
  gray: 'border-line bg-surface-2 text-muted',
  blue: 'border-accent/20 bg-accent-50 text-accent',
  green: 'border-success/20 bg-success-soft text-success',
  amber: 'border-warn/20 bg-warn-soft text-warn',
  red: 'border-danger/20 bg-danger-soft text-danger',
};

export function Badge({
  tone = 'gray',
  className,
  children,
}: {
  tone?: BadgeTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4',
        BADGE_TONE[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/* -------------------------------- Fields -------------------------------- */

export function Label({
  htmlFor,
  children,
  hint,
  required,
}: {
  htmlFor?: string;
  children: ReactNode;
  hint?: ReactNode;
  required?: boolean;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className="mb-1.5 flex items-center justify-between gap-2 text-[12.5px] font-medium text-fg"
    >
      <span>
        {children}
        {required ? <span className="ml-0.5 text-danger">*</span> : null}
      </span>
      {hint ? <span className="text-[11px] font-normal text-faint">{hint}</span> : null}
    </label>
  );
}

export function Input({
  className,
  invalid,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return (
    <input
      aria-invalid={invalid || undefined}
      className={cn(
        'h-10 w-full rounded-lg border bg-surface px-3 text-[13px] text-fg shadow-sm outline-none transition placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted',
        invalid ? 'border-danger focus:border-danger focus:ring-danger/15' : 'border-line',
        className,
      )}
      {...rest}
    />
  );
}

export function Select({
  className,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'h-10 w-full rounded-lg border border-line bg-surface px-3 text-[13px] text-fg shadow-sm outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted',
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  );
}

export function Textarea({
  className,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'min-h-[88px] w-full rounded-lg border border-line bg-surface px-3 py-2 text-[13px] text-fg shadow-sm outline-none transition placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/15 disabled:cursor-not-allowed disabled:bg-surface-2',
        className,
      )}
      {...rest}
    />
  );
}

export function FieldError({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <p className="mt-1.5 text-[11.5px] leading-4 text-danger">{children}</p>;
}

export function HelpText({ children }: { children: ReactNode }) {
  return <p className="mt-1.5 text-[11.5px] leading-4 text-faint">{children}</p>;
}

export function Switch({
  checked,
  onCheckedChange,
  disabled,
  label,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-accent' : 'bg-slate-300',
      )}
    >
      <span
        className={cn(
          'inline-block h-5 w-5 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-[22px]' : 'translate-x-0.5',
        )}
      />
    </button>
  );
}

/* --------------------------------- Misc --------------------------------- */

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-4 w-4 animate-spin text-muted', className)} aria-hidden />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-surface-3', className)} />;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      {Icon ? (
        <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-surface-2 text-accent shadow-card">
          <Icon className="h-6 w-6" aria-hidden />
        </span>
      ) : null}
      <p className="text-[15px] font-semibold text-fg">{title}</p>
      {description ? (
        <p className="mt-1 max-w-md text-[12.5px] leading-5 text-muted">{description}</p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title,
  error,
  onRetry,
}: {
  title: string;
  error?: unknown;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center px-6 py-10 text-center">
      <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-danger-soft text-danger">
        <AlertCircle className="h-5 w-5" aria-hidden />
      </span>
      <p className="text-[14px] font-medium text-fg">{title}</p>
      {error ? (
        <p className="mt-1 max-w-lg break-words text-[12.5px] leading-5 text-muted">
          {errorMessage(error)}
        </p>
      ) : null}
      {onRetry ? (
        <Button className="mt-4" size="sm" onClick={onRetry} icon={<RefreshCw className="h-3.5 w-3.5" />}>
          重试
        </Button>
      ) : null}
    </div>
  );
}

export function StatCard({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <Card className="relative overflow-hidden p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11.5px] font-medium text-muted">{label}</p>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-accent/10 bg-accent-50 text-accent">
          <Icon className="h-4 w-4" aria-hidden />
        </span>
      </div>
      <p className="nums mt-3 text-[25px] font-semibold leading-8 tracking-tight text-fg sm:text-[29px]">{value}</p>
      {hint ? <p className="mt-1 truncate text-[11.5px] text-faint">{hint}</p> : null}
    </Card>
  );
}

/* -------------------------------- Tables -------------------------------- */

export function TableWrap({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-x-auto overscroll-x-contain', className)} tabIndex={0} role="region" aria-label="可横向滚动的数据表格">
      <table className="data-table w-full min-w-[640px] border-collapse text-left">{children}</table>
    </div>
  );
}

export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <th
      scope="col"
      className={cn(
        'whitespace-nowrap border-b border-line bg-surface-2 px-5 py-3 text-[11px] font-semibold tracking-wide text-muted',
        className,
      )}
    >
      {children}
    </th>
  );
}

export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <td
      className={cn(
        'border-b border-line/70 px-5 py-3.5 text-[12.5px] text-fg',
        className,
      )}
    >
      {children}
    </td>
  );
}

/* --------------------------------- Tabs --------------------------------- */

export function Tabs({
  items,
  value,
  onChange,
  className,
}: {
  items: { id: string; label: ReactNode; count?: number }[];
  value: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label="切换内容"
      onKeyDown={(event) => {
        const index = items.findIndex((item) => item.id === value);
        const next = event.key === 'ArrowRight' ? (index + 1) % items.length
          : event.key === 'ArrowLeft' ? (index - 1 + items.length) % items.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : -1;
        if (next < 0 || !items[next]) return;
        event.preventDefault();
        onChange(items[next].id);
        event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
      }}
      className={cn(
        'inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border border-line bg-surface-3/70 p-1 no-scrollbar',
        className,
      )}
    >
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(item.id)}
            className={cn(
              'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-[12.5px] font-medium transition-colors',
              active ? 'bg-surface text-accent shadow-sm' : 'text-muted hover:bg-surface/50 hover:text-fg',
            )}
          >
            {item.label}
            {typeof item.count === 'number' ? (
              <span className="nums rounded-full bg-surface-2 px-1.5 text-[10.5px] text-faint">
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------- Overlays ------------------------------- */

function Portal({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  size = 'md',
  dismissible = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg';
  dismissible?: boolean;
}) {
  const dialogRef = useDialog(open, () => onOpenChange(false), dismissible);
  const titleId = useId();
  const descriptionId = useId();
  if (!open) return null;
  const width = size === 'sm' ? 'max-w-sm' : size === 'lg' ? 'max-w-2xl' : 'max-w-lg';
  return (
    <Portal>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div
          className="absolute inset-0 bg-overlay animate-fade-in"
          onClick={() => dismissible && onOpenChange(false)}
          aria-hidden
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
          ref={dialogRef}
          tabIndex={-1}
          className={cn(
            'relative z-10 flex max-h-[88vh] w-full flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-pop animate-fade-up',
            width,
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-[17px] font-semibold tracking-tight text-fg">{title}</h2>
              {description ? (
                <p id={descriptionId} className="mt-1 text-[12.5px] leading-5 text-muted">{description}</p>
              ) : null}
            </div>
            {dismissible ? (
              <button
                type="button"
                aria-label="关闭"
                onClick={() => onOpenChange(false)}
                className="-mr-1 -mt-1 rounded-md p-1 text-faint transition-colors hover:bg-surface-3 hover:text-fg"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
          <div className="dialog-body min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
          {footer ? (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2 px-5 py-3">
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </Portal>
  );
}

export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  width = 'max-w-md',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  const dialogRef = useDialog(open, () => onOpenChange(false));
  const titleId = useId();
  const descriptionId = useId();
  if (!open) return null;
  return (
    <Portal>
      <div className="fixed inset-0 z-50">
        <div
          className="absolute inset-0 bg-overlay animate-fade-in"
          onClick={() => onOpenChange(false)}
          aria-hidden
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
          ref={dialogRef}
          tabIndex={-1}
          className={cn(
            'absolute inset-y-0 right-0 flex w-full flex-col border-l border-line bg-surface shadow-pop animate-slide-in-right',
            width,
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div className="min-w-0">
              <h2 id={titleId} className="text-[17px] font-semibold tracking-tight text-fg">{title}</h2>
              {description ? (
                <p id={descriptionId} className="mt-1 text-[12.5px] leading-5 text-muted">{description}</p>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="关闭"
              onClick={() => onOpenChange(false)}
              className="-mr-1 -mt-1 rounded-md p-1 text-faint transition-colors hover:bg-surface-3 hover:text-fg"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="dialog-body min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
          {footer ? (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2 px-5 py-3">
              {footer}
            </div>
          ) : null}
        </div>
      </div>
    </Portal>
  );
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = '确定',
  cancelLabel = '取消',
  loading = false,
  danger = true,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  danger?: boolean;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="sm"
      dismissible={!loading}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-[12.5px] leading-5 text-muted">
        确认后立即生效，此操作不可撤销。
      </div>
    </Modal>
  );
}

/* ------------------------------- Copy/empty ------------------------------ */

export function CopyButton({
  text,
  label,
  iconOnly = false,
  onCopied,
  className,
}: {
  text: string;
  label?: string;
  iconOnly?: boolean;
  onCopied?: () => void;
  className?: string;
}) {
  const { copied, copy } = useCopy();
  return (
    <button
      type="button"
      aria-label={iconOnly ? label ?? '复制' : undefined}
      onClick={async () => {
        const ok = await copy(text);
        if (ok) onCopied?.();
      }}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 text-[12px] font-medium text-muted transition-colors hover:bg-surface-3 hover:text-fg',
        iconOnly && 'w-8 justify-center px-0',
        className,
      )}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-success" aria-hidden />
      ) : (
        <Copy className="h-3.5 w-3.5" aria-hidden />
      )}
      {iconOnly ? null : label ?? (copied ? '已复制' : '复制')}
    </button>
  );
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={cn('relative w-full sm:max-w-xs', className)}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint"
        aria-hidden
      />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-9 pl-9"
      />
    </div>
  );
}
