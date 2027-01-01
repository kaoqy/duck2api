import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Clock,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Waypoints,
} from 'lucide-react';
import { api, errorMessage, type ProxySubscription } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatNumber, formatRelative } from '@/lib/format';
import { useAsync } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import { Button } from '@/components/ui/Button';
import { FieldError, Input, Label, Switch } from '@/components/ui/Field';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/Feedback';
import { ConfirmDialog, Drawer } from '@/components/ui/Overlay';
import { Badge, Card } from '@/components/ui/Surface';

function formatInterval(seconds: number): string {
  const sec = Math.max(0, Number(seconds) || 0);
  if (sec >= 3600 && sec % 3600 === 0) return `${sec / 3600} 小时`;
  if (sec >= 60) return `${Math.round(sec / 60)} 分钟`;
  return `${sec} 秒`;
}

/** 代理订阅：从 URL 自动拉取 SOCKS 节点，按间隔更新并写进代理池。 */
export function SubscriptionsPanel({ onSynced }: { onSynced?: () => void }) {
  const toast = useToast();
  const subs = useAsync((signal) => api.proxySubscriptions(signal), [], { refreshMs: 30_000 });
  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<ProxySubscription | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ProxySubscription | null>(null);
  const [deleting, setDeleting] = useState(false);

  const items = subs.data?.items ?? [];

  const syncOne = async (sub: ProxySubscription) => {
    setSyncingId(sub.id);
    try {
      const res = await api.syncProxySubscription(sub.id);
      if (res.ok) {
        toast.success('同步完成', `${sub.name} · 导入 ${formatNumber(res.count ?? 0)} 个节点`);
      } else {
        toast.error('同步失败', res.error ?? sub.name);
      }
      subs.reload();
      onSynced?.();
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
      const ok = res.results.filter((r) => r.ok).length;
      toast.success('全部同步完成', `${ok} / ${res.results.length} 个订阅成功`);
      subs.reload();
      onSynced?.();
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
      subs.reload();
      onSynced?.();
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
      subs.reload();
      onSynced?.();
    } catch (err) {
      toast.error('删除失败', errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="mb-6">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-[14px] font-semibold text-fg">
            <Waypoints className="h-4 w-4 text-faint" aria-hidden />
            代理订阅
          </h2>
          <p className="mt-1 text-[12px] text-muted">
            粘贴机场订阅 URL，后台按设定间隔自动拉取并热更新代理池；支持 base64、明文 URI、Clash YAML 与 JSON。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {items.length > 0 ? (
            <Button
              size="sm"
              variant="secondary"
              loading={syncingAll}
              onClick={() => void syncAll()}
              icon={<RefreshCw className={cn('h-3.5 w-3.5', syncingAll && 'animate-spin')} />}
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

      {subs.status === 'loading' && !subs.data ? (
        <Card className="p-5">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="mt-3 h-3 w-64" />
          <Skeleton className="mt-5 h-8 w-full" />
        </Card>
      ) : subs.status === 'error' && !subs.data ? (
        <Card>
          <ErrorState title="订阅列表加载失败" error={subs.error} onRetry={subs.reload} />
        </Card>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Link2}
            title="还没有代理订阅"
            description="添加订阅 URL 后，按设定的自动更新间隔把订阅里的 SOCKS 节点写入代理池。"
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
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((sub) => (
            <Card key={sub.id} className="flex flex-col p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Link2 className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden />
                    <p className="truncate text-[13px] font-semibold text-fg">{sub.name}</p>
                    {!sub.enabled ? <Badge tone="neutral">已暂停</Badge> : null}
                    {sub.enabled && sub.last_error ? <Badge tone="warn">同步异常</Badge> : null}
                  </div>
                  <p className="mono mt-1 truncate text-[11px] text-faint" title={sub.url}>
                    {sub.url}
                  </p>
                </div>
                <Switch
                  checked={sub.enabled}
                  onCheckedChange={(v) => void toggle(sub, v)}
                  label={`${sub.enabled ? '暂停' : '启用'}订阅 ${sub.name}`}
                />
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-line bg-white/[0.015] px-3 py-2 text-[11px]">
                <div>
                  <p className="text-faint">节点数</p>
                  <p className="nums mt-0.5 text-[12.5px] text-fg">{formatNumber(sub.proxy_count)}</p>
                </div>
                <div>
                  <p className="text-faint">自动更新</p>
                  <p className="mt-0.5 flex items-center gap-1 text-[12px] text-fg">
                    <Clock className="h-3 w-3 text-faint" aria-hidden />
                    每 {formatInterval(sub.interval_sec)}
                  </p>
                </div>
                <div className="col-span-2">
                  <p className="text-faint">最近同步</p>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    {sub.last_fetch_at ? formatRelative(sub.last_fetch_at) : '尚未同步'}
                    {sub.next_fetch_at && sub.enabled
                      ? ` · 下次 ${formatRelative(sub.next_fetch_at)}`
                      : ''}
                  </p>
                </div>
              </div>

              {sub.last_error ? (
                <p className="mt-2 line-clamp-2 rounded-lg border border-danger/20 bg-danger-soft px-2.5 py-1.5 text-[11px] leading-4 text-danger">
                  <AlertTriangle className="mr-1 inline h-3 w-3 align-[-2px]" aria-hidden />
                  {sub.last_error}
                </p>
              ) : null}

              <div className="mt-3 flex items-center justify-end gap-1 border-t border-line pt-3">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={syncingId === sub.id}
                  onClick={() => void syncOne(sub)}
                  icon={<RefreshCw className={cn('h-3.5 w-3.5', syncingId === sub.id && 'animate-spin')} />}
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
                  aria-label={`编辑订阅 ${sub.name}`}
                >
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-danger hover:bg-danger/10"
                  onClick={() => setPendingDelete(sub)}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  aria-label={`删除订阅 ${sub.name}`}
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
          onSynced?.();
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title="删除代理订阅？"
        description={
          <>
            订阅 <span className="mono text-fg">{pendingDelete?.name}</span> 及其导入的{' '}
            {formatNumber(pendingDelete?.proxy_count ?? 0)} 个节点都会被移除，已手动修改过的节点也会一起删除。
          </>
        }
        confirmLabel="删除"
        loading={deleting}
        onConfirm={() => void remove()}
      />
    </section>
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
  const [interval, setIntervalSec] = useState('1800');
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
      setIntervalSec(String(editing.interval_sec));
      setUserAgent(editing.user_agent ?? '');
      setEnabled(editing.enabled);
    } else {
      setName('');
      setUrl('');
      setIntervalSec('1800');
      setUserAgent('');
      setEnabled(true);
    }
    setSubmitted(false);
    setServerError(null);
  }, [open, editing]);

  const nameError = submitted && !name.trim() ? '请输入订阅名称' : null;
  const urlError = submitted && !/^https?:\/\//i.test(url.trim()) ? '请输入 http(s) 订阅 URL' : null;
  const intervalNumber = Number(interval);
  const intervalError =
    submitted && (!Number.isFinite(intervalNumber) || intervalNumber < 60 || intervalNumber > 604800)
      ? '自动更新间隔需在 60–604800 秒之间'
      : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setServerError(null);
    if (nameError || urlError || intervalError) return;
    setBusy(true);
    try {
      const payload = {
        name: name.trim(),
        url: url.trim(),
        interval_sec: Math.round(intervalNumber),
        user_agent: userAgent.trim(),
        enabled,
      };
      if (editing) {
        await api.updateProxySubscription(editing.id, payload);
        toast.success('订阅已更新', name.trim());
      } else {
        await api.createProxySubscription(payload);
        toast.success('订阅已添加', enabled ? '正在后台拉取节点' : '已保存，启用后开始同步');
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
      description="订阅内容会按自动更新间隔在后台拉取；保存后若已启用会立即同步一次。"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" loading={busy} type="submit" form="subscription-form">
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
            onChange={(e) => setName(e.target.value)}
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
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/subscription?token=..."
            className="mono text-[12px]"
            disabled={busy}
          />
          <FieldError>{urlError}</FieldError>
          <p className="mt-1.5 text-[11px] text-faint">
            仅支持 http/https；解析 base64、明文 URI、Clash YAML、JSON，非 SOCKS 节点会被跳过。
          </p>
        </div>

        <div>
          <Label htmlFor="sub-interval" required>
            自动更新间隔（秒）
          </Label>
          <Input
            id="sub-interval"
            type="text"
            inputMode="numeric"
            value={interval}
            invalid={Boolean(intervalError)}
            onChange={(e) => setIntervalSec(e.target.value.replace(/[^\d]/g, ''))}
            placeholder="1800"
            disabled={busy}
          />
          <FieldError>{intervalError}</FieldError>
          <p className="mt-1.5 text-[11px] text-faint">
            最短 60 秒，最长 7 天；当前约每 {formatInterval(Number(interval) || 0)} 更新一次。
          </p>
        </div>

        <div>
          <Label htmlFor="sub-ua">User-Agent（可选）</Label>
          <Input
            id="sub-ua"
            value={userAgent}
            onChange={(e) => setUserAgent(e.target.value)}
            placeholder="部分机场按 UA 返回不同格式"
            disabled={busy}
          />
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-white/[0.02] px-3.5 py-3">
          <span>
            <span className="block text-[12.5px] text-fg">启用自动同步</span>
            <span className="mt-0.5 block text-[11px] text-faint">
              开启后按间隔在后台同步；关闭后保留现有节点，不再更新。
            </span>
          </span>
          <Switch checked={enabled} onCheckedChange={setEnabled} label="启用自动同步" />
        </label>

        {serverError ? (
          <p className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-[12px] text-danger">
            {serverError}
          </p>
        ) : null}
      </form>
    </Drawer>
  );
}
