import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, ArrowRight, Eye, EyeOff, ShieldCheck } from 'lucide-react';
import { ApiError, api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDocumentTitle } from '@/lib/hooks';
import { AuthLayout } from '@/components/AuthLayout';
import { Button, FieldError, Input, Label } from '@/components/kit';

export default function LoginPage() {
  useDocumentTitle('登录');
  const navigate = useNavigate();
  const location = useLocation();
  const { markAuthed } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [reveal, setReveal] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const cooldownTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (cooldownTimer.current !== null) window.clearInterval(cooldownTimer.current);
  }, []);

  const fromState = (location.state as { from?: string } | null)?.from;
  const target =
    fromState && fromState.startsWith('/admin') && !fromState.startsWith('/admin/login') && !fromState.startsWith('/admin/setup')
      ? fromState
      : '/admin';

  const startCooldown = (seconds: number) => {
    if (cooldownTimer.current !== null) window.clearInterval(cooldownTimer.current);
    setCooldown(seconds);
    cooldownTimer.current = window.setInterval(() => {
      setCooldown((prev) => {
        if (prev <= 1) {
          if (cooldownTimer.current !== null) window.clearInterval(cooldownTimer.current);
          cooldownTimer.current = null;
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || cooldown > 0) return;
    setSubmitted(true);
    setError(null);
    setAttemptsLeft(null);
    if (!username.trim() || !password || cooldown > 0) return;

    setBusy(true);
    try {
      await api.login({ username: username.trim(), password });
      markAuthed(true);
      navigate(target, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        const retryAfter = Number(err.body.retryAfter ?? 60);
        setError('尝试次数过多，请稍后再试。');
        startCooldown(Number.isFinite(retryAfter) ? Math.max(1, retryAfter) : 60);
      } else if (err instanceof ApiError && err.status === 401) {
        const left = typeof err.body.attemptsLeft === 'number' ? err.body.attemptsLeft : null;
        setAttemptsLeft(left);
        setError('用户名或密码错误。');
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const usernameError = submitted && !username.trim() ? '请输入用户名' : null;
  const passwordError = submitted && !password ? '请输入密码' : null;

  return (
    <AuthLayout
      title="欢迎回来"
      description="登录 Duck2Api，继续管理你的 AI 网关。"
      footer={
        <div className="flex items-start gap-2.5 text-[11.5px] leading-5 text-muted">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
          <p>登录状态保持 7 天。连续登录失败会触发限流，保障管理员账号安全。</p>
        </div>
      }
    >
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-5">
        {error ? (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-[12px] leading-5 text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <div>
              <p>{error}</p>
              {attemptsLeft !== null && attemptsLeft > 0 ? (
                <p className="mt-0.5">还可尝试 {attemptsLeft} 次</p>
              ) : null}
              {cooldown > 0 ? <p className="mt-0.5">{cooldown} 秒后可再次尝试</p> : null}
            </div>
          </div>
        ) : null}

        <div>
          <Label htmlFor="login-username" required>
            用户名
          </Label>
          <Input
            id="login-username"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            required
            value={username}
            invalid={Boolean(usernameError)}
            aria-invalid={Boolean(usernameError)}
            aria-describedby={usernameError ? 'login-username-error' : undefined}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="输入管理员用户名"
            className="h-11 rounded-xl"
            disabled={busy}
          />
          <div id="login-username-error"><FieldError>{usernameError}</FieldError></div>
        </div>

        <div>
          <Label htmlFor="login-password" required>
            密码
          </Label>
          <div className="relative">
            <Input
              id="login-password"
              name="password"
              type={reveal ? 'text' : 'password'}
              autoComplete="current-password"
              required
              value={password}
              invalid={Boolean(passwordError)}
              aria-invalid={Boolean(passwordError)}
              aria-describedby={passwordError ? 'login-password-error' : undefined}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="请输入密码"
              className="h-11 rounded-xl pr-12"
              disabled={busy}
            />
            <button
              type="button"
              onClick={() => setReveal((value) => !value)}
              aria-label={reveal ? '隐藏密码' : '显示密码'}
              aria-pressed={reveal}
              aria-controls="login-password"
              disabled={busy}
              className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-3 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 disabled:opacity-50"
            >
              {reveal ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
            </button>
          </div>
          <div id="login-password-error"><FieldError>{passwordError}</FieldError></div>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="!mt-7 h-11 w-full rounded-xl"
          loading={busy}
          disabled={cooldown > 0}
          iconRight={<ArrowRight className="h-4 w-4" aria-hidden />}
        >
          {cooldown > 0 ? `请等待 ${cooldown} 秒` : busy ? '正在安全登录…' : '登录控制台'}
        </Button>
      </form>
    </AuthLayout>
  );
}
