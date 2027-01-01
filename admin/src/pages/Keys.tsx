import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, errorMessage, type AdminKey } from '@/lib/api';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format';
import { useAsync, useDebouncedValue } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import { LegacyKeyCard } from '@/components/LegacyKeyCard';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  ErrorState,
  FieldError,
  Input,
  Label,
  Modal,
  PageHeader,
  SearchInput,
  Section,
  Skeleton,
  Switch,
  TableWrap,
  Td,
  Th,
  Tabs,
} from '@/components/kit';

type KeyState = 'active' | 'disabled' | 'expired';

function stateOf(key: AdminKey): KeyState {
  if (key.disabled) return 'disabled';
  if (key.expires_at && key.expires_at < Date.now()) return 'expired';
  return 'active';
}

const STATE_BADGE: Record<KeyState, { label: string; tone: 'green' | 'gray' | 'amber' }> = {
  active: { label: '启用', tone: 'green' },
  disabled: { label: '已停用', tone: 'gray' },
  expired: { label: '已过期', tone: 'amber' },
};

function quotaText(key: AdminKey): string {
  const used = formatNumber(key.quota_used_today ?? 0);
  if (!key.quota_daily) return `今日 ${used} / 不限`;
  return `今日 ${used} / ${formatNumber(key.quota_daily)}`;
}

