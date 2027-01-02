import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  CloudUpload,
  RotateCcw,
  Save,
  Settings2,
  SlidersHorizontal,
  Undo2,
} from 'lucide-react';
import { api, errorMessage, type SettingItem } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useAsync, useDebouncedValue } from '@/lib/hooks';
import { setOnboardingDismissed } from '@/lib/onboarding';
import {
  commonKeysFor,
  enumValuesOf,
  formatSettingValue,
  isCustomized,
  sameValue,
  taskGroups,
  validateSetting,
  type DraftValue,
} from '@/lib/settings';
import { useToast } from '@/lib/toast';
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

const StoragePanel = lazy(() => import(/* webpackChunkName: "settings-storage" */ '@/components/StoragePanel')
  .then((module) => ({ default: module.StoragePanel })));

type Values = Record<string, DraftValue>;
type Errors = Record<string, string>;

function sourceLabel(item: SettingItem): string {
  if (!item.source || item.source === 'default') return '默认配置';
  if (item.source === 'db') return '面板配置';
  if (item.source === 'runtime') return '运行时';
  return '环境变量';
}

const SettingRow = memo(function SettingRow({
  item,
  value,
  dirty,
  error,
  disabled,
  detailed,
  onChange,
  onReset,
}: {
  item: SettingItem;
  value: DraftValue;
  dirty: boolean;
  error?: string;
  disabled: boolean;
  detailed: boolean;
  onChange: (key: string, value: DraftValue) => void;
  onReset: (item: SettingItem) => void;
}) {
  const options = enumValuesOf(item);
  const customized = isCustomized(item);
  const description = item.description || item.hint;
  const id = `setting-${item.key.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const canReset = !sameValue(value, item.default);
  const needsRestart = item.restart || (typeof item.live === 'string' && item.live.includes('重启'));
  return (
    <div className={cn('border-b border-line/75 px-5 py-5 last:border-b-0 sm:px-6', dirty && 'bg-accent-50/40')}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={item.type === 'bool' ? undefined : id} className="text-[13px] font-semibold text-fg">{item.label || item.key}</label>
            {dirty ? <Badge tone="blue">未保存</Badge> : customized ? <span className="flex items-center gap-1 text-[10px] font-medium text-accent"><span className="h-1 w-1 rounded-full bg-accent" />已调整</span> : null}
            {needsRestart ? <Badge tone="amber">需重启</Badge> : null}
            {item.danger ? <Badge tone="red">谨慎修改</Badge> : null}
          </div>
          {description ? <p id={`${id}-hint`} className="mt-1.5 max-w-[68ch] break-words text-[12px] leading-5 text-muted">{description}</p> : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] leading-5 text-faint">
            <span>默认：<span className="nums">{formatSettingValue(item, item.default)}</span></span>
            <span>{sourceLabel(item)}</span>
            {item.type === 'int' && (item.min !== undefined || item.max !== undefined) ? <span>范围 {item.min ?? '不限'} – {item.max ?? '不限'}</span> : null}
          </div>
          {detailed ? <p className="mono mt-1 break-all text-[10px] leading-5 text-faint">{item.key}{typeof item.env === 'string' ? ` · ${item.env}` : ''}</p> : null}
          <div id={`${id}-error`}><FieldError>{error}</FieldError></div>
        </div>
        <div className="flex w-full shrink-0 flex-col gap-2 lg:w-[260px]">
          {item.type === 'bool' ? (
            <div className="flex h-10 items-center justify-between rounded-lg border border-line bg-surface px-3 lg:ml-auto lg:w-[150px]">
              <span className="text-[12px] text-muted">{value === true || value === 'true' ? '已开启' : '已关闭'}</span>
              <Switch checked={value === true || value === 'true'} disabled={disabled} onCheckedChange={(next) => onChange(item.key, next)} label={item.label} />
            </div>
          ) : item.type === 'enum' && options.length > 0 ? (
            <Select id={id} value={String(value)} disabled={disabled} aria-describedby={description ? `${id}-hint` : undefined} aria-invalid={Boolean(error)} onChange={(event) => onChange(item.key, event.target.value)}>
              {!options.includes(String(value)) ? <option value={String(value)}>{String(value)}（当前值）</option> : null}
              {options.map((option) => <option key={option} value={option}>{option}</option>)}
            </Select>
          ) : (
            <div className="relative">
              <Input id={id} type={item.type === 'int' ? 'number' : 'text'} inputMode={item.type === 'int' ? 'numeric' : undefined} min={item.min} max={item.max} step={item.type === 'int' ? 1 : undefined} value={String(value)} disabled={disabled} invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : description ? `${id}-hint` : undefined} onChange={(event) => onChange(item.key, event.target.value)} className={cn(item.type === 'int' && 'nums pr-16')} />
              {item.type === 'int' && item.unit ? <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[10px] text-faint">{item.unit}</span> : null}
            </div>
          )}
          <div className="flex min-h-6 items-center justify-between gap-2 lg:justify-end">
            {dirty ? <button type="button" onClick={() => onChange(item.key, item.value)} disabled={disabled} className="text-[10.5px] text-muted hover:text-fg disabled:opacity-50">撤销修改</button> : null}
            <button type="button" disabled={!canReset || disabled} onClick={() => onChange(item.key, item.default)} title={`使用默认值 ${formatSettingValue(item, item.default)}`} className="inline-flex items-center gap-1 text-[10.5px] text-faint transition hover:text-accent disabled:cursor-default disabled:opacity-40"><Undo2 className="h-3 w-3" aria-hidden />使用默认值</button>
            {item.source === 'db' || item.source === 'runtime' ? <button type="button" disabled={disabled} onClick={() => onReset(item)} title="清除面板覆盖，恢复环境变量或默认值" className="text-[10.5px] text-faint transition hover:text-accent disabled:opacity-40">清除覆盖</button> : null}
          </div>
        </div>
      </div>
    </div>
  );
});

function SettingsSkeleton() {
  return <div className="grid gap-5 xl:grid-cols-[210px_minmax(0,1fr)]"><Card className="hidden h-64 p-5 xl:block"><Skeleton className="h-4 w-20" /><Skeleton className="mt-5 h-32 w-full" /></Card><div className="space-y-4">{[0, 1].map((index) => <Card key={index} className="p-6"><Skeleton className="h-5 w-32" /><Skeleton className="mt-6 h-20 w-full" /><Skeleton className="mt-4 h-20 w-full" /></Card>)}</div></div>;
}

export default function SettingsPage() {
  const toast = useToast();
  const settings = useAsync((signal) => api.settings(signal), []);
  const [tab, setTab] = useState('runtime');
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query, 150).trim().toLowerCase();
  const [customizedOnly, setCustomizedOnly] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [activeTask, setActiveTask] = useState('all');
  const [drafts, setDrafts] = useState<Values>({});
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [confirmDanger, setConfirmDanger] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetItem, setResetItem] = useState<SettingItem | null>(null);
  const items = useMemo(() => settings.data?.items ?? [], [settings.data]);
  const groups = useMemo(() => taskGroups(items, settings.data?.groups), [items, settings.data?.groups]);
  const commonKeys = useMemo(() => commonKeysFor(items, groups), [items, groups]);
  const valueOf = useCallback((item: SettingItem): DraftValue => item.key in drafts ? drafts[item.key] : item.value, [drafts]);
  const dirtyItems = useMemo(() => items.filter((item) => !sameValue(valueOf(item), item.value)), [items, valueOf]);
  const customizedCount = useMemo(() => items.filter(isCustomized).length, [items]);
  const showAll = showAdvanced || customizedOnly || Boolean(q);

  useEffect(() => {
    const current = new Map(items.map((item) => [item.key, item]));
    setDrafts((previous) => {
      const next = { ...previous };
      let changed = false;
      for (const key of Object.keys(next)) {
        const item = current.get(key);
        if (!item || sameValue(next[key], item.value)) { delete next[key]; changed = true; }
      }
      return changed ? next : previous;
    });
  }, [items]);

  useEffect(() => {
    if (dirtyItems.length === 0) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [dirtyItems.length]);

  const setDraft = useCallback((key: string, value: DraftValue) => {
    setDrafts((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => {
      if (!(key in previous)) return previous;
      const next = { ...previous }; delete next[key]; return next;
    });
  }, []);
  const requestReset = useCallback((item: SettingItem) => setResetItem(item), []);

  const filteredGroups = useMemo(() => groups.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (!showAll && !commonKeys.has(item.key)) return false;
      if (customizedOnly && !isCustomized(item) && sameValue(valueOf(item), item.value)) return false;
      if (!q) return true;
      return [item.key, item.label, item.description, item.hint, item.env, group.label, item.value].filter(Boolean).join(' ').toLowerCase().includes(q);
    }),
  })).filter((group) => group.items.length > 0), [groups, showAll, commonKeys, customizedOnly, valueOf, q]);
  const visibleGroups = q ? filteredGroups : filteredGroups.filter((group) => activeTask === 'all' || group.id === activeTask);
  const visibleCount = visibleGroups.reduce((count, group) => count + group.items.length, 0);

  const revealErrors = (failures: Errors) => {
    if (Object.keys(failures).length === 0) return;
    setQuery(''); setCustomizedOnly(false); setShowAdvanced(true); setActiveTask('all');
    setCollapsed((previous) => {
      const next = { ...previous };
      for (const group of groups) if (group.items.some((item) => item.key in failures)) next[group.id] = false;
      return next;
    });
  };

  const saveAll = async () => {
    if (saving || resetting || settings.refreshing) return;
    const validation: Errors = {};
    for (const item of dirtyItems) {
      const message = validateSetting(item, valueOf(item));
      if (message) validation[item.key] = message;
    }
    if (Object.keys(validation).length > 0) {
      setErrors(validation);
      revealErrors(validation);
      toast.error('请检查配置值', '需要修正的参数已标红。');
      return;
    }
    if (dirtyItems.length === 0) return;
    setSaving(true);
    try {
      const result = await api.updateSettings(dirtyItems.map((item) => ({ key: item.key, value: item.type === 'int' ? Number(valueOf(item)) : item.type === 'bool' ? Boolean(valueOf(item)) : String(valueOf(item)) })));
      const updated = new Map(result.updated.map((item) => [item.key, item]));
      settings.setData((previous) => previous ? { ...previous, items: previous.items.map((item) => updated.has(item.key) ? { ...item, ...updated.get(item.key) } : item) } : previous);
      setDrafts((previous) => { const next = { ...previous }; for (const key of updated.keys()) delete next[key]; return next; });
      const failures = Object.fromEntries(result.errors.map((failure) => [failure.key, failure.message]));
      setErrors(failures);
      revealErrors(failures);
      if (result.errors.length > 0) toast.error(`${result.errors.length} 项保存失败`, '失败的修改已保留，可修正后重试。');
      else if (result.updated.length > 0) toast.success('更改已保存', `${result.updated.length} 项配置已更新；标注「需重启」的项目将在重启后生效。`);
      else toast.info('未收到更新结果', '请刷新确认服务端状态，当前修改已保留。');
    } catch (error) { toast.error('保存失败', errorMessage(error)); }
    finally { setSaving(false); }
  };

  const resetAll = async (item?: SettingItem) => {
    if (resetting || saving || settings.refreshing) return;
    setResetting(true);
    try {
      const result = await api.resetSettings(item?.key);
      toast.success('面板覆盖已清除', `已重置 ${result.reset?.length ?? 0} 项；配置将使用环境变量或默认值。`);
      setConfirmReset(false); setResetItem(null);
      if (item) {
        setDrafts((previous) => { const next = { ...previous }; delete next[item.key]; return next; });
      } else setDrafts({});
      setErrors({}); settings.reload();
    } catch (error) { toast.error('重置失败', errorMessage(error)); }
    finally { setResetting(false); }
  };

  return (
    <div className={dirtyItems.length > 0 && tab === 'runtime' ? 'pb-24' : undefined}>
      <PageHeader title="配置中心" eyebrow="CONFIGURATION" description="只调整真正需要的选项。常用设置开箱即用，深入调优时再展开高级参数。" actions={tab === 'runtime' ? <Button size="sm" loading={settings.refreshing} disabled={saving || resetting} onClick={settings.reload} icon={<RotateCcw className="h-3.5 w-3.5" />}>刷新配置</Button> : undefined} />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onChange={setTab} items={[{ id: 'runtime', label: <span className="flex items-center gap-1.5"><Settings2 className="h-3.5 w-3.5" aria-hidden />运行参数</span> }, { id: 'storage', label: <span className="flex items-center gap-1.5"><CloudUpload className="h-3.5 w-3.5" aria-hidden />对象存储</span> }]} />
        {tab === 'runtime' && items.length > 0 ? <span className="flex items-center gap-1.5 text-[11px] text-muted"><Check className="h-3.5 w-3.5 text-accent" aria-hidden />{dirtyItems.length > 0 ? `${dirtyItems.length} 项更改待保存` : '与服务端配置同步'}</span> : null}
      </div>
      {tab === 'storage' ? <Suspense fallback={<SettingsSkeleton />}><StoragePanel /></Suspense> : settings.status === 'error' && !settings.data ? <Card><ErrorState title="配置加载失败" error={settings.error} onRetry={settings.reload} /></Card> : !settings.data ? <SettingsSkeleton /> : items.length === 0 ? <Card><EmptyState icon={SlidersHorizontal} title="暂无可配置选项" description="服务端尚未提供设置元数据，请刷新或检查服务状态。" /></Card> : <>
        <Card className="mb-5 p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <SearchInput value={query} onChange={setQuery} placeholder="搜索名称、用途或环境变量…" className="sm:max-w-sm" />
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <div className="flex items-center gap-2 text-[12px] text-muted"><Switch checked={customizedOnly} onCheckedChange={setCustomizedOnly} label="只看已修改" /><span>只看已修改 <span className="nums text-faint">{customizedCount || ''}</span></span></div>
              <div className="flex items-center gap-2 text-[12px] text-muted"><Switch checked={showAdvanced} onCheckedChange={setShowAdvanced} label="显示高级参数" /><span>显示高级参数</span></div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-3 text-[11px] text-faint">
            <Badge tone={showAll ? 'gray' : 'blue'}>{q ? '搜索全部配置' : customizedOnly ? '已修改视图' : showAdvanced ? '完整配置' : '常用配置'}</Badge>
            <span>显示 {visibleCount} 项 / 共 {items.length} 项</span><span className="text-line-strong">·</span><span>常用 {commonKeys.size} 项</span>
            <span className="hidden sm:inline">· 未保存与已调整状态分别标记</span>
          </div>
        </Card>
        <div className="grid items-start gap-5 xl:grid-cols-[210px_minmax(0,1fr)]">
          <aside className="min-w-0 xl:sticky xl:top-24">
            <div className="flex gap-1.5 overflow-x-auto pb-1 xl:flex-col xl:overflow-visible">
              {[{ id: 'all', label: '全部任务', count: filteredGroups.reduce((count, group) => count + group.items.length, 0) }, ...filteredGroups.map((group) => ({ id: group.id, label: group.label, count: group.items.length }))].map((group) => <button key={group.id} type="button" onClick={() => setActiveTask(group.id)} aria-pressed={activeTask === group.id} className={cn('flex shrink-0 items-center justify-between gap-4 rounded-lg border px-3.5 py-2.5 text-left text-[12px] transition', activeTask === group.id ? 'border-accent/15 bg-accent-50 font-semibold text-accent' : 'border-transparent text-muted hover:bg-surface hover:text-fg')}><span>{group.label}</span><span className="nums text-[10px] opacity-65">{group.count}</span></button>)}
            </div>
            <div className="mt-5 hidden rounded-xl border border-dashed border-line-strong p-4 xl:block"><p className="text-[12px] font-semibold text-fg">安全地进行调整</p><p className="mt-2 text-[11px] leading-5 text-muted">修改先保存在草稿中，检查后统一保存。危险参数需要再次确认。</p><p className="mt-2 text-[10px] leading-5 text-faint">配置项直接来自服务端元数据，始终与当前版本保持一致。</p></div>
          </aside>
          <div className="min-w-0 space-y-5">
            {visibleGroups.length === 0 ? <Card><EmptyState icon={SlidersHorizontal} title={customizedOnly ? '还没有修改过的配置' : '没有匹配的配置'} description="试试其他关键词、切换任务，或重置当前筛选。" action={<Button size="sm" onClick={() => { setQuery(''); setCustomizedOnly(false); setActiveTask('all'); }}>清除筛选</Button>} /></Card> : visibleGroups.map((group) => {
              const isCollapsed = !q && collapsed[group.id];
              const changed = group.items.filter((item) => !sameValue(valueOf(item), item.value)).length;
              return <Card key={group.id} className="overflow-hidden" id={`group-${group.id}`}>
                <button type="button" aria-expanded={!isCollapsed} aria-controls={`items-${group.id}`} onClick={() => setCollapsed((previous) => ({ ...previous, [group.id]: !previous[group.id] }))} className="flex w-full items-start justify-between gap-3 border-b border-line bg-surface-2/65 px-5 py-5 text-left transition hover:bg-surface-2 sm:px-6"><span className="min-w-0"><span className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-fg">{group.label}<Badge>{group.items.length} 项</Badge>{changed > 0 ? <Badge tone="blue">{changed} 项未保存</Badge> : null}</span><span className="mt-1.5 block text-[12px] leading-5 text-muted">{group.desc}</span></span><ChevronDown className={cn('mt-1 h-4 w-4 shrink-0 text-faint transition-transform', isCollapsed && '-rotate-90')} aria-hidden /></button>
                {!isCollapsed ? <div id={`items-${group.id}`}>{group.items.map((item) => <SettingRow key={item.key} item={item} value={valueOf(item)} dirty={!sameValue(valueOf(item), item.value)} error={errors[item.key]} disabled={saving || resetting || settings.refreshing} detailed={showAdvanced || Boolean(q)} onChange={setDraft} onReset={requestReset} />)}</div> : null}
              </Card>;
            })}
            <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-[12px] font-semibold text-fg">需要再走一遍快速开始？</p><p className="mt-1 text-[11px] leading-5 text-muted">重新显示概览页的初始化清单，不会影响现有配置。</p></div><Button size="sm" variant="ghost" onClick={() => { setOnboardingDismissed(false); toast.success('快速开始已恢复', '返回概览即可查看引导清单。'); }} iconRight={<ArrowRight className="h-3.5 w-3.5" />}>重新显示</Button></Card>
            <div className="flex flex-col gap-3 rounded-xl border border-dashed border-line-strong px-5 py-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-[12px] font-medium text-muted">清除面板配置覆盖</p><p className="mt-1 text-[11px] leading-5 text-faint">恢复环境变量或默认值。危险参数保持不变。</p></div><Button size="sm" variant="ghost" disabled={saving || resetting} onClick={() => setConfirmReset(true)} icon={<RotateCcw className="h-3.5 w-3.5" />}>重置配置</Button></div>
          </div>
        </div>
      </>}
      {dirtyItems.length > 0 && tab === 'runtime' ? <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 shadow-pop backdrop-blur md:left-64"><div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-4 sm:px-6 md:px-8"><div className="flex min-w-0 items-center gap-2.5"><span className="hidden h-8 w-8 items-center justify-center rounded-lg bg-accent-50 text-accent sm:flex"><Save className="h-4 w-4" /></span><p className="text-[12px] font-semibold text-fg">{dirtyItems.length} 项未保存<span className="mt-0.5 hidden text-[10.5px] font-normal text-faint sm:block">保存后统一应用到服务端</span></p></div><div className="flex items-center gap-2"><Button size="sm" variant="ghost" disabled={saving || resetting} onClick={() => { setDrafts({}); setErrors({}); }}>放弃修改</Button><Button size="sm" variant="primary" loading={saving} disabled={resetting} onClick={() => dirtyItems.some((item) => item.danger) ? setConfirmDanger(true) : void saveAll()} icon={<Save className="h-3.5 w-3.5" />}>保存更改</Button></div></div></div> : null}
      <ConfirmDialog open={confirmDanger} onOpenChange={setConfirmDanger} title={<span className="flex items-center gap-2"><AlertTriangle className="h-5 w-5 text-warn" />保存高风险配置？</span>} description={`本次更改包含：${dirtyItems.filter((item) => item.danger).map((item) => item.label).join('、')}。这些配置可能影响在线流量，请确认取值。`} confirmLabel="确认保存" danger={false} loading={saving} onConfirm={() => { setConfirmDanger(false); void saveAll(); }} />
      <ConfirmDialog open={confirmReset} onOpenChange={setConfirmReset} title="清除面板配置覆盖？" description="将重置非危险配置的面板修改，重新使用环境变量或默认值。尚未保存的草稿也会清除，危险参数保持不变。" confirmLabel="确认重置" loading={resetting} onConfirm={() => void resetAll()} />
      <ConfirmDialog open={Boolean(resetItem)} onOpenChange={(open) => { if (!open) setResetItem(null); }} title="清除此项面板覆盖？" description={`「${resetItem?.label ?? ''}」将使用环境变量或默认值，此项未保存的草稿也会清除。其他参数不受影响。`} confirmLabel="清除覆盖" danger={Boolean(resetItem?.danger)} loading={resetting} onConfirm={() => { if (resetItem) void resetAll(resetItem); }} />
    </div>
  );
}
