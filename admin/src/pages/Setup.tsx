import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, KeyRound, ShieldCheck } from 'lucide-react';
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
  const validUsername = /^[A-Za-z0-9_.-]{3,32}$/.test(username.trim());
  const usernameError =
    submitted && !validUsername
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
    if (busy) return;
    setSubmitted(true);
    setError(null);
    if (!validUsername || !evaluation.valid || password !== confirm) return;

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
      description="只需一步，建立属于你的 AI 网关工作空间。"
      footer={
        <div className="flex items-start gap-2.5 text-[11.5px] leading-5 text-muted">
          <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
          <p>管理员密码没有找回入口，请设置强密码并妥善保存在密码管理器中。</p>
        </div>
      }
    >
      {setupDone && !busy ? (
        <div role="status" className="rounded-2xl border border-success/20 bg-success-soft/70 px-5 py-7 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-success/10 bg-surface text-success shadow-sm">
            <CheckCircle2 className="h-7 w-7" aria-hidden />
          </span>
          <h2 className="mt-5 text-[17px] font-semibold text-fg">工作空间已准备就绪</h2>
          <p className="mt-2 text-[12.5px] leading-6 text-muted">
            初始化已完成，请直接登录控制台。
          </p>
          <Button className="mt-6 h-11 w-full rounded-xl" variant="primary" onClick={() => navigate('/admin/login')} iconRight={<ArrowRight className="h-4 w-4" aria-hidden />}>
            前往登录
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-5">
          <div className="flex items-center gap-2.5 rounded-xl border border-accent/15 bg-accent-50 px-3.5 py-3 text-[11.5px] leading-5 text-accent">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden />
            首次配置 · 创建唯一的管理员账号
          </div>
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-[12px] leading-5 text-danger"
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
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              required
              value={username}
              invalid={Boolean(usernameError)}
              aria-invalid={Boolean(usernameError)}
              aria-describedby={usernameError ? 'setup-username-error' : 'setup-username-help'}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="admin"
              className="h-11 rounded-xl"
              disabled={busy}
            />
            <div id="setup-username-error"><FieldError>{usernameError}</FieldError></div>
            {!usernameError ? <p id="setup-username-help" className="mt-1.5 text-[11px] leading-5 text-muted">3–32 位，可使用字母、数字、下划线、点和中划线</p> : null}
          </div>

          <div>
            <Label htmlFor="setup-password" required>
              密码
            </Label>
            <Input
              id="setup-password"
              name="password"
              autoComplete="new-password"
              type={showPassword ? 'text' : 'password'}
              required
              value={password}
              invalid={Boolean(passwordError)}
              aria-invalid={Boolean(passwordError)}
              aria-describedby={passwordError ? 'setup-password-strength setup-password-error' : 'setup-password-strength'}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="至少 12 位，包含大小写字母和数字"
              className="h-11 rounded-xl"
              disabled={busy}
            />
            <PasswordStrength id="setup-password-strength" password={password} />
            <div id="setup-password-error"><FieldError>{passwordError}</FieldError></div>
          </div>

          <div>
            <Label htmlFor="setup-confirm" required>
              确认密码
            </Label>
            <Input
              id="setup-confirm"
              name="confirm-password"
              autoComplete="new-password"
              type={showPassword ? 'text' : 'password'}
              required
              value={confirm}
              invalid={Boolean(confirmError)}
              aria-invalid={Boolean(confirmError)}
              aria-describedby={confirmError ? 'setup-confirm-error' : undefined}
              onChange={(event) => setConfirm(event.target.value)}
              placeholder="再次输入密码"
              className="h-11 rounded-xl"
              disabled={busy}
            />
            <div id="setup-confirm-error"><FieldError>{confirmError}</FieldError></div>
          </div>

          <label className="flex min-h-7 cursor-pointer items-center gap-2.5 text-[12px] text-muted">
            <input
              type="checkbox"
              checked={showPassword}
              onChange={(event) => setShowPassword(event.target.checked)}
              disabled={busy}
              aria-controls="setup-password setup-confirm"
              className="h-4 w-4 rounded border-line accent-accent focus-visible:ring-2 focus-visible:ring-accent/30"
            />
            显示密码以便核对
          </label>

          <Button type="submit" variant="primary" size="lg" className="!mt-6 h-11 w-full rounded-xl" loading={busy} iconRight={<ArrowRight className="h-4 w-4" aria-hidden />}>
            {busy ? '正在创建工作空间…' : '创建账号并进入控制台'}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
