import { lazy, Suspense, useEffect } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import { AuthProvider, useAuth } from '@/lib/auth';
import { useDocumentTitle } from '@/lib/hooks';
import { pageTitleFor } from '@/lib/nav';
import { ToastProvider } from '@/lib/toast';
import { Logo } from '@/components/Logo';
import { Button, Spinner } from '@/components/kit';

const Shell = lazy(() => import(/* webpackChunkName: "admin-shell" */ '@/components/layout/Shell'));
const PublicGalleryPage = lazy(
  () => import(/* webpackChunkName: "page-public-gallery" */ '@/pages/PublicGallery'),
);
const LoginPage = lazy(() => import(/* webpackChunkName: "page-login" */ '@/pages/Login'));
const SetupPage = lazy(() => import(/* webpackChunkName: "page-setup" */ '@/pages/Setup'));
const DashboardPage = lazy(() => import(/* webpackChunkName: "page-dashboard" */ '@/pages/Dashboard'));
const KeysPage = lazy(() => import(/* webpackChunkName: "page-keys" */ '@/pages/Keys'));
const GalleryPage = lazy(() => import(/* webpackChunkName: "page-gallery" */ '@/pages/Gallery'));
const ProxiesPage = lazy(() => import(/* webpackChunkName: "page-proxies" */ '@/pages/Proxies'));
const LogsPage = lazy(() => import(/* webpackChunkName: "page-logs" */ '@/pages/Logs'));
const SettingsPage = lazy(() => import(/* webpackChunkName: "page-settings" */ '@/pages/Settings'));
const SystemPage = lazy(() => import(/* webpackChunkName: "page-system" */ '@/pages/System'));
const OnboardingPage = lazy(() => import(/* webpackChunkName: "page-onboarding" */ '@/pages/Onboarding'));

function Splash({ label = '加载中…' }: { label?: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-bg px-4">
      <Logo />
      <div className="flex items-center gap-2 text-[12.5px] text-muted">
        <Spinner className="h-3.5 w-3.5" />
        {label}
      </div>
    </div>
  );
}

function AuthErrorScreen({ message, onRetry, retrying }: { message: string; onRetry: () => void; retrying: boolean }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4">
      <div className="card w-full max-w-md p-6 text-center">
        <span className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-danger-soft text-danger">
          <AlertCircle className="h-5 w-5" aria-hidden />
        </span>
        <h1 className="text-[16px] font-semibold text-fg">无法连接服务</h1>
        <p className="mt-1.5 text-[12.5px] leading-5 text-muted">登录状态检查失败，可能是反向代理或网络问题。</p>
        <p className="mt-3 break-words rounded-lg border border-line bg-surface-2 px-3 py-2 text-left text-[12px] leading-5 text-muted">
          {message}
        </p>
        <Button className="mt-5" variant="primary" loading={retrying} onClick={onRetry}>
          重新连接
        </Button>
      </div>
    </div>
  );
}

/** 后台路由：登录态判断、初始化跳转、控制台外壳。 */
function AdminRoutes() {
  const { status, authed, needsSetup, error, refresh } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const pathname = location.pathname;
  const onAuthPage = pathname === '/admin/login' || pathname === '/admin/setup';

  useDocumentTitle(
    onAuthPage ? (pathname === '/admin/setup' ? '初始化' : '登录') : pageTitleFor(pathname),
  );

  useEffect(() => {
    if (status !== 'ready') return;
    if (needsSetup && pathname !== '/admin/setup') {
      navigate('/admin/setup', { replace: true });
    } else if (!needsSetup && !authed && !onAuthPage) {
      navigate('/admin/login', { replace: true, state: { from: pathname } });
    } else if (!needsSetup && authed && onAuthPage) {
      navigate('/admin', { replace: true });
    }
  }, [status, authed, needsSetup, pathname, onAuthPage, navigate]);

  if (status === 'loading') return <Splash label="正在检查登录状态…" />;
  if (status === 'error') {
    return (
      <AuthErrorScreen
        message={error ?? '未知错误'}
        retrying={false}
        onRetry={() => void refresh()}
      />
    );
  }
  if (needsSetup && pathname !== '/admin/setup') return <Splash label="正在前往初始化…" />;
  if (!needsSetup && !authed && !onAuthPage) return <Splash label="正在前往登录…" />;
  if (!needsSetup && authed && onAuthPage) return <Splash label="正在进入控制台…" />;

  return (
    <Suspense fallback={<Splash />}>
      <Routes>
        <Route path="setup" element={<SetupPage />} />
        <Route path="login" element={<LoginPage />} />
        <Route path="" element={<Shell />}>
          <Route index element={<DashboardPage />} />
          <Route path="keys" element={<KeysPage />} />
          <Route path="gallery" element={<GalleryPage />} />
          <Route path="proxies" element={<ProxiesPage />} />
          <Route path="logs" element={<LogsPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="system" element={<SystemPage />} />
          <Route path="onboarding" element={<OnboardingPage />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <Routes>
          {/* 站点根路径：免登录公共画廊 */}
          <Route
            path="/"
            element={
              <Suspense fallback={<Splash label="正在打开画廊…" />}>
                <PublicGalleryPage />
              </Suspense>
            }
          />
          {/* 后台：cookie 会话，逐页鉴权 */}
          <Route
            path="/admin/*"
            element={
              <AuthProvider>
                <AdminRoutes />
              </AuthProvider>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </ToastProvider>
    </BrowserRouter>
  );
}
