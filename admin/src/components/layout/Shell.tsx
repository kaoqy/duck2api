import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  ChevronRight,
  Command,
  ExternalLink,
  KeyRound,
  LogOut,
  Menu,
  Search,
  X,
} from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { useAsync, useDialog, useHotkey, useIsMobile } from '@/lib/hooks';
import { pageTitleFor, NAV_GROUPS, NAV_ITEMS } from '@/lib/nav';
import { useToast } from '@/lib/toast';
import { Logo } from '@/components/Logo';
import { Badge, CopyButton, Modal, SearchInput, Skeleton } from '@/components/kit';

const PasswordDialog = lazy(() => import(/* webpackChunkName: "password-dialog" */ '@/components/PasswordDialog')
  .then((module) => ({ default: module.PasswordDialog })));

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
      <div className="flex h-20 shrink-0 items-center justify-between px-6">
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

      <div className="mx-4 mb-1 flex items-center gap-2.5 rounded-xl border border-line bg-surface-2 px-3 py-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-[11px] font-bold text-accent">D2</span>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-semibold text-fg">管理工作空间</p>
          <p className="mt-0.5 text-[10px] text-faint">Duck.ai · OpenAI 兼容</p>
        </div>
        <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />
      </div>

      <nav aria-label="主导航" className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {NAV_GROUPS.map((group) => (
          <div key={group.id} className="pt-5">
            <p className="px-3 pb-2 text-[10px] font-semibold tracking-[0.12em] text-faint">
              {group.label}
            </p>
            <ul className="space-y-1">
              {group.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.end}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'group flex min-h-10 items-center gap-3 rounded-lg border px-3 py-2 text-[12.5px] transition-colors',
                        isActive
                          ? 'border-accent/10 bg-accent-50 font-semibold text-accent shadow-sm'
                          : 'border-transparent text-muted hover:bg-surface-2 hover:text-fg',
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

      <div className="shrink-0 px-4 pb-5 pt-3">
        <div className="mb-4 rounded-xl border border-line bg-surface-2 p-3">
          <p className="text-[9px] font-semibold tracking-[0.15em] text-faint">API ENDPOINT</p>
          <div className="mt-1.5 flex items-center gap-1">
            <span className="mono min-w-0 flex-1 truncate text-[10px] text-muted" title={`${window.location.origin}/v1`}>{window.location.host}/v1</span>
            <CopyButton text={`${window.location.origin}/v1`} iconOnly label="复制 API 接入地址" className="h-6 w-6" />
          </div>
        </div>
        <a
          href="/"
          target="_blank"
          rel="noreferrer"
          className="flex items-center justify-between rounded-lg px-2 py-1.5 text-[11.5px] text-muted transition-colors hover:bg-surface-2 hover:text-accent"
        >
          公开画廊
          <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
        <p className="mt-2 px-2 text-[10px] text-faint">
          Duck2Api{version ? ` v${version.replace(/^v/, '')}` : ''}
        </p>
      </div>
    </div>
  );
}

function Topbar({
  onOpenNav,
  onOpenPassword,
  onOpenJump,
}: {
  onOpenNav: () => void;
  onOpenPassword: () => void;
  onOpenJump: () => void;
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
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        menuRef.current?.querySelector<HTMLButtonElement>('[aria-haspopup]')?.focus();
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const nodes = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
        if (!nodes.length) return;
        event.preventDefault();
        const index = nodes.indexOf(document.activeElement as HTMLButtonElement);
        nodes[(index + (event.key === 'ArrowDown' ? 1 : nodes.length - 1)) % nodes.length]?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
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
    <header className="sticky top-0 z-30 flex h-[68px] items-center gap-3 border-b border-line/80 bg-surface/95 px-4 backdrop-blur md:px-8">
      <button
        type="button"
        aria-label="打开导航"
        onClick={onOpenNav}
        className="rounded-lg p-2 text-muted transition-colors hover:bg-surface-3 hover:text-fg md:hidden"
      >
        <Menu className="h-5 w-5" />
      </button>

      <div className="flex min-w-0 items-center gap-2">
        <span className="hidden text-[12px] text-faint sm:inline">工作空间</span>
        <ChevronRight className="hidden h-3 w-3 text-line-strong sm:inline" aria-hidden />
        <span className="truncate text-[12px] font-semibold text-fg">{pageTitleFor(pathname)}</span>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <button type="button" onClick={onOpenJump} aria-label="快速跳转（Command 或 Control + K）" className="mr-1 flex h-9 items-center gap-2 rounded-lg border border-line bg-surface-2 px-2.5 text-[11px] text-faint transition hover:border-line-strong hover:text-fg">
          <Search className="h-3.5 w-3.5" aria-hidden />
          <span className="hidden lg:inline">快速跳转</span>
          <span className="hidden items-center gap-0.5 rounded border border-line bg-surface px-1 py-0.5 text-[9px] lg:inline-flex"><Command className="h-2.5 w-2.5" aria-hidden />K</span>
        </button>
        <a
          href="/"
          target="_blank"
          rel="noreferrer"
          className="hidden h-9 items-center gap-1.5 rounded-lg px-3 text-[11.5px] text-muted transition-colors hover:bg-surface-2 hover:text-fg sm:inline-flex"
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
            <span className="flex h-8 w-8 items-center justify-center rounded-full border border-accent/15 bg-accent-50 text-[11px] font-semibold text-accent">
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

export default function Shell() {
  const [navOpen, setNavOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpQuery, setJumpQuery] = useState('');
  const location = useLocation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const navRef = useDialog(navOpen && isMobile, () => setNavOpen(false));
  useHotkey({ key: 'k', meta: true }, () => setJumpOpen((open) => !open));

  useEffect(() => {
    setNavOpen(false);
  }, [location.pathname]);

  useEffect(() => { if (!isMobile) setNavOpen(false); }, [isMobile]);

  const jumpItems = NAV_ITEMS.filter((item) => item.label.toLowerCase().includes(jumpQuery.trim().toLowerCase()));

  return (
    <div className="min-h-screen bg-bg">
      <a
        href="#main"
        className="sr-only rounded-lg bg-accent px-3 py-2 text-sm text-accent-fg focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[110]"
      >
        跳到主要内容
      </a>

      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-line/80 bg-surface md:block">
        <SidebarContent />
      </aside>

      {navOpen && isMobile ? (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="absolute inset-0 bg-overlay animate-fade-in"
            onClick={() => setNavOpen(false)}
            aria-hidden
          />
          <div ref={navRef} role="dialog" aria-modal="true" aria-label="移动端主导航" tabIndex={-1} className="relative z-10 h-full w-72 max-w-[85vw] border-r border-line bg-surface shadow-pop">
            <SidebarContent onNavigate={() => setNavOpen(false)} onClose={() => setNavOpen(false)} />
          </div>
        </div>
      ) : null}

      <div className="min-h-screen min-w-0 md:pl-64">
        <Topbar onOpenNav={() => setNavOpen(true)} onOpenPassword={() => setPasswordOpen(true)} onOpenJump={() => setJumpOpen(true)} />
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1440px] px-4 pb-16 pt-6 outline-none sm:px-6 md:px-8 md:pt-9 xl:px-10">
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </main>
      </div>

      {passwordOpen ? <Suspense fallback={null}><PasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} /></Suspense> : null}

      <Modal open={jumpOpen} onOpenChange={(open) => { setJumpOpen(open); if (!open) setJumpQuery(''); }} title="快速跳转" description="找到你需要的工作台页面。" size="sm">
        <SearchInput value={jumpQuery} onChange={setJumpQuery} placeholder="搜索页面名称…" className="sm:max-w-none" />
        <div className="mt-3 space-y-1">
          {jumpItems.map((item) => <button key={item.to} type="button" onClick={() => { navigate(item.to); setJumpOpen(false); setJumpQuery(''); }} className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-[13px] text-muted transition hover:bg-accent-50 hover:text-accent"><item.icon className="h-4 w-4" aria-hidden /><span className="flex-1">{item.label}</span>{location.pathname === item.to ? <Badge tone="blue">当前</Badge> : <ChevronRight className="h-3.5 w-3.5 text-faint" aria-hidden />}</button>)}
          {jumpItems.length === 0 ? <p className="py-8 text-center text-[12px] text-faint">没有匹配的页面</p> : null}
        </div>
      </Modal>
    </div>
  );
}
