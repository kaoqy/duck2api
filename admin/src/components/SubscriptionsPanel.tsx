import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Clock,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { api, errorMessage, type ProxySubscription } from '@/lib/api';
import { formatNumber, formatRelative } from '@/lib/format';
import { useAsync } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  CopyButton,
  Drawer,
  EmptyState,
  ErrorState,
  FieldError,
  Input,
  Label,
  Skeleton,
  Switch,
} from '@/components/kit';

function intervalText(seconds: number): string {
  const sec = Math.max(0, Number(seconds) || 0);
  if (sec >= 3600 && sec % 3600 === 0) return `${sec / 3600} 小时`;
  if (sec >= 60) return `${Math.round(sec / 60)} 分钟`;
  return `${sec} 秒`;
}

function nextText(ts: number | null): string {
  if (!ts) return '—';
  const diff = ts - Date.now();
  if (diff <= 0) return '即将同步';
  const minutes = Math.ceil(diff / 60_000);
  if (minutes < 60) return `${minutes} 分钟后`;
  const hours = Math.ceil(minutes / 60);
  if (hours < 24) return `${hours} 小时后`;
  return `${Math.ceil(hours / 24)} 天后`;
}

/** 代理订阅：按 URL 和间隔自动把 SOCKS 节点同步进代理池。 */
export function SubscriptionsPanel({ onChanged }: { onChanged?: () => void }) {
  const toast = useToast();
  const subs = useAsync((signal) => api.proxySubscriptions(signal), [], { refreshMs: 30_000 });
  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<ProxySubscription | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ProxySubscription | null>(null);
  const [deleting, setDeleting] = useState(false);

  const items = useMemo(() => subs.data?.items ?? [], [subs.data]);
  const summary = useMemo(() => ({
    enabled: items.filter((item) => item.enabled).length,
    errors: items.filter((item) => item.enabled && item.last_error).length,
    nodes: items.reduce((sum, item) => sum + item.proxy_count, 0),
  }), [items]);
  const operationBusy = syncingAll || syncingId !== null || busyId !== null || deleting;
  const backgroundSyncing = items.some((item) => item.syncing);

  const applyItem = (item: ProxySubscription, count?: number) => {
    // Mutation responses contain the subscription record but may omit list-only metadata.
    subs.setData((prev) => prev ? {
      ...prev,
      items: prev.items.map((existing) => existing.id === item.id ? {
        ...existing,
        ...item,
        proxy_count: count ?? item.proxy_count ?? existing.proxy_count,
        syncing: item.syncing ?? false,
      } : existing),
    } : prev);
  };

  const refreshAll = () => {
    subs.reload();
    onChanged?.();
  };

  const syncOne = async (sub: ProxySubscription) => {
    if (operationBusy || sub.syncing) return;
    setSyncingId(sub.id);
    try {
      const res = await api.syncProxySubscription(sub.id);
      if (res.ok) {
        toast.success('同步完成', `${sub.name} · 导入 ${formatNumber(res.count ?? 0)} 个节点`);
      } else {
        toast.error('同步失败', res.error ?? sub.name);
      }
      applyItem(res.item, res.ok ? res.count ?? res.item.last_count : undefined);
      onChanged?.();
    } catch (err) {
      toast.error('同步失败', errorMessage(err));
    } finally {
      setSyncingId(null);
    }
  };

  const syncAll = async () => {
    if (operationBusy || backgroundSyncing || items.length === 0) return;
    setSyncingAll(true);
    try {
      const res = await api.syncAllProxySubscriptions();
      const ok = res.results.filter((item) => item.ok).length;
      toast.success('全部同步完成', `${ok} / ${res.results.length} 个订阅成功`);
      subs.setData({ items: res.items });
      onChanged?.();
    } catch (err) {
      toast.error('同步失败', errorMessage(err));
    } finally {
      setSyncingAll(false);
    }
  };

  const toggle = async (sub: ProxySubscription, enabled: boolean) => {
    if (operationBusy || sub.syncing) return;
    setBusyId(sub.id);
    try {
      const res = await api.updateProxySubscription(sub.id, { enabled });
      applyItem(res.item, enabled && !res.item.last_error ? res.item.last_count : undefined);
      toast.success(enabled ? '订阅已启用' : '订阅已暂停', sub.name);
      onChanged?.();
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
      await api.deleteProxySubscription(pendingDelete.id);
      toast.success('订阅已删除', pendingDelete.name);
      setPendingDelete(null);
      subs.setData((prev) => prev ? { ...prev, items: prev.items.filter((item) => item.id !== pendingDelete.id) } : prev);
      onChanged?.();
    } catch (err) {
      toast.error('删除失败', errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <Card className="mb-4 flex flex-col gap-4 p-5 xl:flex-row xl:items-center xl:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-[14px] font-semibold text-fg">自动同步订阅</h2>
            {subs.data ? <Badge tone="green">{summary.enabled} 个启用</Badge> : null}
            {summary.errors > 0 ? <Badge tone="red">{summary.errors} 个异常</Badge> : null}
            {subs.data ? <span className="text-[11.5px] text-faint">已导入 {formatNumber(summary.nodes)} 个节点</span> : null}
          </div>
          <p className="mt-2 max-w-3xl text-[12px] leading-5 text-muted">
            按设定间隔拉取并热更新代理池。支持 base64、明文 URI、Clash YAML 与 JSON；非 SOCKS 协议自动跳过。
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" loading={subs.refreshing} onClick={subs.reload} icon={<RefreshCw className="h-3.5 w-3.5" />}>刷新状态</Button>
          {items.length > 0 ? (
            <Button
              size="sm"
              variant="secondary"
              loading={syncingAll}
              disabled={operationBusy || backgroundSyncing}
              onClick={() => void syncAll()}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              全部同步
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="primary"
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={() => {
              setEditing(null);
              setDrawerOpen(true);
            }}
          >
            新增订阅
          </Button>
        </div>
      </Card>

      {subs.status === 'error' && subs.data ? (
        <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warn/20 bg-warn-soft px-4 py-3 text-[12px] text-warn">
          <span>订阅状态刷新失败，当前保留上次成功加载的数据。</span>
          <Button size="sm" variant="ghost" onClick={subs.reload}>重试</Button>
        </div>
      ) : null}

      {subs.status === 'error' && !subs.data ? (
        <Card>
          <ErrorState title="订阅列表加载失败" error={subs.error} onRetry={subs.reload} />
        </Card>
      ) : subs.status === 'loading' && !subs.data ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {Array.from({ length: 2 }).map((_, index) => (
            <Card key={index} className="p-4">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="mt-3 h-3 w-3/4" />
              <Skeleton className="mt-4 h-8 w-full" />
            </Card>
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Link2}
            title="还没有代理订阅"
            description="添加订阅 URL 后，按设定的间隔把订阅里的 SOCKS 节点写入代理池。"
            action={
              <Button
                size="sm"
                variant="primary"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => {
                  setEditing(null);
                  setDrawerOpen(true);
                }}
              >
                新增订阅
              </Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          {items.map((sub) => (
            <Card key={sub.id} className="flex h-full flex-col overflow-hidden">
              <div className="flex items-start justify-between gap-3 p-5 pb-0">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-50 text-accent"><Link2 className="h-4 w-4" aria-hidden /></span>
                    <p className="break-words text-[14px] font-semibold text-fg">{sub.name}</p>
                    {sub.syncing || syncingAll || syncingId === sub.id ? <Badge tone="blue">同步中</Badge> : !sub.enabled ? <Badge>已暂停</Badge> : sub.last_error ? <Badge tone="red">同步异常</Badge> : <Badge tone="green">自动同步</Badge>}
                  </div>
                </div>
                <Switch
                  checked={sub.enabled}
                  disabled={operationBusy || sub.syncing}
                  onCheckedChange={(value) => void toggle(sub, value)}
                  label={`${sub.enabled ? '暂停' : '启用'}订阅 ${sub.name}`}
                />
              </div>

              <div className="mx-5 mt-4 flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-1.5">
                <p className="mono min-w-0 flex-1 truncate text-[11.5px] text-muted" title={sub.url}>{sub.url}</p>
                <CopyButton text={sub.url} iconOnly onCopied={() => toast.success('订阅地址已复制')} />
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-4 p-5 text-[11.5px] sm:grid-cols-3">
                <div><p className="text-faint">导入节点</p><p className="nums mt-1 text-[16px] font-semibold text-fg">{formatNumber(sub.proxy_count)} <span className="text-[11px] font-normal text-muted">个</span></p></div>
                <div><p className="flex items-center gap-1.5 text-faint"><Clock className="h-3 w-3" aria-hidden />更新间隔</p><p className="mt-1 text-fg">每 {intervalText(sub.interval_sec)}</p></div>
                <div className="col-span-2 sm:col-span-1"><p className="text-faint">最近同步</p><p className="mt-1 text-fg">{sub.last_fetch_at ? formatRelative(sub.last_fetch_at) : '尚未同步'}</p><p className="mt-1 text-[11px] text-faint">{sub.enabled && sub.next_fetch_at ? `下次 ${nextText(sub.next_fetch_at)}` : sub.enabled ? '等待同步计划' : '自动更新已暂停'}</p></div>
              </div>

              {sub.last_error ? (
                <p className="mx-5 mb-5 flex items-start gap-1.5 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[11.5px] leading-5 text-danger">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{sub.last_error}</span>
                </p>
              ) : null}

              <div className="mt-auto flex flex-wrap items-center justify-end gap-1 border-t border-line bg-surface-2/40 px-4 py-3">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={sub.syncing || syncingAll || syncingId === sub.id}
                  disabled={operationBusy || sub.syncing}
                  onClick={() => void syncOne(sub)}
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  立即同步
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={operationBusy || sub.syncing}
                  onClick={() => {
                    setEditing(sub);
                    setDrawerOpen(true);
                  }}
                  icon={<Pencil className="h-3.5 w-3.5" />}
                >
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="danger-ghost"
                  disabled={operationBusy || sub.syncing}
                  onClick={() => setPendingDelete(sub)}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                >
                  删除
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <SubscriptionDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        editing={editing}
        onSaved={refreshAll}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title="删除代理订阅？"
        description={
          <>
            订阅 <span className="mono text-fg">{pendingDelete?.name}</span> 及它导入的{' '}
            {formatNumber(pendingDelete?.proxy_count ?? 0)} 个节点都会被移除。
          </>
        }
        confirmLabel="删除订阅"
        loading={deleting}
        onConfirm={() => void remove()}
      />
    </div>
  );
}

function SubscriptionDrawer({
  open,
  onOpenChange,
  editing,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: ProxySubscription | null;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [minutes, setMinutes] = useState('30');
  const [userAgent, setUserAgent] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setUrl(editing.url);
      setMinutes(String(Math.max(1, Math.round(editing.interval_sec / 60))));
      setUserAgent(editing.user_agent ?? '');
      setEnabled(editing.enabled);
    } else {
      setName('');
      setUrl('');
      setMinutes('30');
      setUserAgent('');
      setEnabled(true);
    }
    setSubmitted(false);
    setServerError(null);
  }, [open, editing]);

  const nameIssue = !name.trim() ? '请输入订阅名称' : null;
  let urlIssue: string | null = null;
  try {
    const parsed = new URL(url.trim());
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) urlIssue = '请输入有效的 http(s) 订阅 URL';
  } catch {
    urlIssue = '请输入有效的 http(s) 订阅 URL';
  }
  const minutesNumber = Number(minutes);
  const intervalIssue =
    !Number.isInteger(minutesNumber) || minutesNumber < 1 || minutesNumber > 10080
      ? '自动更新间隔需在 1–10080 分钟之间'
      : null;
  const nameError = submitted ? nameIssue : null;
  const urlError = submitted ? urlIssue : null;
  const intervalError = submitted ? intervalIssue : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setSubmitted(true);
    setServerError(null);
    if (nameIssue || urlIssue || intervalIssue) return;
    setBusy(true);
    try {
      const payload = {
        name: name.trim(),
        url: url.trim(),
        interval_sec: Math.round(minutesNumber * 60),
        user_agent: userAgent.trim(),
        enabled,
      };
      if (editing) {
        await api.updateProxySubscription(editing.id, payload);
        toast.success('订阅已更新', name.trim());
      } else {
        await api.createProxySubscription(payload);
        toast.success('订阅已添加', enabled ? '正在后台同步节点' : '启用后会开始同步');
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
      title={editing ? '编辑代理订阅' : '新增代理订阅'}
      description="保存后若已启用会立即同步一次；也可以稍后在列表里手动同步。"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" type="submit" form="subscription-form" loading={busy}>
            {editing ? '保存修改' : '添加订阅'}
          </Button>
        </>
      }
    >
      <form id="subscription-form" onSubmit={submit} noValidate className="space-y-4">
        <div>
          <Label htmlFor="sub-name" required>
            名称
          </Label>
          <Input
            id="sub-name"
            value={name}
            invalid={Boolean(nameError)}
            onChange={(event) => setName(event.target.value)}
            placeholder="例如：主机场订阅"
            autoFocus
            disabled={busy}
          />
          <FieldError>{nameError}</FieldError>
        </div>

        <div>
          <Label htmlFor="sub-url" required>
            订阅 URL
          </Label>
          <Input
            id="sub-url"
            value={url}
            invalid={Boolean(urlError)}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.com/subscription"
            className="mono text-[12px]"
            disabled={busy}
          />
          <FieldError>{urlError}</FieldError>
          <p className="mt-1.5 text-[11.5px] leading-4 text-faint">
            仅支持 http/https；解析 base64、明文 URI、Clash YAML、JSON，非 SOCKS 节点会被跳过。
          </p>
        </div>

        <div>
          <Label htmlFor="sub-interval" required hint="最短 1 分钟">
            自动更新间隔（分钟）
          </Label>
          <Input
            id="sub-interval"
            inputMode="numeric"
            value={minutes}
            invalid={Boolean(intervalError)}
            onChange={(event) => setMinutes(event.target.value.replace(/[^\d]/g, ''))}
            placeholder="30"
            disabled={busy}
          />
          <FieldError>{intervalError}</FieldError>
          <p className="mt-1.5 text-[11.5px] leading-4 text-faint">
            按此间隔在后台拉取订阅并更新节点；最长 7 天。
          </p>
        </div>

        <div>
          <Label htmlFor="sub-ua" hint="可选">
            User-Agent
          </Label>
          <Input
            id="sub-ua"
            value={userAgent}
            onChange={(event) => setUserAgent(event.target.value)}
            placeholder="部分订阅源按 UA 返回不同格式"
            disabled={busy}
          />
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line px-3.5 py-3">
          <span>
            <span className="block text-[12.5px] text-fg">启用自动同步</span>
            <span className="mt-0.5 block text-[11.5px] text-faint">
              关闭后保留现有节点，但不再更新。
            </span>
          </span>
          <Switch checked={enabled} onCheckedChange={setEnabled} disabled={busy} label="启用自动同步" />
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
