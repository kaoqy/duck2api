import {
  Cpu,
  Images,
  KeyRound,
  LayoutDashboard,
  Network,
  Rocket,
  ScrollText,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react';

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
}

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

/** 后台统一前缀（站点根路径留给了公共画廊）。 */
export const ADMIN_BASE = '/admin';
export function adminPath(path: string): string {
  if (!path || path === '/') return ADMIN_BASE;
  return path.startsWith('/admin') ? path : `${ADMIN_BASE}${path.startsWith('/') ? '' : '/'}${path}`;
}

export const NAV_ITEMS: NavItem[] = [
  { to: adminPath('/'), label: '概览', icon: LayoutDashboard, end: true },
  { to: adminPath('/keys'), label: 'API 密钥', icon: KeyRound },
  { to: adminPath('/proxies'), label: '代理池', icon: Network },
  { to: adminPath('/gallery'), label: '图片画廊', icon: Images },
  { to: adminPath('/logs'), label: '日志', icon: ScrollText },
  { to: adminPath('/settings'), label: '配置中心', icon: SlidersHorizontal },
  { to: adminPath('/system'), label: '系统', icon: Cpu },
  { to: adminPath('/onboarding'), label: '快速开始', icon: Rocket },
];

export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'workbench',
    label: '工作台',
    items: NAV_ITEMS.filter((item) =>
      [adminPath('/'), adminPath('/onboarding')].includes(item.to),
    ),
  },
  {
    id: 'resources',
    label: '资源',
    items: NAV_ITEMS.filter((item) =>
      [adminPath('/keys'), adminPath('/proxies'), adminPath('/gallery')].includes(item.to),
    ),
  },
  {
    id: 'ops',
    label: '运维',
    items: NAV_ITEMS.filter((item) =>
      [adminPath('/logs'), adminPath('/settings'), adminPath('/system')].includes(item.to),
    ),
  },
];

/** 当前路径 → 页面标题（顶栏与文档标题）。 */
export function pageTitleFor(pathname: string): string {
  const path = pathname.startsWith('/admin') ? pathname.slice('/admin'.length) || '/' : pathname;
  return pageTitleForStripped(path);
}

function pageTitleForStripped(pathname: string): string {
  if (pathname.startsWith('/keys')) return 'API 密钥';
  if (pathname.startsWith('/proxies')) return '代理池';
  if (pathname.startsWith('/gallery')) return '图片画廊';
  if (pathname.startsWith('/logs')) return '日志';
  if (pathname.startsWith('/settings')) return '配置中心';
  if (pathname.startsWith('/system')) return '系统';
  if (pathname.startsWith('/onboarding')) return '快速开始';
  return '概览';
}
