import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDocumentTitle } from '@/lib/hooks';
import { evaluatePassword, PasswordStrength } from '@/components/PasswordStrength';
import { AuthLayout } from '@/components/AuthLayout';
import { Button, FieldError, Input, Label } from '@/components/kit';

export default function SetupPage() {
  useDocumentTitle('初始化');
  const navigate = useNavigate();
  const { markAuthed, refresh } = useAuth();

  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [setupDone, setSetupDone] = useState(false);

  const evaluation = evaluatePassword(password);
  const usernameError =
    submitted && !/^[A-Za-z0-9_.-]{3,32}$/.test(username.trim())
      ? '3–32 位，仅限字母、数字、下划线、点和中划线'
      : null;
  const passwordError = submitted && !evaluation.valid ? '请设置满足强度要求的密码' : null;
  const confirmError =
    confirm.length > 0 && confirm !== password
      ? '两次输入不一致'
      : submitted && !confirm
        ? '请再次输入密码'
        : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    setError(null);
    if (usernameError || !evaluation.valid || password !== confirm) return;

    setBusy(true);
    try {
      let loggedIn = false;
      try {
        await api.setup({ username: username.trim(), password });
        loggedIn = true;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'ERR_SETUP_DONE') {
          setSetupDone(true);
          // 可能是上一次请求已成功但响应丢失：直接用当前凭据登录
          try {
            await api.login({ username: username.trim(), password });
            loggedIn = true;
          } catch {
            loggedIn = false;
          }
          if (!loggedIn) {
            setError('管理员账号已存在，请直接登录。');
            return;
          }
        } else {
          throw err;
        }
      }

      if (loggedIn) {
        markAuthed(true);
        navigate('/admin', { replace: true });
      } else {
        await refresh();
        navigate('/admin/login', { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ERR_SETUP_DONE') {
        setSetupDone(true);
        setError('管理员账号已存在，请直接登录。');
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout
      title="创建管理员账号"
      description="首次使用请设置唯一的管理员账号，完成后即可进入控制台。"
      footer={
        <p className="text-center text-[11.5px] leading-5 text-faint">
          密码没有找回入口，请使用强密码并妥善保管。
        </p>
      }
    >
      {setupDone && !busy ? (
        <div className="text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success-soft text-success">
            <CheckCircle2 className="h-6 w-6" aria-hidden />
          </span>
          <p className="mt-3 text-[14px] font-medium text-fg">管理员账号已存在</p>
          <p className="mt-1 text-[12.5px] leading-5 text-muted">
            初始化已完成，请直接登录控制台。
          </p>
          <Button className="mt-5 w-full" variant="primary" onClick={() => navigate('/admin/login')}>
            前往登录
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-4">
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2.5 text-[12px] leading-5 text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{error}</span>
            </div>
          ) : null}

          <div>
            <Label htmlFor="setup-username" required>
              用户名
            </Label>
            <Input
              id="setup-username"
              autoComplete="username"
              autoFocus
              value={username}
              invalid={Boolean(usernameError)}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="admin"
              disabled={busy}
            />
            <FieldError>{usernameError}</FieldError>
          </div>

          <div>
            <Label htmlFor="setup-password" required hint="至少 12 位">
              密码
            </Label>
            <Input
              id="setup-password"
              autoComplete="new-password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              invalid={Boolean(passwordError)}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="包含大小写字母和数字"
              disabled={busy}
            />
            <PasswordStrength password={password} />
            <FieldError>{passwordError}</FieldError>
          </div>

          <div>
            <Label htmlFor="setup-confirm" required>
              确认密码
            </Label>
            <Input
              id="setup-confirm"
              autoComplete="new-password"
              type={showPassword ? 'text' : 'password'}
              value={confirm}
              invalid={Boolean(confirmError)}
              onChange={(event) => setConfirm(event.target.value)}
              disabled={busy}
            />
            <FieldError>{confirmError}</FieldError>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-[12px] text-muted">
            <input
              type="checkbox"
              checked={showPassword}
              onChange={(event) => setShowPassword(event.target.checked)}
              className="h-4 w-4 rounded border-line accent-accent"
            />
            显示密码以便核对
          </label>

          <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
            完成初始化并进入控制台
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
