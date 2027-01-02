import { memo, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Copy, RefreshCw, ScrollText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, type LogRow } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatNumber, formatTime } from '@/lib/format';
import { useAsync, useCopy, useDebouncedValue } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import RequestLogPanel from '@/components/RequestLogPanel';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  ErrorState,
  PageHeader,
  SearchInput,
  Skeleton,
  Switch,
  Tabs,
} from '@/components/kit';

type Level = 'all' | 'error' | 'warn' | 'info' | 'debug';

const LEVEL_TABS: { id: Level; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'error', label: '错误' },
  { id: 'warn', label: '警告' },
  { id: 'info', label: '信息' },
  { id: 'debug', label: '调试' },
];

const LEVEL_TONE: Record<string, 'red' | 'amber' | 'blue' | 'gray'> = {
  error: 'red',
  warn: 'amber',
  info: 'blue',
  debug: 'gray',
};

const PAGE_SIZE = 50;

interface LogEntry {
  id: string;
  item: LogRow;
  fieldsText: string;
  searchText: string;
}

const LogItem = memo(function LogItem({
  entry,
  open,
  onExpand,
}: {
  entry: LogEntry;
  open: boolean;
  onExpand: (id: string) => void;
}) {
  const { item, fieldsText } = entry;
  const detailsId = useId();
  const text = `${new Date(item.ts).toISOString()} ${String(item.level).toUpperCase()} ${item.msg}${fieldsText ? ` ${fieldsText}` : ''}`;
  return (
    <div className={cn('transition-colors', open && 'bg-surface-2/70')}>
      <button
        type="button"
        onClick={() => onExpand(entry.id)}
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        className="group flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-2/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/30 sm:px-5"
      >
        <span className="mono mt-0.5 hidden w-[70px] shrink-0 text-[11px] text-faint sm:inline">{formatTime(item.ts)}</span>
        <Badge tone={LEVEL_TONE[item.level] ?? 'gray'} className="mt-0.5 w-[58px] shrink-0 justify-center uppercase">{item.level}</Badge>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[12.5px] leading-5 text-fg">{item.msg}</span>
          <span className="mono mt-1 block text-[10.5px] text-faint sm:hidden">{formatTime(item.ts)}</span>
        </span>
        {fieldsText ? <span className="mt-1 hidden shrink-0 text-[10.5px] text-faint lg:inline">附加字段</span> : null}
        <ChevronDown className={cn('mt-1 h-3.5 w-3.5 shrink-0 text-faint transition-transform group-hover:text-fg', open && 'rotate-180')} aria-hidden />
      </button>
      {open ? (
        <div id={detailsId} className="border-t border-line/60 px-4 pb-4 pt-3 sm:px-5 sm:pl-[108px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="mono break-all text-[11px] text-faint">{new Date(item.ts).toISOString()}</p>
            <CopyButton text={text} label="复制此条" />
          </div>
          {fieldsText ? (
            <pre className="mono mt-2 max-h-96 overflow-auto rounded-xl border border-line bg-surface p-4 text-[11.5px] leading-5 text-muted">{JSON.stringify(item.fields, null, 2)}</pre>
          ) : <p className="mt-1 text-[11.5px] text-faint">此条日志没有附加字段。</p>}
        </div>
      ) : null}
    </div>
  );
});

