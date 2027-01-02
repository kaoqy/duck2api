import { Check, Circle } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface PasswordCheck {
  id: string;
  label: string;
  ok: boolean;
  optional?: boolean;
}

export interface PasswordEvaluation {
  score: number;
  label: string;
  tone: 'danger' | 'warn' | 'success';
  checks: PasswordCheck[];
  valid: boolean;
}

/** 至少 12 位，且包含大小写字母 + 数字；符号可选（计入强度）。 */
export function evaluatePassword(pw: string): PasswordEvaluation {
  const hasLength = pw.length >= 12;
  const hasUpper = /[A-Z]/.test(pw);
  const hasLower = /[a-z]/.test(pw);
  const hasDigit = /\d/.test(pw);
  const hasSymbol = /[^A-Za-z0-9]/.test(pw);

  const classes = [hasUpper && hasLower, hasDigit, hasSymbol].filter(Boolean).length;
  const score = (hasLength ? 1 : pw.length >= 8 ? 0.5 : 0) + classes;
  const valid = hasLength && hasUpper && hasLower && hasDigit;

  const checks: PasswordCheck[] = [
    { id: 'length', label: '至少 12 位', ok: hasLength },
    { id: 'case', label: '大小写字母', ok: hasUpper && hasLower },
    { id: 'digit', label: '数字', ok: hasDigit },
    { id: 'symbol', label: '符号（可选）', ok: hasSymbol, optional: true },
  ];

  let label = '太短';
  let tone: PasswordEvaluation['tone'] = 'danger';
  if (valid && hasSymbol) {
    label = '强';
    tone = 'success';
  } else if (valid) {
    label = '可用';
    tone = 'success';
  } else if (pw.length >= 8) {
    label = '偏弱';
    tone = 'warn';
  }

  return { score: Math.min(4, Math.round(score)), label, tone, checks, valid };
}

export function PasswordStrength({
  id,
  password,
  showChecks = true,
}: {
  id?: string;
  password: string;
  showChecks?: boolean;
}) {
  const { score, label, tone, checks } = evaluatePassword(password);
  const filled = password ? Math.max(1, score) : 0;
  const barTone =
    tone === 'success' ? 'bg-success' : tone === 'warn' ? 'bg-warn' : 'bg-danger';
  const textTone =
    tone === 'success' ? 'text-success' : tone === 'warn' ? 'text-warn' : 'text-danger';

  return (
    <div id={id} className="mt-2.5 rounded-xl border border-line/70 bg-surface-2/80 px-3 py-3">
      <div className="mb-2.5 flex items-center justify-between gap-3 text-[10.5px]">
        <span className="font-medium text-muted">密码强度</span>
        <span role="status" aria-live="polite" className={cn('font-semibold', password ? textTone : 'text-muted')}>
          <span className="sr-only">密码强度：</span>{password ? label : '待设置'}
        </span>
      </div>
      <div
        role="meter"
        aria-label="密码强度"
        aria-valuemin={0}
        aria-valuemax={4}
        aria-valuenow={filled}
        aria-valuetext={password ? label : '尚未设置'}
        className="flex items-center gap-1.5"
      >
        {Array.from({ length: 4 }).map((_, index) => (
          <span
            key={index}
            aria-hidden
            className={cn(
              'h-1 flex-1 rounded-full transition-colors',
              index < filled ? barTone : 'bg-surface-3',
            )}
          />
        ))}
      </div>
      {showChecks ? (
        <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2">
          {checks.map((check) => (
            <li
              key={check.id}
              className={cn(
                'inline-flex items-center gap-1.5 text-[10.5px]',
                check.ok ? 'text-fg' : 'text-muted',
              )}
            >
              {check.ok ? (
                <Check className="h-3 w-3 shrink-0 text-success" aria-hidden />
              ) : (
                <Circle className="h-2.5 w-2.5 shrink-0 text-faint" aria-hidden />
              )}
              <span>{check.label}<span className="sr-only">：{check.ok ? '已满足' : check.optional ? '可选' : '未满足'}</span></span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
