import { Suspense, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  ExternalLink,
  KeyRound,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { useAsync } from '@/lib/hooks';
import { pageTitleFor, NAV_GROUPS } from '@/lib/nav';
import { useToast } from '@/lib/toast';
import { Logo } from '@/components/Logo';
import { PasswordDialog } from '@/components/PasswordDialog';
import { Skeleton } from '@/components/kit';

function PageSkeleton() {
  return (
    <div aria-busy="true" aria-label="页面加载中">
      <Skeleton className="h-7 w-32" />
      <Skeleton className="mt-2 h-4 w-64" />
      <div className="mt-6 grid grid-cols-2 gap-4 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="card p-4">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="mt-3 h-7 w-24" />
            <Skeleton className="mt-2 h-3 w-20" />
          </div>
        ))}
      </div>
      <div className="card mt-4 p-5">
        <Skeleton className="h-4 w-24" />
        <div className="mt-4 space-y-3">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-8 w-full" />
          ))}
        </div>
      </div>
    </div>
  );
}

function SidebarContent({
  onNavigate,
  onClose,
}: {
  onNavigate?: () => void;
  onClose?: () => void;
}) {
  const { version } = useAuth();
  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-line px-4">
        <Logo />
        {onClose ? (
          <button
            type="button"
            aria-label="关闭导航"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-3 hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.id} className="pt-5">
            <p className="px-3 pb-2 text-[11px] font-medium tracking-wide text-faint">
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition-colors',
                        isActive
                          ? 'bg-accent-50 font-medium text-accent'
                          : 'text-muted hover:bg-surface-2 hover:text-fg',
                      )
                    }
                  >
                    <item.icon className="h-4 w-4 shrink-0" aria-hidden />
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-line px-4 py-3.5">
        <a
          href="/"
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-between rounded-lg px-1 py-1.5 text-[12px] text-muted transition-colors hover:text-fg"
        >
          公开画廊
          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
        <p className="mt-2 px-1 text-[11px] text-faint">
          Duck2Api{version ? ` v${version.replace(/^v/, '')}` : ''}
        </p>
      </div>
    </div>
  );
}

function Topbar({
  onOpenNav,
  onOpenPassword,
}: {
  onOpenNav: () => void;
  onOpenPassword: () => void;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const { markAuthed } = useAuth();
  const me = useAsync((signal) => api.me(signal), []);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const username = me.data?.username ?? '管理员';
  const initial = username.slice(0, 1).toUpperCase();

  const logout = async () => {
    try {
      await api.logout();
    } catch (err) {
      toast.error('退出登录请求失败', errorMessage(err));
    }
    markAuthed(false);
    navigate('/admin/login', { replace: true });
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-surface/95 px-4 backdrop-blur md:px-8">
      <button
        type="button"
        aria-label="打开导航"
        onClick={onOpenNav}
        className="rounded-lg p-2 text-muted transition-colors hover:bg-surface-3 hover:text-fg md:hidden"
      >
        <Menu className="h-5 w-5" />
      </button>

      <div className="flex min-w-0 items-center gap-2">
        <span className="hidden text-[12px] text-faint sm:inline">控制台</span>
        <span className="hidden text-faint sm:inline">/</span>
        <span className="truncate text-[14px] font-medium text-fg">{pageTitleFor(pathname)}</span>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <a
          href="/"
          target="_blank"
          rel="noreferrer"
          className="hidden h-9 items-center gap-1.5 rounded-lg px-3 text-[12.5px] text-muted transition-colors hover:bg-surface-2 hover:text-fg sm:inline-flex"
        >
          查看画廊
          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            aria-label="账号菜单"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-surface-2"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-50 text-[12px] font-semibold text-accent">
              {initial}
            </span>
            <span className="hidden max-w-[120px] truncate text-[12.5px] text-muted sm:inline">
              {username}
            </span>
            <ChevronDown className="hidden h-3.5 w-3.5 text-faint sm:inline" aria-hidden />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              className="absolute right-0 top-full z-40 mt-2 w-48 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-pop"
            >
              <p className="truncate px-3 py-2 text-[11.5px] text-faint">{username}</p>
              <div className="my-1 h-px bg-line" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenPassword();
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] text-fg transition-colors hover:bg-surface-2"
              >
                <KeyRound className="h-3.5 w-3.5 text-muted" aria-hidden />
                修改密码
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void logout()}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] text-danger transition-colors hover:bg-danger-soft"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden />
                退出登录
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}

export function Shell() {
  const [navOpen, setNavOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setNavOpen(false);
  }, [location.pathname]);

  return (
    <div className="min-h-screen bg-bg">
      <a
        href="#main"
        className="sr-only rounded-lg bg-accent px-3 py-2 text-sm text-accent-fg focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[110]"
      >
        跳到主要内容
      </a>

      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-line bg-surface md:block">
        <SidebarContent />
      </aside>

      {navOpen ? (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="absolute inset-0 bg-overlay animate-fade-in"
            onClick={() => setNavOpen(false)}
            aria-hidden
          />
          <div className="relative z-10 h-full w-72 max-w-[85vw] border-r border-line bg-surface shadow-pop">
            <SidebarContent onNavigate={() => setNavOpen(false)} onClose={() => setNavOpen(false)} />
          </div>
        </div>
      ) : null}

      <div className="min-h-screen md:pl-64">
        <Topbar onOpenNav={() => setNavOpen(true)} onOpenPassword={() => setPasswordOpen(true)} />
        <main id="main" className="mx-auto w-full max-w-[1280px] px-4 pb-14 pt-6 md:px-8 md:pt-8">
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      <PasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
    </div>
  );
}