function KeyCard({
  item,
  busy,
  onToggle,
  onResetQuota,
  onDelete,
}: {
  item: AdminKey;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onResetQuota: () => void;
  onDelete: () => void;
}) {
  const state = stateOf(item);
  const badge = STATE_BADGE[state];
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-[13.5px] font-medium text-fg">{item.name}</p>
            <Badge tone={badge.tone}>{badge.label}</Badge>
          </div>
          <p className="mt-0.5 text-[11px] text-faint">创建于 {formatDateTime(item.created_at)}</p>
        </div>
        <Switch
          checked={!item.disabled}
          disabled={busy}
          onCheckedChange={onToggle}
          label={`${item.disabled ? '启用' : '停用'}密钥 ${item.name}`}
        />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-[11.5px]">
        <div>
          <p className="text-faint">密钥前缀</p>
          <p className="mono mt-0.5 truncate text-fg">{item.prefix}…</p>
        </div>
        <div>
          <p className="text-faint">今日用量</p>
          <p className="mt-0.5 text-fg">{quotaText(item)}</p>
        </div>
        <div className="col-span-2">
          <p className="text-faint">最近使用</p>
          <p className="mt-0.5 text-fg">
            {item.last_used_at ? formatRelative(item.last_used_at) : '从未使用'}
          </p>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-end gap-1 border-t border-line pt-2">
        {item.quota_daily ? (
          <Button
            size="sm"
            variant="ghost"
            loading={busy}
            onClick={onResetQuota}
            icon={<RotateCcw className="h-3.5 w-3.5" />}
          >
            重置配额
          </Button>
        ) : null}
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

type Filter = 'all' | 'active' | 'disabled';

export default function KeysPage() {
  const toast = useToast();
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 250);
  const [filter, setFilter] = useState<Filter>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [createdKey, setCreatedKey] = useState<{ name: string; plaintext: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AdminKey | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const keys = useAsync(
    (signal) => api.keys(debounced.trim() || undefined, signal),
    [debounced],
  );

  const items = keys.data?.items ?? [];
  const counts = {
    all: items.length,
    active: items.filter((item) => stateOf(item) === 'active').length,
    disabled: items.filter((item) => stateOf(item) !== 'active').length,
  };
  const visible = items.filter((item) => {
    if (filter === 'active') return stateOf(item) === 'active';
    if (filter === 'disabled') return stateOf(item) !== 'active';
    return true;
  });

  const applyKey = (item: AdminKey) => {
    keys.setData((prev) =>
      prev ? { ...prev, items: prev.items.map((existing) => (existing.id === item.id ? item : existing)) } : prev,
    );
  };

  const toggle = async (item: AdminKey, enabled: boolean) => {
    setBusyId(item.id);
    try {
      const res = await api.updateKey(item.id, { disabled: !enabled });
      applyKey(res.item);
      toast.success(enabled ? '密钥已启用' : '密钥已停用', item.name);
    } catch (err) {
      toast.error('操作失败', errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const resetQuota = async (item: AdminKey) => {
    setBusyId(item.id);
    try {
      const res = await api.resetQuota(item.id);
      applyKey(res.item);
      toast.success('今日配额已重置', item.name);
    } catch (err) {
      toast.error('重置失败', errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteKey(pendingDelete.id);
      toast.success('密钥已删除', pendingDelete.name);
      setPendingDelete(null);
      keys.reload();
    } catch (err) {
      toast.error('删除失败', errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="API 密钥"
        description="为不同调用方签发独立密钥，可设置每日配额与过期时间。"
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              loading={keys.refreshing}
              onClick={keys.reload}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              刷新
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => setCreateOpen(true)}
              icon={<Plus className="h-3.5 w-3.5" />}
            >
              创建密钥
            </Button>
          </>
        }
      />

      <LegacyKeyCard />

      <Section bodyClassName="p-0">
        <div className="flex flex-col gap-3 border-b border-line p-4 sm:flex-row sm:items-center sm:justify-between">
          <Tabs
            items={[
              { id: 'all', label: '全部', count: counts.all },
              { id: 'active', label: '启用中', count: counts.active },
              { id: 'disabled', label: '停用/过期', count: counts.disabled },
            ]}
            value={filter}
            onChange={(value) => setFilter(value as Filter)}
          />
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="搜索密钥名称"
            className="sm:w-64"
          />
        </div>

        {keys.status === 'error' && !keys.data ? (
          <ErrorState title="密钥列表加载失败" error={keys.error} onRetry={keys.reload} />
        ) : keys.status === 'loading' && !keys.data ? (
          <div className="space-y-3 p-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title={query || filter !== 'all' ? '没有匹配的密钥' : '还没有 API 密钥'}
            description={
              query || filter !== 'all'
                ? '换个关键词或筛选条件试试。'
                : '创建第一个密钥后，就可以用它调用 /v1 接口。密钥明文只显示一次。'
            }
            action={
              query || filter !== 'all' ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setQuery('');
                    setFilter('all');
                  }}
                >
                  清除筛选
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => setCreateOpen(true)}
                  icon={<Plus className="h-3.5 w-3.5" />}
                >
                  创建密钥
                </Button>
              )
            }
          />
        ) : (
          <>
            <div className="space-y-3 p-4 md:hidden">
              {visible.map((item) => (
                <KeyCard
                  key={item.id}
                  item={item}
                  busy={busyId === item.id}
                  onToggle={(enabled) => void toggle(item, enabled)}
                  onResetQuota={() => void resetQuota(item)}
                  onDelete={() => setPendingDelete(item)}
                />
              ))}
            </div>
            <div className="hidden md:block">
              <TableWrap>
                <thead>
                  <tr>
                    <Th>名称</Th>
                    <Th>密钥前缀</Th>
                    <Th>今日用量</Th>
                    <Th className="hidden md:table-cell">最近使用</Th>
                    <Th>状态</Th>
                    <Th className="text-right">操作</Th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((item) => {
                    const state = stateOf(item);
                    const badge = STATE_BADGE[state];
                    const busy = busyId === item.id;
                    return (
                      <tr key={item.id} className="border-b border-line/70 last:border-b-0">
                        <Td>
                          <p className="font-medium text-fg">{item.name}</p>
                          <p className="mt-0.5 text-[11px] text-faint">
                            创建于 {formatDateTime(item.created_at)}
                          </p>
                        </Td>
                        <Td>
                          <span className="mono text-[12px] text-muted">{item.prefix}…</span>
                        </Td>
                        <Td className="nums whitespace-nowrap text-muted">{quotaText(item)}</Td>
                        <Td className="hidden whitespace-nowrap text-muted md:table-cell">
                          {item.last_used_at ? formatRelative(item.last_used_at) : '从未使用'}
                        </Td>
                        <Td>
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={!item.disabled}
                              disabled={busy}
                              onCheckedChange={(next) => void toggle(item, next)}
                              label={`${item.disabled ? '启用' : '停用'}密钥 ${item.name}`}
                            />
                            <Badge tone={badge.tone}>{badge.label}</Badge>
                          </div>
                        </Td>
                        <Td>
                          <div className="flex items-center justify-end gap-1">
                            {item.quota_daily ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                loading={busy}
                                onClick={() => void resetQuota(item)}
                                icon={<RotateCcw className="h-3.5 w-3.5" />}
                              >
                                重置配额
                              </Button>
                            ) : null}
                            <Button
                              size="sm"
                              variant="danger-ghost"
                              disabled={busy}
                              onClick={() => setPendingDelete(item)}
                              icon={<Trash2 className="h-3.5 w-3.5" />}
                              aria-label={`删除密钥 ${item.name}`}
                            >
                              删除
                            </Button>
                          </div>
                        </Td>
                      </tr>
                    );
                  })}
                </tbody>
              </TableWrap>
            </div>
          </>
        )}
      </Section>

      <Section
        className="mt-4"
        title="调用接口"
        description="使用密钥调用以下 OpenAI 兼容接口，将 sk- 开头的密钥放在 Authorization: Bearer 头中。"
      >
        <div className="space-y-2 text-[12.5px]">
          {[
            ['GET', '/v1/models', '查询可用模型'],
            ['POST', '/v1/chat/completions', '对话（支持流式）'],
            ['POST', '/v1/images/generations', '图片生成'],
            ['POST', '/v1/images/edits', '图片编辑'],
          ].map(([method, path, desc]) => (
            <div key={path} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2">
              <Badge tone={method === 'GET' ? 'blue' : 'gray'}>{method}</Badge>
              <span className="mono text-[12px] text-fg">{path}</span>
              <span className="text-muted">{desc}</span>
            </div>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <p className="text-[11.5px] text-faint">
            例：<span className="mono">curl -H &quot;Authorization: Bearer sk-...&quot; /v1/models</span>
          </p>
          <Link to="/admin/onboarding" className="text-[12px] text-muted hover:text-fg">
            查看完整调用示例
          </Link>
        </div>
      </Section>

      <CreateKeyModal
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(payload) => {
          setCreatedKey(payload);
          keys.reload();
        }}
      />

      <OneTimeKeyModal createdKey={createdKey} onClose={() => setCreatedKey(null)} />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title="删除 API 密钥？"
        description={
          <>
            删除后使用 <span className="mono text-fg">{pendingDelete?.name}</span>{' '}
            的调用方会立即返回 401。如需临时停用可关闭开关。
          </>
        }
        confirmLabel="删除密钥"
        loading={deleting}
        onConfirm={() => void remove()}
      />
    </div>
  );
}

function CreateKeyModal({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (payload: { name: string; plaintext: string }) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [quota, setQuota] = useState('');
  const [expires, setExpires] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const reset = () => {
    setName('');
    setQuota('');
    setExpires('');
    setSubmitted(false);
    setServerError(null);
  };

  const nameError = submitted && !name.trim() ? '请输入密钥名称' : null;
  const quotaError =
    submitted && quota.trim() !== '' && (!/^\d+$/.test(quota.trim()) || Number(quota) <= 0)
      ? '配额需为正整数'
      : null;
  const expiresError =
    submitted && expires.trim() !== '' && Number.isNaN(new Date(expires).getTime())
      ? '过期时间格式不正确'
      : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    setServerError(null);
    if (nameError || quotaError || expiresError || !name.trim()) return;
    setBusy(true);
    try {
      const res = await api.createKey({
        name: name.trim(),
        quota_daily: quota.trim() === '' ? null : Number(quota),
        expires_at: expires.trim() === '' ? null : new Date(expires).getTime(),
      });
      toast.success('密钥已创建', name.trim());
      onOpenChange(false);
      onCreated({ name: res.item.name, plaintext: res.key });
      reset();
    } catch (err) {
      setServerError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
      title="创建 API 密钥"
      description="密钥明文只在创建后展示一次，请立刻保存。"
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => {
              reset();
              onOpenChange(false);
            }}
            disabled={busy}
          >
            取消
          </Button>
          <Button variant="primary" type="submit" form="create-key-form" loading={busy}>
            创建密钥
          </Button>
        </>
      }
    >
      <form id="create-key-form" onSubmit={submit} noValidate className="space-y-4">
        <div>
          <Label htmlFor="key-name" required>
            名称
          </Label>
          <Input
            id="key-name"
            value={name}
            invalid={Boolean(nameError)}
            onChange={(event) => setName(event.target.value)}
            placeholder="例如：生产环境 / 客户端 A"
            autoFocus
            maxLength={64}
            disabled={busy}
          />
          <FieldError>{nameError}</FieldError>
        </div>

        <div>
          <Label htmlFor="key-quota" hint="留空表示不限制">
            每日配额
          </Label>
          <Input
            id="key-quota"
            inputMode="numeric"
            value={quota}
            invalid={Boolean(quotaError)}
            onChange={(event) => setQuota(event.target.value.replace(/[^\d]/g, ''))}
            placeholder="1000"
            disabled={busy}
          />
          <FieldError>{quotaError}</FieldError>
          <p className="mt-1.5 text-[11.5px] text-faint">
            按自然日统计，超出后返回 429 ERR_QUOTA_EXCEEDED。
          </p>
        </div>

        <div>
          <Label htmlFor="key-expires" hint="留空表示永久">
            过期时间
          </Label>
          <Input
            id="key-expires"
            type="datetime-local"
            value={expires}
            invalid={Boolean(expiresError)}
            onChange={(event) => setExpires(event.target.value)}
            disabled={busy}
          />
          <FieldError>{expiresError}</FieldError>
        </div>

        {serverError ? (
          <p className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[12px] leading-5 text-danger">
            {serverError}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

function OneTimeKeyModal({
  createdKey,
  onClose,
}: {
  createdKey: { name: string; plaintext: string } | null;
  onClose: () => void;
}) {
  const toast = useToast();
  const [saved, setSaved] = useState(false);

  return (
    <Modal
      open={Boolean(createdKey)}
      onOpenChange={(open) => {
        if (!open) {
          setSaved(false);
          onClose();
        }
      }}
      title="密钥已创建"
      description={createdKey ? `「${createdKey.name}」的明文密钥` : undefined}
      dismissible={false}
      footer={
        <Button
          variant="primary"
          disabled={!saved}
          onClick={() => {
            setSaved(false);
            onClose();
          }}
        >
          我已保存，关闭
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="flex items-start gap-2.5 rounded-lg border border-warn/20 bg-warn-soft px-3 py-2.5 text-[12px] leading-5 text-warn">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>明文只显示这一次，关闭后无法再次查看；如需轮换，请创建新密钥并停用旧密钥。</span>
        </div>

        <div className="flex items-start gap-2 rounded-lg border border-line bg-surface-2 p-3">
          <code className="mono min-w-0 flex-1 break-all text-[12px] leading-5 text-fg">
            {createdKey?.plaintext}
          </code>
          <CopyButton
            text={createdKey?.plaintext ?? ''}
            iconOnly
            onCopied={() => toast.success('已复制到剪贴板')}
          />
        </div>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-line px-3 py-2.5 text-[12.5px] leading-5 text-muted">
          <input
            type="checkbox"
            checked={saved}
            onChange={(event) => setSaved(event.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-line accent-accent"
          />
          <span>我已知晓：关闭后无法再次查看该密钥，只能重新创建。</span>
        </label>
      </div>
    </Modal>
  );
}
