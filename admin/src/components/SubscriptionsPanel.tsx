import { useEffect, useState, type FormEvent } from 'react';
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
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<ProxySubscription | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ProxySubscription | null>(null);
  const [deleting, setDeleting] = useState(false);

  const items = subs.data?.items ?? [];

  const refreshAll = () => {
    subs.reload();
    onChanged?.();
  };

  const syncOne = async (sub: ProxySubscription) => {
    setSyncingId(sub.id);
    try {
      const res = await api.syncProxySubscription(sub.id);
      if (res.ok) {
        toast.success('同步完成', `${sub.name} · 导入 ${formatNumber(res.count ?? 0)} 个节点`);
      } else {
        toast.error('同步失败', res.error ?? sub.name);
      }
      refreshAll();
    } catch (err) {
      toast.error('同步失败', errorMessage(err));
    } finally {
      setSyncingId(null);
    }
  };

  const syncAll = async () => {
    setSyncingAll(true);
    try {
      const res = await api.syncAllProxySubscriptions();
      const ok = res.results.filter((item) => item.ok).length;
      toast.success('全部同步完成', `${ok} / ${res.results.length} 个订阅成功`);
      refreshAll();
    } catch (err) {
      toast.error('同步失败', errorMessage(err));
    } finally {
      setSyncingAll(false);
    }
  };

  const toggle = async (sub: ProxySubscription, enabled: boolean) => {
    try {
      await api.updateProxySubscription(sub.id, { enabled });
      toast.success(enabled ? '订阅已启用' : '订阅已暂停', sub.name);
      refreshAll();
    } catch (err) {
      toast.error('操作失败', errorMessage(err));
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteProxySubscription(pendingDelete.id);
      toast.success('订阅已删除', pendingDelete.name);
      setPendingDelete(null);
      refreshAll();
    } catch (err) {
      toast.error('删除失败', errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-3xl text-[12.5px] leading-5 text-muted">
          填订阅 URL 与自动更新间隔，服务会按间隔拉取并热更新代理池。支持 base64、明文 URI、Clash YAML 与 JSON，
          非 SOCKS 协议会自动跳过。
        </p>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {items.length > 0 ? (
            <Button
              size="sm"
              variant="secondary"
              loading={syncingAll}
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
      </div>

      {subs.status === 'error' && !subs.data ? (
        <Card>
          <ErrorState title="订阅列表加载失败" error={subs.error} onRetry={subs.reload} />
        </Card>
      ) : subs.status === 'loading' && !subs.data ? (
        <div className="space-y-3">
          {Array.from({ length: 2 }).map((_, index) => (
            <Card key={index} className="p-4">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="mt-3 h-3 w-64" />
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
        <div className="space-y-3">
          {items.map((sub) => (
            <Card key={sub.id} className="p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link2 className="h-4 w-4 shrink-0 text-faint" aria-hidden />
                    <p className="truncate text-[13.5px] font-medium text-fg">{sub.name}</p>
                    {!sub.enabled ? <Badge>已暂停</Badge> : null}
                    {sub.enabled && sub.last_error ? <Badge tone="red">同步异常</Badge> : null}
                    <Badge tone="gray">{formatNumber(sub.proxy_count)} 个节点</Badge>
                  </div>
                  <p className="mono mt-1 truncate text-[11.5px] text-faint" title={sub.url}>
                    {sub.url}
                  </p>
                </div>
                <Switch
                  checked={sub.enabled}
                  onCheckedChange={(value) => void toggle(sub, value)}
                  label={`${sub.enabled ? '暂停' : '启用'}订阅 ${sub.name}`}
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11.5px] text-muted">
                <span className="flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-faint" aria-hidden />
                  每 {intervalText(sub.interval_sec)}更新
                </span>
                <span>
                  最近同步：{sub.last_fetch_at ? formatRelative(sub.last_fetch_at) : '尚未同步'}
                  {sub.enabled && sub.next_fetch_at ? ` · 下次 ${nextText(sub.next_fetch_at)}` : ''}
                </span>
              </div>

              {sub.last_error ? (
                <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[11.5px] leading-4 text-danger">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                  <span className="break-words">{sub.last_error}</span>
                </p>
              ) : null}

              <div className="mt-3 flex flex-wrap items-center justify-end gap-1 border-t border-line pt-3">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={syncingId === sub.id}
                  onClick={() => void syncOne(sub)}
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                >
                  立即同步
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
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
        onSaved={() => {
          subs.reload();
          onChanged?.();
        }}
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

  const nameError = submitted && !name.trim() ? '请输入订阅名称' : null;
  const urlError =
    submitted && !/^https?:\/\//i.test(url.trim()) ? '请输入 http(s) 订阅 URL' : null;
  const minutesNumber = Number(minutes);
  const intervalError =
    submitted &&
    (!Number.isFinite(minutesNumber) || minutesNumber < 1 || minutesNumber > 10080)
      ? '自动更新间隔需在 1–10080 分钟之间'
      : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    setServerError(null);
    if (nameError || urlError || intervalError) return;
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
      onOpenChange={onOpenChange}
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
          <Switch checked={enabled} onCheckedChange={setEnabled} label="启用自动同步" />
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
