import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Undo2,
} from 'lucide-react';
import { api, errorMessage, type SettingItem } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { useAsync, useDebouncedValue } from '@/lib/hooks';
import { setOnboardingDismissed } from '@/lib/onboarding';
import { useToast } from '@/lib/toast';
import { StoragePanel } from '@/components/StoragePanel';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FieldError,
  Input,
  PageHeader,
  SearchInput,
  Select,
  Skeleton,
  Switch,
  Tabs,
} from '@/components/kit';

const GROUP_META: Record<string, { label: string; desc: string }> = {
  queue: { label: '队列与并发', desc: '排队上限、单 key 并发与跨 key 轮转的相关阈值。' },
  image: { label: '图片生成', desc: '图片并发、上游生图模型、留存与公开访问。' },
  timeouts: { label: '超时矩阵', desc: '连接、首字节、空闲、总时长等超时。' },
  stream: { label: '流式与背压', desc: 'SSE 心跳与慢客户端缓冲上限。' },
  upstream: { label: '上游池与熔断', desc: '网页会话池、熔断、重试与默认模型。' },
  proxy: { label: 'SOCKS 分流', desc: 'SOCKS 总开关、节点选择、并发与健康检查。' },
  croxy: { label: 'croxy 网页会话', desc: '网页会话回退通道。' },
  captcha: { label: '验证码服务', desc: '验证码求解服务地址与就绪要求。' },
  api: { label: '接口与安全', desc: 'CORS、对外地址、代理信任与后台 cookie。' },
  admin: { label: '管理员与登录', desc: '后台会话有效期与登录限流。' },
  db: { label: '数据库', desc: 'SQLite 超时与埋点批量落库参数。' },
  log: { label: '日志', desc: '日志级别、格式与慢请求阈值。' },
  shutdown: { label: '退出与关闭', desc: '优雅退出等待与摘流窗口。' },
  misc: { label: '画廊', desc: '公共画廊开放、提示词与分页。' },
  other: { label: '其它参数', desc: '未归类的运行时参数。' },
};

const GROUP_ORDER = [
  'queue',
  'image',
  'timeouts',
  'proxy',
  'upstream',
  'captcha',
  'api',
  'misc',
  'log',
  'stream',
  'croxy',
  'admin',
  'db',
  'shutdown',
];

/** 配置中心默认只展示常用项；搜索、只看已修改或打开「显示高级参数」时展示全部。 */
const COMMON_KEYS = new Set([
  'queue.maxGlobal',
  'queue.maxPerKey',
  'queue.timeoutMs',
  'chat.maxConcurrency',
  'image.maxConcurrency',
  'image.upstreamModel',
  'image.includeBase64',
  'image.publicUrls',
  'image.retentionDays',
  'image.retentionMaxFiles',
  'timeouts.totalMs',
  'timeouts.totalImageMs',
  'upstream.defaultModel',
  'proxy.strategy',
  'proxy.maxInFlight',
  'socks.enabled',
  'captcha.solverUrl',
  'api.corsOrigin',
  'api.publicBaseUrl',
  'api.adminCookieSecure',
  'gallery.public',
  'gallery.showPrompt',
  'gallery.pageSize',
  'log.level',
]);

const SOURCE_LABEL: Record<string, string> = {
  default: '默认值',
  env: '环境变量',
  db: '面板修改',
  runtime: '运行时',
};

function groupOf(item: SettingItem): string {
  if (item.group) return item.group;
  const prefix = item.key.includes('.') ? item.key.split('.')[0] : 'other';
  return prefix === 'metrics' ? 'log' : prefix;
}

function enumValuesOf(item: SettingItem): string[] {
  if (Array.isArray(item.enumValues) && item.enumValues.length > 0) return item.enumValues;
  if (Array.isArray(item.values) && item.values.length > 0) return item.values;
  return [];
}

function formatValue(item: SettingItem, value: string | number | boolean): string {
  if (item.type === 'bool') return value ? '开' : '关';
  if (value === '' || value === null || value === undefined) return '—';
  return `${value}${item.unit ? ` ${item.unit}` : ''}`;
}