export default function LogsPage() {
  const toast = useToast();
  const { copy } = useCopy();
  const [view, setView] = useState<'requests' | 'runtime'>('requests');
  const [level, setLevel] = useState<Level>('all');
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 250);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const logs = useAsync(
    (signal) =>
      api.logs({ level: level === 'all' ? undefined : level, limit: 200 }, signal),
    [level],
    { refreshMs: autoRefresh ? 5000 : 0 },
  );
  const proxies = useAsync((signal) => api.proxies(signal), [], { refreshMs: autoRefresh ? 15_000 : 0 });
  const proxyMode = proxies.data?.mode;
  const socksEnabled = proxies.data?.socksEnabled !== false;
  const aliveNodes = useMemo(() => (proxies.data?.items ?? []).filter((item) => item.enabled && item.health.ok).length, [proxies.data]);
  const totalNodes = proxies.data?.items.length ?? 0;

  const entries = useMemo(() => {
    const occurrences = new Map<string, number>();
    return (logs.data?.items ?? []).map((item): LogEntry => {
      const fieldsText = item.fields && Object.keys(item.fields).length ? JSON.stringify(item.fields) : '';
      const identity = `${item.ts}-${item.level}-${item.msg}-${fieldsText}`;
      const occurrence = occurrences.get(identity) ?? 0;
      occurrences.set(identity, occurrence + 1);
      return { id: `${identity}-${occurrence}`, item, fieldsText, searchText: `${item.msg} ${fieldsText}`.toLowerCase() };
    });
  }, [logs.data]);
  const filtered = useMemo(() => {
    const q = debounced.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => entry.searchText.includes(q));
  }, [entries, debounced]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = useMemo(() => filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE), [filtered, currentPage]);

  useEffect(() => { setPage(1); }, [level, debounced]);
  useEffect(() => {
    if (expanded && !entries.some((entry) => entry.id === expanded)) setExpanded(null);
  }, [entries, expanded]);

  const onExpand = useCallback((id: string) => setExpanded((current) => current === id ? null : id), []);

  const counts = useMemo(
    () => entries.reduce((acc, { item }) => {
      if (item.level === 'error') acc.error += 1;
      if (item.level === 'warn') acc.warn += 1;
      return acc;
    }, { error: 0, warn: 0 }),
    [entries],
  );

  const reload = () => { logs.reload(); proxies.reload(); };

  const copyAll = async () => {
    const text = filtered
      .map(({ item, fieldsText }) => {
        return `${new Date(item.ts).toISOString()} ${String(item.level).toUpperCase()} ${item.msg}${fieldsText ? ` ${fieldsText}` : ''}`;
      })
      .join('\n');
    if (await copy(text)) {
      toast.success('已复制到剪贴板', `${filtered.length} 条日志`);
    } else {
      toast.error('复制失败', '浏览器不允许访问剪贴板');
    }
  };

  return (
    <div>
      <PageHeader
        title="日志"
        description="查看每次 API 请求的结果与失败原因，或查看服务运行日志；支持筛选、搜索并展开诊断详情。"
        actions={
          view === 'runtime' ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                loading={logs.refreshing || proxies.refreshing}
                onClick={reload}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
              >
                刷新
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void copyAll()}
                icon={<Copy className="h-3.5 w-3.5" />}
                disabled={filtered.length === 0}
              >
                复制筛选结果
              </Button>
            </>
          ) : undefined
        }
      />

      <Tabs
        items={[
          { id: 'requests', label: '请求日志' },
          { id: 'runtime', label: '运行日志' },
        ]}
        value={view}
        onChange={(value) => setView(value as 'requests' | 'runtime')}
        className="mb-4"
      />

      {view === 'requests' ? (
        <RequestLogPanel />
      ) : (
      <>
      <Card className="mb-5 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5 text-[12px] text-muted">
        {proxyMode ? (
          <>
            <Badge tone={proxyMode === 'socks' ? 'green' : 'amber'}>
              当前模式：{proxyMode === 'socks' ? 'SOCKS' : 'Croxy'}
            </Badge>
            <span>
              {proxyMode === 'socks'
                ? `${aliveNodes} / ${totalNodes} 个节点可用`
                : socksEnabled
                  ? '没有可用的 SOCKS 节点，正在使用 croxy 网页会话回退'
                  : 'SOCKS 分流开关已关闭'}
            </span>
          </>
        ) : (
          <span>{proxies.status === 'error' ? '暂时无法读取代理池状态' : '正在读取代理池状态…'}</span>
        )}
        {proxies.data && !socksEnabled ? <span className="text-danger">SOCKS 开关已关闭</span> : null}
        {proxies.status === 'error' && proxies.data ? <span className="text-warn">状态更新失败</span> : null}
        </div>
        <Link to="/admin/proxies" className="shrink-0 text-[12px] font-medium text-accent hover:underline">
          查看代理池
        </Link>
      </div>
      <p className="border-t border-line bg-surface-2/50 px-5 py-2.5 text-[11.5px] leading-5 text-faint">日志中的「croxy fallback」表示单次请求在 SOCKS 重试后回退，不代表代理池的当前模式。</p>
      </Card>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-[14px] font-semibold text-fg">运行日志</h2>
            <span className="nums text-[11.5px] text-faint">{formatNumber(filtered.length)} 条{query.trim() ? '匹配记录' : '记录'}</span>
          </div>
          <div className="flex items-center gap-2.5 rounded-lg bg-surface-2 px-3 py-2">
            <Switch checked={autoRefresh} onCheckedChange={setAutoRefresh} label="自动刷新日志和代理池状态" />
            <span className="text-[11.5px] text-muted">{autoRefresh ? '实时更新 · 每 5 秒' : '自动更新已暂停'}</span>
            <span className={cn('h-1.5 w-1.5 rounded-full', autoRefresh ? 'bg-success' : 'bg-faint/40')} aria-hidden />
          </div>
        </div>
        <div className="flex flex-col gap-3 border-b border-line bg-surface-2/30 px-4 py-4 xl:flex-row xl:items-center xl:justify-between sm:px-5">
            <Tabs
              items={LEVEL_TABS.map((item) => ({
                ...item,
                count: item.id === 'all' ? entries.length : item.id === 'error' ? counts.error : item.id === 'warn' ? counts.warn : undefined,
              }))}
              value={level}
              onChange={(value) => setLevel(value as Level)}
            />
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="搜索日志内容或附加字段"
              className="sm:max-w-none xl:w-72"
            />
        </div>

        {logs.status === 'error' && logs.data ? <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-warn/20 bg-warn-soft px-5 py-3 text-[12px] text-warn"><span>更新失败，当前显示上次成功获取的日志。</span><Button size="sm" variant="ghost" onClick={logs.reload}>重试</Button></div> : null}

        {logs.status === 'error' && !logs.data ? (
          <ErrorState title="日志加载失败" error={logs.error} onRetry={logs.reload} />
        ) : logs.status === 'loading' && !logs.data ? (
          <div className="space-y-3 p-4">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-8 w-full" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title={query || level !== 'all' ? '没有匹配的日志' : '暂无日志'}
            description={
              query || level !== 'all'
                ? '换个关键词或日志级别试试。'
                : '服务产生日志后会显示在这里。'
            }
            action={query || level !== 'all' ? <Button size="sm" variant="secondary" onClick={() => { setQuery(''); setLevel('all'); }}>清除筛选</Button> : undefined}
          />
        ) : (
          <div className="divide-y divide-line/70">
            {pageItems.map((entry) => <LogItem key={entry.id} entry={entry} open={expanded === entry.id} onExpand={onExpand} />)}
          </div>
        )}
        {logs.data ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-2/40 px-5 py-3">
            <p className="nums text-[11.5px] text-faint">{filtered.length ? `${formatNumber((currentPage - 1) * PAGE_SIZE + 1)}–${formatNumber(Math.min(currentPage * PAGE_SIZE, filtered.length))}` : '0'} / {formatNumber(filtered.length)} 条 <span className="ml-1 hidden sm:inline">· 每页 {PAGE_SIZE} 条</span></p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} icon={<ChevronLeft className="h-3.5 w-3.5" />} aria-label="上一页日志">上一页</Button>
              <span className="nums min-w-10 text-center text-[11.5px] text-muted">{currentPage} / {totalPages}</span>
              <Button size="sm" variant="secondary" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)} iconRight={<ChevronRight className="h-3.5 w-3.5" />} aria-label="下一页日志">下一页</Button>
            </div>
          </div>
        ) : null}
      </Card>
      <p className="mt-3 text-[11.5px] text-faint">
        最多展示最近 200 条运行记录。复制筛选结果会包含所有匹配日志，不受当前页限制。
      </p>
      </>
      )}
    </div>
  );
}
