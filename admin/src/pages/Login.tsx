import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';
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

  const fromState = (location.state as { from?: string } | null)?.from;
  const target =
    fromState && fromState.startsWith('/admin') && !fromState.startsWith('/admin/login') && !fromState.startsWith('/admin/setup')
      ? fromState
      : '/admin';

  const startCooldown = (seconds: number) => {
    setCooldown(seconds);
    const timer = window.setInterval(() => {
      setCooldown((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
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
    <AuthLayout title="登录控制台" description="使用管理员账号访问 Duck2Api 管理后台。">
      <form onSubmit={submit} noValidate className="space-y-4">
        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2.5 text-[12px] leading-5 text-danger"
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
          <Label htmlFor="login-password" required>
            密码
          </Label>
          <div className="relative">
            <Input
              id="login-password"
              name="password"
              type={reveal ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              invalid={Boolean(passwordError)}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="请输入密码"
              className="pr-10"
              disabled={busy}
            />
            <button
              type="button"
              onClick={() => setReveal((value) => !value)}
              aria-label={reveal ? '隐藏密码' : '显示密码'}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-faint transition-colors hover:bg-surface-3 hover:text-fg"
            >
              {reveal ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <FieldError>{passwordError}</FieldError>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          className="w-full"
          loading={busy}
          disabled={cooldown > 0}
        >
          {cooldown > 0 ? `请等待 ${cooldown} 秒` : '登录'}
        </Button>
      </form>

      <p className="mt-5 text-center text-[11.5px] leading-5 text-faint">
        登录状态保持 7 天；连续登录失败会触发限流。
      </p>
    </AuthLayout>
  );
}
