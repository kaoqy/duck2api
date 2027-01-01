import { useEffect, useState, type FormEvent } from 'react';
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
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCurrent('');
      setNext('');
      setConfirm('');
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
      description="修改后其他已登录会话会失效，需要使用新密码重新登录。"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="password-form" loading={busy}>
            保存新密码
          </Button>
        </>
      }
    >
      <form id="password-form" onSubmit={submit} noValidate className="space-y-4">
        <div>
          <Label htmlFor="password-current" required>
            当前密码
          </Label>
          <Input
            id="password-current"
            type="password"
            autoComplete="current-password"
            value={current}
            invalid={Boolean(currentError)}
            onChange={(event) => setCurrent(event.target.value)}
            disabled={busy}
            autoFocus
          />
          <FieldError>{currentError}</FieldError>
        </div>

        <div>
          <Label htmlFor="password-next" required>
            新密码
          </Label>
          <Input
            id="password-next"
            type="password"
            autoComplete="new-password"
            value={next}
            invalid={Boolean(nextError)}
            onChange={(event) => setNext(event.target.value)}
            disabled={busy}
          />
          <PasswordStrength password={next} />
          <FieldError>{nextError}</FieldError>
        </div>

        <div>
          <Label htmlFor="password-confirm" required>
            确认新密码
          </Label>
          <Input
            id="password-confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            invalid={Boolean(confirmError)}
            onChange={(event) => setConfirm(event.target.value)}
            disabled={busy}
          />
          <FieldError>{confirmError}</FieldError>
        </div>

        {serverError ? (
          <p className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[12px] leading-5 text-danger">
            {serverError}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
