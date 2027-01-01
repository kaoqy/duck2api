import { Check, X } from 'lucide-react';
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
  password,
  showChecks = true,
}: {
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
    <div className="mt-2" aria-live="polite">
      <div className="flex items-center gap-1.5" aria-hidden>
        {Array.from({ length: 4 }).map((_, index) => (
          <span
            key={index}
            className={cn(
              'h-1 flex-1 rounded-full',
              index < filled ? barTone : 'bg-surface-3',
            )}
          />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        {showChecks
          ? checks.map((check) => (
              <span
                key={check.id}
                className={cn(
                  'inline-flex items-center gap-1 text-[11px]',
                  check.ok ? 'text-muted' : 'text-faint',
                )}
              >
                {check.ok ? (
                  <Check className="h-3 w-3 text-success" aria-hidden />
                ) : (
                  <X className="h-3 w-3 text-faint" aria-hidden />
                )}
                {check.label}
              </span>
            ))
          : null}
        <span className={cn('ml-auto text-[11px] font-medium', password ? textTone : 'text-faint')}>
          {password ? label : ''}
        </span>
      </div>
    </div>
  );
}
