import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertTriangle,
  Globe2,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Waypoints,
  Zap,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, errorMessage, type ProxyNode } from '@/lib/api';
import { cn } from '@/lib/cn';
import {
  formatBytes,
  formatMs,
  formatNumber,
  formatPercent,
  formatRelative,
} from '@/lib/format';
import { useAsync, useDebouncedValue, useMediaQuery } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import { SubscriptionsPanel } from '@/components/SubscriptionsPanel';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  FieldError,
  Input,
  Label,
  PageHeader,
  SearchInput,
  Select,
  Skeleton,
  StatCard,
  Switch,
  TableWrap,
  Td,
  Th,
  Tabs,
} from '@/components/kit';

type Tab = 'nodes' | 'subscriptions';
type NodeFilter = 'all' | 'healthy' | 'unhealthy' | 'disabled';

function HealthDot({ proxy }: { proxy: ProxyNode }) {
  const checked = Boolean(proxy.health.checked_at);
  return (
    <span
      className={cn(
        'h-2.5 w-2.5 shrink-0 rounded-full',
        proxy.health.ok ? 'bg-success' : checked ? 'bg-danger' : 'bg-faint/40',
      )}
      aria-hidden
    />
  );
}

function NodeRow({
  proxy,
  checking,
  busy,
  onCheck,
  onToggle,
  onEdit,
  onDelete,
}: {
  proxy: ProxyNode;
  checking: boolean;
  busy: boolean;
  onCheck: () => void;
  onToggle: (enabled: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const cooling = proxy.cooldown_until > Date.now();
  return (
    <tr className="border-b border-line/70 transition-colors last:border-b-0 hover:bg-surface-2/60">
      <Td>
        <div className="flex flex-wrap items-center gap-2">
          <HealthDot proxy={proxy} />
          <span className="break-words font-semibold text-fg">{proxy.label}</span>
          {!proxy.enabled ? <Badge>已停用</Badge> : null}
          {proxy.source === 'subscription' ? <Badge tone="blue">订阅</Badge> : null}
        </div>
        <p className="mono mt-1 truncate text-[11px] text-faint">
          {proxy.host}:{proxy.port} · {proxy.type}
          {proxy.username ? ' · 已认证' : ''}
        </p>
        {proxy.health.error ? (
          <p className="mt-1 max-w-[280px] truncate text-[11px] text-danger" title={proxy.health.error}>
            {proxy.health.error}
          </p>
        ) : null}
      </Td>

      <Td>
        <div
          className={cn(
            'flex items-center gap-1.5 text-[12px]',
            proxy.health.ok ? 'text-success' : proxy.health.checked_at ? 'text-danger' : 'text-faint',
          )}
        >
          {proxy.health.ok ? '健康' : proxy.health.checked_at ? '异常' : '未检测'}
        </div>
        <p className="mt-0.5 whitespace-nowrap text-[11px] text-faint">
          {proxy.health.latency_ms != null ? formatMs(proxy.health.latency_ms) : '—'}
          {proxy.health.checked_at ? ` · ${formatRelative(proxy.health.checked_at)}` : ''}
        </p>
      </Td>

      <Td>
        <div className="flex items-center gap-1.5">
          <span className="nums text-[12.5px] text-fg">{proxy.priority}</span>
          <span className="text-[11px] text-faint">/ 权重 {proxy.weight}</span>
        </div>
        {cooling ? (
          <Badge tone="amber" className="mt-1">
            冷却中
          </Badge>
        ) : null}
        {proxy.fail_count > 0 ? (
          <p className="mt-0.5 text-[11px] text-danger">连续失败 {proxy.fail_count}</p>
        ) : null}
      </Td>

      <Td className="hidden lg:table-cell">
        <p className="nums text-[12px] text-fg">
          {formatNumber(proxy.stats.requests)} 次
          <span className="ml-2 text-[11px] text-faint">
            成功率 {formatPercent(proxy.stats.successRate)}
          </span>
        </p>
        <p className="mt-0.5 text-[11px] text-faint">今日 {formatBytes(proxy.stats.todayBytes)}</p>
      </Td>

      <Td>
        <Switch
          checked={proxy.enabled}
          disabled={busy}
          onCheckedChange={onToggle}
          label={`${proxy.enabled ? '停用' : '启用'}节点 ${proxy.label}`}
        />
      </Td>

      <Td>
        <div className="flex items-center justify-end gap-0.5">
          <Button
            size="sm"
            variant="ghost"
            loading={checking}
            disabled={busy}
            onClick={onCheck}
            icon={<Zap className="h-3.5 w-3.5" />}
            aria-label={`检测节点 ${proxy.label}`}
          >
            检测
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={onEdit}
            icon={<Pencil className="h-3.5 w-3.5" />}
            aria-label={`编辑节点 ${proxy.label}`}
          >
            编辑
          </Button>
          <Button
            size="sm"
            variant="danger-ghost"
            disabled={busy}
            onClick={onDelete}
            icon={<Trash2 className="h-3.5 w-3.5" />}
            aria-label={`删除节点 ${proxy.label}`}
          >
            删除
          </Button>
        </div>
      </Td>
    </tr>
  );
}

function NodeCard({
  proxy,
  checking,
  busy,
  onCheck,
  onToggle,
  onEdit,
  onDelete,
}: {
  proxy: ProxyNode;
  checking: boolean;
  busy: boolean;
  onCheck: () => void;
  onToggle: (enabled: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const cooling = proxy.cooldown_until > Date.now();
  const healthText = proxy.health.ok ? '健康' : proxy.health.checked_at ? '异常' : '未检测';
  const healthTone = proxy.health.ok ? 'text-success' : proxy.health.checked_at ? 'text-danger' : 'text-faint';
  return (
    <Card className="flex h-full flex-col p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <HealthDot proxy={proxy} />
            <span className="break-words text-[14px] font-semibold text-fg">{proxy.label}</span>
            {!proxy.enabled ? <Badge>已停用</Badge> : null}
            {proxy.source === 'subscription' ? <Badge tone="blue">订阅</Badge> : null}
          </div>
          <p className="mono mt-1 truncate text-[11px] text-faint">
            {proxy.host}:{proxy.port} · {proxy.type}
            {proxy.username ? ' · 已认证' : ''}
          </p>
        </div>
        <Switch
          checked={proxy.enabled}
          disabled={busy}
          onCheckedChange={onToggle}
          label={`${proxy.enabled ? '停用' : '启用'}节点 ${proxy.label}`}
        />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4 rounded-xl bg-surface-2 px-3.5 py-3 text-[11.5px]">
        <div>
          <p className="text-faint">健康状态</p>
          <p className={cn('mt-1 font-medium', healthTone)}>{healthText} · {proxy.health.latency_ms != null ? formatMs(proxy.health.latency_ms) : '—'}</p>
          <p className="mt-1 text-[11px] text-faint">{proxy.health.checked_at ? formatRelative(proxy.health.checked_at) : '等待首次检测'}</p>
        </div>
        <div>
          <p className="text-faint">优先级 / 权重</p>
          <p className="nums mt-1 text-fg">{proxy.priority} <span className="text-faint">/ {proxy.weight}</span></p>
          {cooling ? <Badge tone="amber" className="mt-1">冷却中</Badge> : null}
          {proxy.fail_count > 0 ? <p className="mt-1 text-danger">连续失败 {proxy.fail_count}</p> : null}
        </div>
      </div>
      <div className="mb-4 mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-faint">
        <span>请求 <span className="nums text-muted">{formatNumber(proxy.stats.requests)}</span> 次</span>
        <span>成功率 <span className="nums text-muted">{formatPercent(proxy.stats.successRate)}</span></span>
        <span>今日 <span className="nums text-muted">{formatBytes(proxy.stats.todayBytes)}</span></span>
      </div>

      {proxy.health.error ? (
        <p className="mb-4 break-words rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[11px] leading-5 text-danger">
          {proxy.health.error}
        </p>
      ) : null}

      <div className="mt-auto flex flex-wrap items-center justify-end gap-1 border-t border-line pt-3">
        <Button
          size="sm"
          variant="ghost"
          loading={checking}
          disabled={busy}
          onClick={onCheck}
          icon={<Zap className="h-3.5 w-3.5" />}
        >
          检测
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={onEdit}
          icon={<Pencil className="h-3.5 w-3.5" />}
        >
          编辑
        </Button>
        <Button
          size="sm"
          variant="danger-ghost"
          disabled={busy}
          onClick={onDelete}
          icon={<Trash2 className="h-3.5 w-3.5" />}
        >
          删除
        </Button>
      </div>
    </Card>
  );
}

export default function ProxiesPage() {
  const toast = useToast();
  const proxies = useAsync((signal) => api.proxies(signal), [], { refreshMs: 20_000 });
  const [tab, setTab] = useState<Tab>('nodes');
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 200);
  const [filter, setFilter] = useState<NodeFilter>('all');
  const useCards = useMediaQuery('(max-width: 1279px)');
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [enablingSocks, setEnablingSocks] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<ProxyNode | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ProxyNode | null>(null);
  const [deleting, setDeleting] = useState(false);

  const items = useMemo(() => proxies.data?.items ?? [], [proxies.data]);
  const mode = proxies.data?.mode ?? 'croxy';
  const socksEnabled = proxies.data?.socksEnabled !== false;
  const { healthy, avgLatency, totalBytes } = useMemo(() => {
    const ok = items.filter((item) => item.enabled && item.health.ok);
    const timed = ok.filter((item) => item.health.latency_ms != null);
    return {
      healthy: ok.length,
      avgLatency: timed.length ? timed.reduce((sum, item) => sum + (item.health.latency_ms ?? 0), 0) / timed.length : null,
      totalBytes: items.reduce((sum, item) => sum + (item.stats.todayBytes ?? 0), 0),
    };
  }, [items]);
  const visible = useMemo(() => {
    const q = debounced.trim().toLowerCase();
    return items.filter((item) => {
      if (filter === 'healthy' && (!item.enabled || !item.health.ok)) return false;
      if (filter === 'unhealthy' && (!item.enabled || item.health.ok)) return false;
      if (filter === 'disabled' && item.enabled) return false;
      return !q || `${item.label} ${item.host}:${item.port} ${item.type} ${item.health.error ?? ''}`.toLowerCase().includes(q);
    });
  }, [items, debounced, filter]);
  const nodeBusy = checkingAll || checkingId !== null || resetting || busyId !== null || deleting;

  const applyItem = (item: ProxyNode) => {
    proxies.setData((prev) =>
      prev ? { ...prev, items: prev.items.map((existing) => (existing.id === item.id ? item : existing)) } : prev,
    );
  };

  const checkOne = async (proxy: ProxyNode) => {
    if (nodeBusy) return;
    setCheckingId(proxy.id);
    try {
      const res = await api.checkProxy(proxy.id);
      applyItem(res.item);
      toast[res.item.health.ok ? 'success' : 'error'](
        res.item.health.ok ? '节点可用' : '节点异常',
        res.item.health.ok
          ? `${proxy.label} · ${formatMs(res.item.health.latency_ms)}`
          : res.item.health.error ?? proxy.label,
      );
    } catch (err) {
      toast.error('检测失败', errorMessage(err));
    } finally {
      setCheckingId(null);
    }
  };

  const checkAll = async () => {
    if (nodeBusy || items.length === 0) return;
    setCheckingAll(true);
    try {
      const res = await api.checkAllProxies();
      proxies.setData((prev) => (prev ? { ...prev, items: res.items } : prev));
      const ok = res.items.filter((item) => item.health.ok).length;
      toast.success('批量检测完成', `${ok} / ${res.items.length} 个节点可用`);
    } catch (err) {
      toast.error('批量检测失败', errorMessage(err));
    } finally {
      setCheckingAll(false);
    }
  };

  const enableSocks = async () => {
    setEnablingSocks(true);
    try {
      await api.updateSetting('socks.enabled', true);
      toast.success('SOCKS 分流已启用', '正在重新加载代理池');
      window.setTimeout(() => proxies.reload(), 300);
    } catch (err) {
      toast.error('启用失败', errorMessage(err));
    } finally {
      setEnablingSocks(false);
    }
  };

  const resetPriority = async () => {
    if (nodeBusy || items.length === 0) return;
    setResetting(true);
    try {
      const res = await api.resetProxyPriority();
      proxies.setData((prev) => (prev ? { ...prev, items: res.items } : prev));
      toast.success('已恢复优先级', `${res.count} 个节点的优先级与冷却已重置`);
    } catch (err) {
      toast.error('重置失败', errorMessage(err));
    } finally {
      setResetting(false);
    }
  };

  const toggle = async (proxy: ProxyNode, enabled: boolean) => {
    if (nodeBusy) return;
    setBusyId(proxy.id);
    try {
      const res = await api.updateProxy(proxy.id, { enabled });
      applyItem(res.item);
      toast.success(enabled ? '节点已启用' : '节点已停用', proxy.label);
    } catch (err) {
      toast.error('操作失败', errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try {
      await api.deleteProxy(pendingDelete.id);
      toast.success('节点已删除', pendingDelete.label);
      setPendingDelete(null);
      proxies.reload();
    } catch (err) {
      toast.error('删除失败', errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="代理池"
        description="管理 SOCKS 出口、健康状态与自动同步的代理订阅。修改后即时生效。"
        actions={
          <Button
            size="sm"
            variant="secondary"
            loading={proxies.refreshing}
            onClick={proxies.reload}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            刷新
          </Button>
        }
      />

      {proxies.status === 'loading' && !proxies.data ? (
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => <Card key={index} className="p-5"><Skeleton className="h-3 w-20" /><Skeleton className="mt-4 h-7 w-24" /><Skeleton className="mt-3 h-3 w-3/4" /></Card>)}
        </div>
      ) : proxies.data ? (
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard
          icon={Network}
          label="当前模式"
          value={mode === 'socks' ? 'SOCKS' : 'Croxy'}
          hint={mode === 'socks' ? '请求经由 SOCKS 节点分流' : '使用网页会话回退'}
        />
        <StatCard
          icon={Activity}
          label="可用节点"
          value={
            <>
              {formatNumber(healthy)}
              <span className="text-[14px] font-normal text-faint">
                {' '}
                / {formatNumber(items.length)}
              </span>
            </>
          }
          hint="已启用且检测健康"
        />
        <StatCard
          icon={Zap}
          label="平均延迟"
          value={avgLatency === null ? '—' : formatMs(avgLatency)}
          hint="已启用的健康节点"
        />
        <StatCard
          icon={Globe2}
          label="今日流量"
          value={formatBytes(totalBytes)}
          hint="所有节点累计"
        />
      </div>
      ) : null}

      {proxies.data && !socksEnabled ? (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-danger/25 bg-danger-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 text-[12.5px] leading-5 text-danger">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              SOCKS 分流已被关闭（配置项 <span className="mono">socks.enabled</span> 为关闭状态），节点不会参与任何请求。
              开启后，已启用且检测健康的节点才会被使用。
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              to="/admin/settings"
              className="inline-flex h-8 items-center rounded-lg border border-line bg-surface px-3 text-[12px] text-muted hover:text-fg"
            >
              配置中心
            </Link>
            <Button size="sm" variant="primary" loading={enablingSocks} onClick={() => void enableSocks()}>
              启用 SOCKS 分流
            </Button>
          </div>
        </div>
      ) : null}

      {proxies.data && mode === 'croxy' && socksEnabled ? (
        <div className="mt-4 flex flex-col gap-3 rounded-xl border border-warn/25 bg-warn-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 text-[12.5px] leading-5 text-warn">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span>
              当前没有可用的 SOCKS 节点，请求正在使用 croxy 网页会话回退。新增并启用节点后会自动切换到 SOCKS 分流。
            </span>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setEditing(null);
              setDrawerOpen(true);
            }}
            icon={<Plus className="h-3.5 w-3.5" />}
          >
            新增节点
          </Button>
        </div>
      ) : null}

      <div className="mt-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <Tabs
          items={[
            { id: 'nodes', label: '代理节点', count: items.length },
            { id: 'subscriptions', label: '代理订阅' },
          ]}
          value={tab}
          onChange={(value) => setTab(value as Tab)}
        />
        {tab === 'nodes' ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={checkingAll}
              disabled={nodeBusy || items.length === 0}
              onClick={() => void checkAll()}
              icon={<RefreshCw className={cn('h-3.5 w-3.5', checkingAll && 'animate-spin')} />}
            >
              批量检测
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={resetting}
              disabled={nodeBusy || items.length === 0}
              onClick={() => void resetPriority()}
              icon={<Activity className="h-3.5 w-3.5" />}
            >
              恢复优先级
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setEditing(null);
                setDrawerOpen(true);
              }}
              icon={<Plus className="h-3.5 w-3.5" />}
            >
              新增节点
            </Button>
          </div>
        ) : null}
      </div>

      {proxies.status === 'error' && proxies.data ? (
        <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warn/20 bg-warn-soft px-4 py-3 text-[12px] text-warn">
          <span>代理池状态刷新失败，当前显示上次成功加载的数据。</span>
          <Button size="sm" variant="ghost" onClick={proxies.reload}>重试</Button>
        </div>
      ) : null}

      {tab === 'nodes' && items.length > 0 ? (
        <Card className="mt-4 flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-[14px] font-semibold text-fg">出口节点</h2>
            <p className="mt-1 text-[11.5px] text-faint">每 20 秒更新状态 · {formatNumber(healthy)} 个节点可参与分流</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <SearchInput value={query} onChange={setQuery} placeholder="搜索名称、地址或错误信息" className="sm:w-64" />
            <Select value={filter} onChange={(event) => setFilter(event.target.value as NodeFilter)} aria-label="筛选节点状态" className="h-9 sm:w-36">
              <option value="all">全部状态</option>
              <option value="healthy">可用节点</option>
              <option value="unhealthy">异常 / 未检测</option>
              <option value="disabled">已停用</option>
            </Select>
          </div>
        </Card>
      ) : null}

      <div className="mt-4">
        {tab === 'subscriptions' ? (
          <SubscriptionsPanel onChanged={proxies.reload} />
        ) : proxies.status === 'error' && !proxies.data ? (
          <Card>
            <ErrorState title="代理节点加载失败" error={proxies.error} onRetry={proxies.reload} />
          </Card>
        ) : proxies.status === 'loading' && !proxies.data ? (
          <Card className="space-y-3 p-5">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-12 w-full" />
            ))}
          </Card>
        ) : items.length === 0 ? (
          <Card>
            <EmptyState
              icon={Waypoints}
              title="还没有代理节点"
              description="手动添加 SOCKS 节点，或在「代理订阅」里粘贴订阅 URL 自动导入。"
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      setEditing(null);
                      setDrawerOpen(true);
                    }}
                    icon={<Plus className="h-3.5 w-3.5" />}
                  >
                    新增节点
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setTab('subscriptions')}>
                    使用代理订阅
                  </Button>
                </div>
              }
            />
          </Card>
        ) : visible.length === 0 ? (
          <Card><EmptyState icon={Waypoints} title="没有匹配的节点" description="试试其他关键词或状态，也可以清除当前筛选。" action={<Button size="sm" variant="secondary" onClick={() => { setQuery(''); setFilter('all'); }}>清除筛选</Button>} /></Card>
        ) : useCards ? (
            <div className="grid gap-4 md:grid-cols-2">
              {visible.map((proxy) => (
                <NodeCard
                  key={proxy.id}
                  proxy={proxy}
                  checking={checkingAll || checkingId === proxy.id}
                  busy={nodeBusy}
                  onCheck={() => void checkOne(proxy)}
                  onToggle={(enabled) => void toggle(proxy, enabled)}
                  onEdit={() => {
                    setEditing(proxy);
                    setDrawerOpen(true);
                  }}
                  onDelete={() => setPendingDelete(proxy)}
                />
              ))}
            </div>
        ) : (
            <Card className="overflow-hidden">
              <TableWrap>
                <thead>
                  <tr>
                    <Th>节点</Th>
                    <Th>健康状态</Th>
                    <Th>优先级 / 权重</Th>
                    <Th className="hidden lg:table-cell">请求</Th>
                    <Th>启用</Th>
                    <Th className="text-right">操作</Th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((proxy) => (
                    <NodeRow
                      key={proxy.id}
                      proxy={proxy}
                      checking={checkingAll || checkingId === proxy.id}
                      busy={nodeBusy}
                      onCheck={() => void checkOne(proxy)}
                      onToggle={(enabled) => void toggle(proxy, enabled)}
                      onEdit={() => {
                        setEditing(proxy);
                        setDrawerOpen(true);
                      }}
                      onDelete={() => setPendingDelete(proxy)}
                    />
                  ))}
                </tbody>
              </TableWrap>
            </Card>
        )}
      </div>

      {tab === 'nodes' && items.length > 0 ? (
        <div className="mt-4 flex flex-col justify-between gap-2 text-[11.5px] leading-5 text-faint lg:flex-row">
          <p className="flex items-start gap-1.5"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />节点失败后会降级并冷却，成功后自动恢复；也可手动恢复优先级。</p>
          <span className="shrink-0">显示 {formatNumber(visible.length)} / {formatNumber(items.length)} 个节点</span>
        </div>
      ) : null}

      <ProxyDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        editing={editing}
        onSaved={() => proxies.reload()}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title="删除代理节点？"
        description={
          <>
            节点 <span className="mono text-fg">{pendingDelete?.label}</span>（{pendingDelete?.host}:
            {pendingDelete?.port}）将立即停止参与分流。
          </>
        }
        confirmLabel="删除节点"
        loading={deleting}
        onConfirm={() => void remove()}
      />
    </div>
  );
}

