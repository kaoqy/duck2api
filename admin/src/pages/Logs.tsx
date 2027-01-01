import { useMemo, useState } from 'react';
import { ChevronDown, Copy, RefreshCw, ScrollText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatNumber, formatTime } from '@/lib/format';
import { useAsync, useDebouncedValue } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import {
  Badge,
  Button,
  Card,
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

export default function LogsPage() {
  const toast = useToast();
  const [level, setLevel] = useState<Level>('all');
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 250);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  const logs = useAsync(
    (signal) =>
      api.logs({ level: level === 'all' ? undefined : level, limit: 200 }, signal),
    [level],
    { refreshMs: autoRefresh ? 5000 : 0 },
  );
  const proxies = useAsync((signal) => api.proxies(signal), [], { refreshMs: 15_000 });
  const proxyMode = proxies.data?.mode;
  const socksEnabled = proxies.data?.socksEnabled !== false;
  const aliveNodes = (proxies.data?.items ?? []).filter((item) => item.enabled && item.health.ok).length;
  const totalNodes = proxies.data?.items.length ?? 0;

  const items = logs.data?.items ?? [];
  const filtered = useMemo(() => {
    const q = debounced.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const haystack = `${item.msg} ${item.fields ? JSON.stringify(item.fields) : ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [items, debounced]);

  const counts = useMemo(
    () => ({
      error: items.filter((item) => item.level === 'error').length,
      warn: items.filter((item) => item.level === 'warn').length,
    }),
    [items],
  );

  const copyAll = async () => {
    const text = filtered
      .map((item) => {
        const fields = item.fields && Object.keys(item.fields).length ? ` ${JSON.stringify(item.fields)}` : '';
        return `${new Date(item.ts).toISOString()} ${String(item.level).toUpperCase()} ${item.msg}${fields}`;
      })
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast.success('已复制到剪贴板', `${filtered.length} 条日志`);
    } catch {
      toast.error('复制失败', '浏览器不允许访问剪贴板');
    }
  };

  return (
    <div>
      <PageHeader
        title="日志"
        description="最近 200 条运行日志；点击某一行可展开字段详情。"
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              loading={logs.refreshing}
              onClick={logs.reload}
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
              复制全部
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-xl border border-line bg-surface px-4 py-2.5 text-[11.5px] text-muted">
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
          <span>正在读取代理池状态…</span>
        )}
        {proxies.data && !socksEnabled ? <span className="text-danger">SOCKS 开关已关闭</span> : null}
        <Link to="/admin/proxies" className="font-medium text-accent hover:underline">
          查看代理池
        </Link>
        <span className="text-faint">
          · 日志里的「croxy fallback」是单次请求在 SOCKS 重试后回退，不代表当前模式
        </span>
      </div>

      <Card>
        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-3">
            <Tabs
              items={LEVEL_TABS.map((item) => ({
                ...item,
                count: item.id === 'all' ? undefined : item.id === 'error' ? counts.error : item.id === 'warn' ? counts.warn : undefined,
              }))}
              value={level}
              onChange={(value) => setLevel(value as Level)}
            />
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="搜索日志内容"
              className="sm:w-56"
            />
          </div>
          <label className="flex items-center gap-2 text-[12px] text-muted">
            <Switch checked={autoRefresh} onCheckedChange={setAutoRefresh} label="自动刷新" />
            自动刷新（5 秒）
          </label>
        </div>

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
          />
        ) : (
          <div className="divide-y divide-line/70">
            {filtered.map((item, index) => {
              const tone = LEVEL_TONE[item.level] ?? 'gray';
              const key = `${item.ts}-${index}`;
              const open = expanded === key;
              const hasFields = item.fields && Object.keys(item.fields).length > 0;
              return (
                <div key={key}>
                  <button
                    type="button"
                    onClick={() => setExpanded(open ? null : key)}
                    className="flex w-full items-start gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-2"
                  >
                    <span className="mono mt-0.5 hidden w-[68px] shrink-0 text-[11px] text-faint sm:inline">
                      {formatTime(item.ts)}
                    </span>
                    <Badge tone={tone} className="mt-0.5 shrink-0 uppercase">
                      {item.level}
                    </Badge>
                    <span className="min-w-0 flex-1 break-words text-[12px] leading-5 text-fg">
                      {item.msg}
                    </span>
                    <ChevronDown
                      className={cn(
                        'mt-1 h-3.5 w-3.5 shrink-0 text-faint transition-transform',
                        open && 'rotate-180',
                      )}
                      aria-hidden
                    />
                  </button>
                  {open ? (
                    <div className="bg-surface-2 px-4 pb-3 pt-1">
                      <p className="mono text-[11px] text-faint">
                        {new Date(item.ts).toISOString()}
                      </p>
                      {hasFields ? (
                        <pre className="mono mt-2 overflow-x-auto rounded-lg border border-line bg-surface p-3 text-[11px] leading-5 text-muted">
                          {JSON.stringify(item.fields, null, 2)}
                        </pre>
                      ) : (
                        <p className="mt-1 text-[11.5px] text-faint">（无附加字段）</p>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Card>
      <p className="mt-3 text-[11.5px] text-faint">
        当前显示 {formatNumber(filtered.length)} 条{items.length ? `，最多保留最近 200 条` : ''}。
      </p>
    </div>
  );
}