type DraftValue = string | number | boolean;
type Drafts = Record<string, DraftValue>;
type Errors = Record<string, string>;
type Tab = 'runtime' | 'storage';

interface GroupView {
  id: string;
  label: string;
  desc: string;
  items: SettingItem[];
}

function SettingRow({
  item,
  value,
  dirty,
  error,
  onChange,
  onResetDefault,
}: {
  item: SettingItem;
  value: DraftValue;
  dirty: boolean;
  error?: string;
  onChange: (value: DraftValue) => void;
  onResetDefault: () => void;
}) {
  const options = enumValuesOf(item);
  const set = (next: DraftValue) => onChange(next);

  return (
    <div className="flex flex-col gap-3 border-b border-line/70 px-5 py-4 last:border-b-0 lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[13px] font-medium text-fg">{item.label}</p>
          {dirty ? <Badge tone="blue">未保存</Badge> : null}
          {item.restart ? <Badge tone="amber">需重启</Badge> : null}
          {item.danger ? <Badge tone="red">危险</Badge> : null}
          {item.source && item.source !== 'default' ? (
            <Badge tone={item.source === 'env' ? 'blue' : 'green'}>
              {SOURCE_LABEL[item.source] ?? item.source}
            </Badge>
          ) : null}
        </div>
        <p className="mono mt-1 break-all text-[11px] leading-4 text-faint">
          {item.key}
          {item.env ? ` · ${item.env}` : ''} · 默认 {formatValue(item, item.default)}
          {item.type === 'int' && (item.min !== undefined || item.max !== undefined)
            ? ` · 范围 ${item.min ?? '—'}–${item.max ?? '—'}`
            : ''}
        </p>
        {item.hint ? (
          <p className="mt-1.5 max-w-[64ch] text-[11.5px] leading-5 text-muted">{item.hint}</p>
        ) : null}
        {item.danger ? (
          <p className="mt-1 flex items-start gap-1 text-[11.5px] leading-4 text-danger">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            调整此项会立即影响在线流量，保存前会二次确认。
          </p>
        ) : null}
        <FieldError>{error}</FieldError>
      </div>

      <div className="flex w-full shrink-0 flex-wrap items-center gap-2 lg:w-auto lg:justify-end">
        {item.type === 'bool' ? (
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-muted">{value ? '开启' : '关闭'}</span>
            <Switch
              checked={Boolean(value)}
              onCheckedChange={(next) => set(next)}
              label={item.label}
            />
          </div>
        ) : item.type === 'enum' ? (
          <Select
            aria-label={item.label}
            value={String(value)}
            onChange={(event) => set(event.target.value)}
            className="h-9 w-[200px]"
          >
            {options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </Select>
        ) : item.type === 'string' ? (
          <Input
            aria-label={item.label}
            value={String(value)}
            onChange={(event) => set(event.target.value)}
            className="h-9 w-full sm:w-[260px]"
          />
        ) : (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <Input
              aria-label={`${item.label}（数值）`}
              inputMode="numeric"
              value={String(value)}
              onChange={(event) => {
                const raw = event.target.value.replace(/[^\d]/g, '');
                set(raw === '' ? '' : Number(raw));
              }}
              className="h-9 w-full text-right sm:w-[120px]"
            />
            {item.unit ? (
              <span className="w-14 shrink-0 text-[11px] text-faint">{item.unit}</span>
            ) : null}
          </div>
        )}

        {dirty ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={onResetDefault}
            title={`恢复默认值 ${formatValue(item, item.default)}`}
            icon={<Undo2 className="h-3.5 w-3.5" />}
          >
            恢复默认
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const toast = useToast();
  const settings = useAsync((signal) => api.settings(signal), []);
  const [tab, setTab] = useState<Tab>('runtime');
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query, 200);
  const [dirtyOnly, setDirtyOnly] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [confirmDanger, setConfirmDanger] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const items = useMemo(() => settings.data?.items ?? [], [settings.data]);

  const valueOf = useCallback(
    (item: SettingItem): DraftValue => (item.key in drafts ? drafts[item.key] : item.value),
    [drafts],
  );
  const isDirty = useCallback(
    (item: SettingItem) => String(valueOf(item)) !== String(item.value),
    [valueOf],
  );

  const dirtyItems = useMemo(() => items.filter(isDirty), [items, isDirty]);
  const dirtyDanger = dirtyItems.filter((item) => item.danger);

  useEffect(() => {
    setDrafts((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const item of items) {
        if (item.key in next && String(next[item.key]) === String(item.value)) {
          delete next[item.key];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [items]);

  const groups = useMemo<GroupView[]>(() => {
    const provided = settings.data?.groups ?? [];
    const ids = new Map<string, { label: string; desc: string }>();
    for (const group of provided) {
      ids.set(group.id, { label: group.label, desc: group.desc ?? '' });
    }
    for (const item of items) {
      const id = groupOf(item);
      if (!ids.has(id)) {
        const meta = GROUP_META[id] ?? GROUP_META.other;
        ids.set(id, { label: meta.label, desc: meta.desc });
      }
    }
    const order = (id: string) => {
      const index = GROUP_ORDER.indexOf(id);
      return index < 0 ? GROUP_ORDER.length : index;
    };
    return [...ids.entries()]
      .map(([id, meta]) => ({ id, ...meta }))
      .sort((a, b) => order(a.id) - order(b.id) || a.id.localeCompare(b.id))
      .map((group) => ({
        ...group,
        items: items.filter((item) => groupOf(item) === group.id),
      }));
  }, [settings.data, items]);

  const q = debouncedQuery.trim().toLowerCase();
  const showAll = showAdvanced || dirtyOnly || Boolean(q);
  const commonCount = useMemo(() => items.filter((item) => COMMON_KEYS.has(item.key)).length, [items]);
  const visibleGroups = useMemo(
    () =>
      groups
        .map((group) => ({
          ...group,
          items: group.items.filter((item) => {
            if (!showAll && !COMMON_KEYS.has(item.key)) return false;
            if (dirtyOnly && !isDirty(item)) return false;
            if (!q) return true;
            return (
              item.key.toLowerCase().includes(q) ||
              item.label.toLowerCase().includes(q) ||
              group.label.toLowerCase().includes(q)
            );
          }),
        }))
        .filter((group) => group.items.length > 0),
    [groups, dirtyOnly, isDirty, q, showAll],
  );

  const setDraft = (item: SettingItem, next: DraftValue) => {
    setDrafts((prev) => ({ ...prev, [item.key]: next }));
    setErrors((prev) => {
      if (!(item.key in prev)) return prev;
      const copy = { ...prev };
      delete copy[item.key];
      return copy;
    });
  };

  const validateOne = (item: SettingItem, value: DraftValue): string | null => {
    if (item.type === 'int') {
      const numeric = typeof value === 'number' ? value : Number(value);
      if (!Number.isFinite(numeric) || !Number.isInteger(numeric)) return '请输入整数';
      if (item.min !== undefined && numeric < item.min) return `不能小于 ${item.min}`;
      if (item.max !== undefined && numeric > item.max) return `不能大于 ${item.max}`;
    }
    if (item.type === 'string' && String(value).trim() === '') return '不能为空';
    if (item.type === 'enum' && !enumValuesOf(item).includes(String(value))) return '请选择有效取值';
    return null;
  };

  const saveAll = async () => {
    const changes: { key: string; value: string | number | boolean }[] = [];
    const clientErrors: Errors = {};
    for (const item of dirtyItems) {
      const value = valueOf(item);
      const message = validateOne(item, value);
      if (message) {
        clientErrors[item.key] = message;
        continue;
      }
      changes.push({
        key: item.key,
        value: item.type === 'int' ? Number(value) : item.type === 'bool' ? Boolean(value) : String(value),
      });
    }
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      toast.error('存在不合法取值', '请修正标红的参数后再保存');
      return;
    }
    if (changes.length === 0) return;

    setSaving(true);
    setErrors({});
    try {
      const result = await api.updateSettings(changes);
      const updatedMap = new Map(result.updated.map((item) => [item.key, item]));
      settings.setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) => updatedMap.get(item.key) ?? item),
            }
          : prev,
      );
      const errorMap: Errors = {};
      for (const failure of result.errors) errorMap[failure.key] = failure.message;
      setErrors(errorMap);
      setDrafts((prev) => {
        const next = { ...prev };
        for (const key of Object.keys(errorMap)) delete next[key];
        for (const item of result.updated) delete next[item.key];
        return next;
      });
      if (result.errors.length > 0) {
        toast.error(`${result.errors.length} 项保存失败`, '已在对应参数下方显示原因');
      } else {
        toast.success('配置已保存', `${result.updated.length} 项参数已即时生效`);
      }
    } catch (err) {
      toast.error('保存失败', errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const onSaveClick = () => {
    if (dirtyDanger.length > 0) {
      setConfirmDanger(true);
      return;
    }
    void saveAll();
  };

  const resetAll = async () => {
    setResetting(true);
    try {
      const result = await api.resetSettings();
      toast.success('已重置为默认值', result.reset?.length ? `${result.reset.length} 项参数已恢复默认` : '全部参数已恢复默认');
      setConfirmReset(false);
      setDrafts({});
      setErrors({});
      settings.reload();
    } catch (err) {
      toast.error('重置失败', errorMessage(err));
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className={dirtyItems.length > 0 && tab === 'runtime' ? 'pb-20' : undefined}>
      <PageHeader
        title="配置中心"
        description="运行时参数与对象存储配置；默认只展示常用项，打开「显示高级参数」可查看全部。保存后即生效。"
        actions={
          tab === 'runtime' ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                loading={settings.refreshing}
                onClick={settings.reload}
                icon={<RotateCcw className="h-3.5 w-3.5" />}
              >
                刷新
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirmReset(true)}
                disabled={items.length === 0}
                icon={<RotateCcw className="h-3.5 w-3.5" />}
              >
                重置全部
              </Button>
            </>
          ) : undefined
        }
      />

      <div className="mb-4">
        <Tabs
          items={[
            { id: 'runtime', label: '运行参数' },
            { id: 'storage', label: '对象存储' },
          ]}
          value={tab}
          onChange={(value) => setTab(value as Tab)}
        />
      </div>

      {tab === 'storage' ? (
        <StoragePanel />
      ) : settings.status === 'error' && !settings.data ? (
        <Card>
          <ErrorState title="配置加载失败" error={settings.error} onRetry={settings.reload} />
        </Card>
      ) : settings.status === 'loading' && !settings.data ? (
        <div className="space-y-4">
          {Array.from({ length: 3 }).map((_, index) => (
            <Card key={index} className="p-5">
              <Skeleton className="h-4 w-28" />
              <div className="mt-4 space-y-3">
                {Array.from({ length: 3 }).map((__, row) => (
                  <Skeleton key={row} className="h-9 w-full" />
                ))}
              </div>
            </Card>
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={SlidersHorizontal}
            title="没有可调参数"
            description="服务端没有返回可调项，请检查后端是否暴露了设置清单。"
          />
        </Card>
      ) : (
        <>
          <Card className="mb-4 p-4">
            <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <SearchInput
                value={query}
                onChange={setQuery}
                placeholder="搜索参数 key 或名称"
                className="sm:max-w-sm"
              />
              <div className="flex flex-wrap items-center gap-4">
                <label className="flex cursor-pointer items-center gap-2 text-[12px] text-muted">
                  <Switch checked={dirtyOnly} onCheckedChange={setDirtyOnly} label="只看已修改" />
                  只看已修改
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-[12px] text-muted">
                  <Switch checked={showAdvanced} onCheckedChange={setShowAdvanced} label="显示高级参数" />
                  显示高级参数
                </label>
                <div className="flex max-w-full flex-wrap items-center gap-1.5">
                  {visibleGroups.map((group) => (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() => {
                        const node = document.getElementById(`group-${group.id}`);
                        node?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className="shrink-0 rounded-lg border border-line px-2.5 py-1 text-[11.5px] text-muted transition-colors hover:border-line-strong hover:text-fg"
                    >
                      {group.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <p className="mt-3 text-[11.5px] text-faint">
              共 {formatNumber(items.length)} 项参数 · 常用 {formatNumber(commonCount)} 项
              {showAll
                ? q
                  ? ' · 搜索包含全部参数'
                  : dirtyOnly
                    ? ' · 只看已修改（含高级）'
                    : ' · 显示全部参数'
                : ' · 默认仅显示常用项'}
              {dirtyItems.length > 0 ? ` · ${dirtyItems.length} 项未保存` : ''}
            </p>
          </Card>

          {visibleGroups.length === 0 ? (
            <Card>
              <EmptyState
                icon={SlidersHorizontal}
                title={dirtyOnly ? '没有已修改的参数' : '没有匹配的参数'}
                description={dirtyOnly ? '修改任意参数后会出现在这里。' : '换个关键词，或清空筛选。'}
                action={
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setQuery('');
                      setDirtyOnly(false);
                    }}
                  >
                    清除筛选
                  </Button>
                }
              />
            </Card>
          ) : (
            <div className="space-y-4">
              {visibleGroups.map((group) => {
                const isCollapsed = collapsed[group.id] ?? false;
                const groupDirty = group.items.filter(isDirty).length;
                return (
                  <Card key={group.id} id={`group-${group.id}`} className="scroll-mt-24 overflow-hidden">
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsed((prev) => ({ ...prev, [group.id]: !(prev[group.id] ?? false) }))
                      }
                      aria-expanded={!isCollapsed}
                      className="flex w-full items-start justify-between gap-3 border-b border-line px-5 py-4 text-left transition-colors hover:bg-surface-2"
                    >
                      <div className="min-w-0">
                        <h2 className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-fg">
                          {group.label}
                          <Badge>{group.items.length} 项</Badge>
                          {groupDirty > 0 ? <Badge tone="blue">{groupDirty} 项未保存</Badge> : null}
                        </h2>
                        {group.desc ? (
                          <p className="mt-1 text-[12px] leading-5 text-muted">{group.desc}</p>
                        ) : null}
                      </div>
                      <ChevronDown
                        className={cn(
                          'mt-1 h-4 w-4 shrink-0 text-faint transition-transform',
                          isCollapsed && '-rotate-90',
                        )}
                        aria-hidden
                      />
                    </button>
                    {isCollapsed
                      ? null
                      : group.items.map((item) => (
                          <SettingRow
                            key={item.key}
                            item={item}
                            value={valueOf(item)}
                            dirty={isDirty(item)}
                            error={errors[item.key]}
                            onChange={(value) => setDraft(item, value)}
                            onResetDefault={() => setDraft(item, item.default)}
                          />
                        ))}
                  </Card>
                );
              })}
            </div>
          )}

          <Card className="mt-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-[13px] font-medium text-fg">首页快速开始</p>
              <p className="mt-0.5 text-[11.5px] leading-5 text-muted">
                在概览页显示初始化步骤清单；关闭后可在这里重新打开。
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setOnboardingDismissed(false);
                toast.success('已重新显示快速开始', '回到概览页即可看到');
              }}
            >
              重新显示
            </Button>
          </Card>

          {dirtyItems.length > 0 ? (
            <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 shadow-pop backdrop-blur md:left-64">
              <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3 px-4 py-3 md:px-8">
                <p className="text-[12px] text-muted">
                  <span className="font-medium text-fg">{dirtyItems.length}</span> 项未保存
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setDrafts({});
                      setErrors({});
                    }}
                    disabled={saving}
                  >
                    放弃修改
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    loading={saving}
                    onClick={onSaveClick}
                    icon={<Save className="h-3.5 w-3.5" />}
                  >
                    保存更改
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}

      <ConfirmDialog
        open={confirmDanger}
        onOpenChange={setConfirmDanger}
        title="保存危险参数？"
        description="以下参数会立即影响在线流量，请确认取值正确后再保存。"
        confirmLabel="确认保存"
        loading={saving}
        danger={false}
        onConfirm={() => {
          setConfirmDanger(false);
          void saveAll();
        }}
      />

      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title="重置全部配置？"
        description="所有参数都会恢复默认值（环境变量与面板修改都会被重置）。"
        confirmLabel="重置全部"
        loading={resetting}
        onConfirm={() => void resetAll()}
      />
    </div>
  );
}