function ProxyDrawer({
  open,
  onOpenChange,
  editing,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: ProxyNode | null;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [label, setLabel] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('');
  const [type, setType] = useState('socks5');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [weight, setWeight] = useState('50');
  const [priority, setPriority] = useState('100');
  const [enabled, setEnabled] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setLabel(editing.label);
      setHost(editing.host);
      setPort(String(editing.port));
      setType(editing.type);
      setUsername(editing.username ?? '');
      setPassword('');
      setWeight(String(editing.weight));
      setPriority(String(editing.priority ?? 100));
      setEnabled(editing.enabled);
    } else {
      setLabel('');
      setHost('');
      setPort('');
      setType('socks5');
      setUsername('');
      setPassword('');
      setWeight('50');
      setPriority('100');
      setEnabled(true);
    }
    setSubmitted(false);
    setServerError(null);
  }, [open, editing]);

  const labelIssue = !label.trim() ? '请输入节点名称' : null;
  const hostIssue = !host.trim() ? '请输入主机地址' : null;
  const portNumber = Number(port);
  const portIssue =
    !Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535
      ? '端口需在 1–65535 之间'
      : null;
  const weightNumber = Number(weight);
  const weightIssue =
    !Number.isInteger(weightNumber) || weightNumber < 1 || weightNumber > 100
      ? '权重需为 1–100 的整数'
      : null;
  const priorityNumber = Number(priority);
  const priorityIssue =
    priority.trim() === '' || !Number.isInteger(priorityNumber) || priorityNumber < 0 || priorityNumber > 100
      ? '优先级需为 0–100 的整数'
      : null;
  const labelError = submitted ? labelIssue : null;
  const hostError = submitted ? hostIssue : null;
  const portError = submitted ? portIssue : null;
  const weightError = submitted ? weightIssue : null;
  const priorityError = submitted ? priorityIssue : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setSubmitted(true);
    setServerError(null);
    if (labelIssue || hostIssue || portIssue || weightIssue || priorityIssue) return;

    setBusy(true);
    try {
      const common = {
        label: label.trim(),
        host: host.trim(),
        port: portNumber,
        type,
        username: username.trim(),
        weight: weightNumber,
        priority: priorityNumber,
        enabled,
      };
      if (editing) {
        await api.updateProxy(editing.id, {
          ...common,
          ...(password ? { password } : {}),
        });
        toast.success('节点已更新', label.trim());
      } else {
        await api.createProxy({
          ...common,
          ...(password ? { password } : {}),
        });
        toast.success('节点已添加', label.trim());
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => { if (!busy) onOpenChange(next); }}
      title={editing ? '编辑代理节点' : '新增代理节点'}
      description="仅支持 SOCKS5 / SOCKS4（不支持 HTTP 代理；带密码的节点请使用 SOCKS5）。保存后即时生效。"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="proxy-form" loading={busy}>
            {editing ? '保存修改' : '添加节点'}
          </Button>
        </>
      }
    >
      <form id="proxy-form" onSubmit={submit} noValidate className="space-y-4">
        <div>
          <Label htmlFor="proxy-label" required>
            名称
          </Label>
          <Input
            id="proxy-label"
            value={label}
            invalid={Boolean(labelError)}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="例如：HK-01"
            autoFocus
            disabled={busy}
          />
          <FieldError>{labelError}</FieldError>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_150px]">
          <div>
            <Label htmlFor="proxy-host" required>
              主机
            </Label>
            <Input
              id="proxy-host"
              value={host}
              invalid={Boolean(hostError)}
              onChange={(event) => setHost(event.target.value)}
              placeholder="127.0.0.1 或域名"
              className="mono"
              disabled={busy}
            />
            <FieldError>{hostError}</FieldError>
          </div>
          <div>
            <Label htmlFor="proxy-port" required>
              端口
            </Label>
            <Input
              id="proxy-port"
              inputMode="numeric"
              value={port}
              invalid={Boolean(portError)}
              onChange={(event) => setPort(event.target.value.replace(/[^\d]/g, ''))}
              placeholder="1080"
              disabled={busy}
            />
            <FieldError>{portError}</FieldError>
          </div>
        </div>

        <div>
          <Label htmlFor="proxy-type">类型</Label>
          <Select
            id="proxy-type"
            value={type}
            onChange={(event) => setType(event.target.value)}
            disabled={busy}
          >
            <option value="socks5">SOCKS5</option>
            <option value="socks4">SOCKS4</option>
          </Select>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="proxy-username" hint="可选">
              用户名
            </Label>
            <Input
              id="proxy-username"
              autoComplete="off"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              disabled={busy}
            />
          </div>
          <div>
            <Label htmlFor="proxy-password" hint="可选">
              密码
            </Label>
            <Input
              id="proxy-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={editing ? '留空则保持不变' : ''}
              disabled={busy}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="proxy-weight" required>
              分流权重
            </Label>
            <Input
              id="proxy-weight"
              inputMode="numeric"
              value={weight}
              invalid={Boolean(weightError)}
              onChange={(event) => setWeight(event.target.value.replace(/[^\d]/g, ''))}
              disabled={busy}
            />
            <FieldError>{weightError}</FieldError>
            <p className="mt-1.5 text-[11px] text-faint">1–100，越大分到的流量越多。</p>
          </div>
          <div>
            <Label htmlFor="proxy-priority" required>
              优先级
            </Label>
            <Input
              id="proxy-priority"
              inputMode="numeric"
              value={priority}
              invalid={Boolean(priorityError)}
              onChange={(event) => setPriority(event.target.value.replace(/[^\d]/g, ''))}
              disabled={busy}
            />
            <FieldError>{priorityError}</FieldError>
            <p className="mt-1.5 text-[11px] text-faint">0–100，初始建议 100。</p>
          </div>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line px-3.5 py-3">
          <span>
            <span className="block text-[12.5px] text-fg">启用节点</span>
            <span className="mt-0.5 block text-[11.5px] text-faint">停用后不参与分流。</span>
          </span>
          <Switch checked={enabled} onCheckedChange={setEnabled} disabled={busy} label="启用节点" />
        </label>

        {serverError ? (
          <p className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[12px] leading-5 text-danger">
            {serverError}
          </p>
        ) : null}
      </form>
    </Drawer>
  );
}
