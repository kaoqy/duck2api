import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import { useToast } from '@/lib/toast';
import { evaluatePassword, PasswordStrength } from '@/components/PasswordStrength';
import { Button, FieldError, Input, Label, Modal } from '@/components/kit';

export function PasswordDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [reveal, setReveal] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCurrent('');
      setNext('');
      setConfirm('');
      setReveal(false);
      setSubmitted(false);
      setServerError(null);
    }
  }, [open]);

  const currentError = submitted && !current ? '请输入当前密码' : null;
  const nextError = submitted && !evaluatePassword(next).valid ? '请设置满足强度要求的新密码' : null;
  const confirmError =
    confirm.length > 0 && confirm !== next
      ? '两次输入不一致'
      : submitted && !confirm
        ? '请再次输入新密码'
        : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setSubmitted(true);
    setServerError(null);
    if (currentError || nextError || confirmError) return;
    if (!current || !evaluatePassword(next).valid || next !== confirm) return;

    setBusy(true);
    try {
      await api.changePassword({ current, password: next });
      toast.success('密码已修改', '其他会话已失效，请使用新密码重新登录');
      onOpenChange(false);
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="修改管理员密码"
      description="定期更新密码，为你的工作空间多一层保护。"
      dismissible={!busy}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="password-form" loading={busy} icon={<ShieldCheck className="h-3.5 w-3.5" aria-hidden />}>
            {busy ? '正在保存…' : '保存新密码'}
          </Button>
        </>
      }
    >
      <form id="password-form" onSubmit={submit} noValidate aria-busy={busy} className="space-y-5">
        <div className="flex items-start gap-3 rounded-xl border border-accent/15 bg-accent-50 px-3.5 py-3 text-[12px] leading-5 text-muted">
          <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
          <p>保存后，其他已登录会话将失效，需要使用新密码重新登录。</p>
        </div>
        {serverError ? (
          <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-3 text-[12px] leading-5 text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <p>{serverError}</p>
          </div>
        ) : null}
        <div>
          <Label htmlFor="password-current" required>
            当前密码
          </Label>
          <Input
            id="password-current"
            name="current-password"
            type={reveal ? 'text' : 'password'}
            autoComplete="current-password"
            required
            value={current}
            invalid={Boolean(currentError)}
            aria-invalid={Boolean(currentError)}
            aria-describedby={currentError ? 'password-current-error' : undefined}
            onChange={(event) => setCurrent(event.target.value)}
            placeholder="输入当前使用的密码"
            className="h-11 rounded-xl"
            disabled={busy}
            autoFocus
          />
          <div id="password-current-error"><FieldError>{currentError}</FieldError></div>
        </div>

        <div>
          <Label htmlFor="password-next" required>
            新密码
          </Label>
          <Input
            id="password-next"
            name="new-password"
            type={reveal ? 'text' : 'password'}
            autoComplete="new-password"
            required
            value={next}
            invalid={Boolean(nextError)}
            aria-invalid={Boolean(nextError)}
            aria-describedby={nextError ? 'password-next-strength password-next-error' : 'password-next-strength'}
            onChange={(event) => setNext(event.target.value)}
            placeholder="至少 12 位，包含大小写字母和数字"
            className="h-11 rounded-xl"
            disabled={busy}
          />
          <PasswordStrength id="password-next-strength" password={next} />
          <div id="password-next-error"><FieldError>{nextError}</FieldError></div>
        </div>

        <div>
          <Label htmlFor="password-confirm" required>
            确认新密码
          </Label>
          <Input
            id="password-confirm"
            name="confirm-password"
            type={reveal ? 'text' : 'password'}
            autoComplete="new-password"
            required
            value={confirm}
            invalid={Boolean(confirmError)}
            aria-invalid={Boolean(confirmError)}
            aria-describedby={confirmError ? 'password-confirm-error' : undefined}
            onChange={(event) => setConfirm(event.target.value)}
            placeholder="再次输入新密码"
            className="h-11 rounded-xl"
            disabled={busy}
          />
          <div id="password-confirm-error"><FieldError>{confirmError}</FieldError></div>
        </div>

        <button
          type="button"
          aria-pressed={reveal}
          aria-controls="password-current password-next password-confirm"
          onClick={() => setReveal((value) => !value)}
          disabled={busy}
          className="inline-flex min-h-8 items-center gap-2 rounded-lg px-1 text-[12px] font-medium text-muted transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:opacity-50"
        >
          {reveal ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
          {reveal ? '隐藏所有密码' : '显示密码以便核对'}
        </button>
      </form>
    </Modal>
  );
}
