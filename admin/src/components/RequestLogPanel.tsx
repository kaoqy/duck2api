import { memo, useCallback, useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import { api, type RequestRow, type RequestSummary } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatMs, formatNumber, formatTime } from '@/lib/format';
import { useAsync, useCopy, useDebouncedValue } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  ErrorState,
  SearchInput,
  Select,
  Skeleton,
  Switch,
  Tabs,
  TableWrap,
  Td,
  Th,
} from '@/components/kit';

const PAGE_SIZE = 50;

type StatusFilter = 'all' | 'error' | '429' | '5xx' | 'ok';
type KindFilter = 'all' | 'chat' | 'image';

const STATUS_TABS: { id: StatusFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'error', label: '失败' },
  { id: '429', label: '限流' },
  { id: '5xx', label: '5xx' },
  { id: 'ok', label: '成功' },
];

function statusTone(status: number): 'green' | 'amber' | 'red' | 'gray' {
  if (status >= 200 && status < 300) return 'green';
  if (status === 429) return 'amber';
  if (status >= 400) return 'red';
  return 'gray';
}

function kindLabel(kind: string): string {
  return kind === 'image' ? '图片' : kind === 'chat' ? '对话' : '其它';
}

function errorLabel(row: RequestRow): string {
  if (!row.error_code && !row.err_msg) return '—';
  return row.error_code || row.err_msg || '—';
}

function RequestDetail({ row }: { row: RequestRow }) {
  const text = useMemo(
    () =>
      JSON.stringify(
        {
          request_id: row.request_id ?? null,
          time: new Date(row.ts).toISOString(),
          method: row.method ?? null,
          path: row.path,
          kind: row.kind,
          status: row.status,
          stream: Boolean(row.stream),
          queue_ms: row.queue_ms,
          upstream_ms: row.upstream_ms,
          total_ms: row.total_ms,
          retry_count: row.retry_count ?? 0,
          key: row.key_name || (row.key_id ? `#${row.key_id}` : null),
          proxy_id: row.proxy_id,
          model: row.model ?? null,
          error_code: row.error_code ?? null,
          err_msg: row.err_msg ?? null,
          tokens_est: row.tokens_est ?? null,
          resp_bytes: row.resp_bytes ?? null,
        },
        null,
        2,
      ),
    [row],
  );
  return (
    <div className="border-t border-line/60 bg-surface-2/30 px-4 pb-4 pt-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="mono break-all text-[11px] text-faint">{row.request_id || `#${row.id}`}</p>
        <CopyButton text={text} label="复制详情" />
      </div>
      {row.err_msg ? (
        <p className="mt-2 break-words rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[12px] leading-5 text-danger">
          {row.error_code ? <span className="mono mr-1.5">{row.error_code}</span> : null}
          {row.err_msg}
        </p>
      ) : null}
      <pre className="mono mt-2 max-h-80 overflow-auto rounded-xl border border-line bg-surface p-3 text-[11.5px] leading-5 text-muted">
        {text}
      </pre>
    </div>
  );
}

const RequestTableRow = memo(function RequestTableRow({
  row,
  open,
  onToggle,
}: {
  row: RequestRow;
  open: boolean;
  onToggle: (id: string) => void;
}) {
  const detailsId = useId();
  return (
    <>
      <tr className={cn('border-b border-line/70 transition-colors last:border-b-0', open && 'bg-surface-2/60')}>
        <Td className="whitespace-nowrap text-muted">
          <button
            type="button"
            onClick={() => onToggle(String(row.id))}
            aria-expanded={open}
            aria-controls={open ? detailsId : undefined}
            className="flex items-center gap-1.5 rounded text-left hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30"
            title="展开详情"
          >
            <ChevronDown
              className={cn('h-3.5 w-3.5 shrink-0 text-faint transition-transform', open && 'rotate-180')}
              aria-hidden
            />
            <span className="mono text-[11.5px]">{formatTime(row.ts)}</span>
          </button>
        </Td>
        <Td>
          <Badge tone={row.kind === 'image' ? 'blue' : 'gray'}>{kindLabel(row.kind)}</Badge>
        </Td>
        <Td>
          <Badge tone={statusTone(row.status)}>{row.status}</Badge>
        </Td>
        <Td className="nums whitespace-nowrap">
          {formatMs(row.total_ms)}
          <span className="mt-0.5 block text-[10.5px] text-faint">
            上游 {formatMs(row.upstream_ms)} · 排队 {formatMs(row.queue_ms)}
          </span>
        </Td>
        <Td className="hidden max-w-[180px] truncate text-muted lg:table-cell">
          {row.model || '—'}
        </Td>
        <Td className="max-w-[260px]">
          {row.error_code || row.err_msg ? (
            <span className="block truncate text-[11.5px] text-danger" title={row.err_msg || row.error_code || ''}>
              {errorLabel(row)}
            </span>
          ) : (
            <span className="text-faint">—</span>
          )}
          {row.err_msg && row.error_code ? (
            <span className="mt-0.5 block truncate text-[10.5px] text-faint" title={row.err_msg}>
              {row.err_msg}
            </span>
          ) : null}
        </Td>
        <Td className="hidden max-w-[160px] truncate text-muted xl:table-cell">
          {row.key_name || (row.key_id ? `#${row.key_id}` : '—')}
        </Td>
        <Td className="nums hidden whitespace-nowrap text-muted xl:table-cell">
          {row.retry_count ? `${row.retry_count} 次` : '—'}
        </Td>
      </tr>
      {open ? (
        <tr>
          <td id={detailsId} colSpan={8} className="border-b border-line/70 p-0">
            <RequestDetail row={row} />
          </td>
        </tr>
      ) : null}
    </>
  );
});

const RequestCard = memo(function RequestCard({
  row,
  open,
  onToggle,
}: {
  row: RequestRow;
  open: boolean;
  onToggle: (id: string) => void;
}) {
  const detailsId = useId();
  return (
    <div className={cn('border-b border-line/70 last:border-b-0', open && 'bg-surface-2/40')}>
      <button
        type="button"
        onClick={() => onToggle(String(row.id))}
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        className="flex w-full items-start justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/30"
      >
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <Badge tone={row.kind === 'image' ? 'blue' : 'gray'}>{kindLabel(row.kind)}</Badge>
            <span className="mono text-[11px] text-faint">{formatTime(row.ts)}</span>
          </span>
          <span className="mono mt-1 block truncate text-[11px] text-muted">{row.path}</span>
          {row.error_code || row.err_msg ? (
            <span className="mt-1 block truncate text-[11.5px] text-danger">
              {errorLabel(row)}
            </span>
          ) : null}
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <Badge tone={statusTone(row.status)}>{row.status}</Badge>
          <span className="nums text-[11px] text-muted">{formatMs(row.total_ms)}</span>
          <ChevronDown
            className={cn('h-3.5 w-3.5 text-faint transition-transform', open && 'rotate-180')}
            aria-hidden
          />
        </span>
      </button>
      {open ? <div id={detailsId}><RequestDetail row={row} /></div> : null}
    </div>
  );
});

export default function RequestLogPanel() {
  const toast = useToast();
  const { copy } = useCopy();
  const [status, setStatus] = useState<StatusFilter>('all');
  const [kind, setKind] = useState<KindFilter>('all');
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 250);
  const [errorCode, setErrorCode] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);

  const requests = useAsync(
    (signal) =>
      api.requests(
        {
          limit: PAGE_SIZE,
          offset,
          status: status === 'all' ? undefined : status,
          kind: kind === 'all' ? undefined : kind,
          error_code: errorCode || undefined,
          q: debounced.trim() || undefined,
        },
        signal,
      ),
    [status, kind, errorCode, debounced, offset],
    { refreshMs: autoRefresh ? 5000 : 0 },
  );

  useEffect(() => {
    setOffset(0);
  }, [status, kind, errorCode, debounced]);

  useEffect(() => {
    if (expanded && !(requests.data?.items ?? []).some((row) => String(row.id) === expanded)) {
      setExpanded(null);
    }
  }, [requests.data, expanded]);

  const items = requests.data?.items ?? [];
  const total = requests.data?.total ?? 0;
  const summary: RequestSummary | undefined = requests.data?.summary;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(totalPages, Math.floor(offset / PAGE_SIZE) + 1);
  const onToggle = useCallback(
    (id: string) => setExpanded((current) => (current === id ? null : id)),
    [],
  );

  const copyPage = async () => {
    const text = JSON.stringify(items, null, 2);
    if (await copy(text)) toast.success('已复制当前页', `${items.length} 条请求`);
    else toast.error('复制失败', '浏览器不允许访问剪贴板');
  };

  const filtered = Boolean(status !== 'all' || kind !== 'all' || errorCode || debounced.trim());

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-[14px] font-semibold text-fg">请求日志</h2>
          <span className="nums text-[11.5px] text-faint">
            {formatNumber(total)} 条{filtered ? '匹配记录' : '记录'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2.5 rounded-lg bg-surface-2 px-3 py-2">
            <Switch checked={autoRefresh} onCheckedChange={setAutoRefresh} label="自动刷新请求日志" />
            <span className="text-[11.5px] text-muted">{autoRefresh ? '实时更新 · 每 5 秒' : '自动更新已暂停'}</span>
            <span className={cn('h-1.5 w-1.5 rounded-full', autoRefresh ? 'bg-success' : 'bg-faint/40')} aria-hidden />
          </div>
          <Button
            size="sm"
            variant="secondary"
            loading={requests.refreshing}
            onClick={requests.reload}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            刷新
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={items.length === 0}
            onClick={() => void copyPage()}
          >
            复制当前页
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 border-b border-line bg-surface-2/30 px-4 py-4 xl:flex-row xl:items-center xl:justify-between sm:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <Tabs
            items={STATUS_TABS.map((item) => ({
              ...item,
              count:
                item.id === 'all' && summary
                  ? summary.total
                  : item.id === 'error' && summary
                    ? summary.failed
                    : item.id === 'ok' && summary
                      ? summary.ok
                      : undefined,
            }))}
            value={status}
            onChange={(value) => setStatus(value as StatusFilter)}
          />
          <Select
            value={kind}
            onChange={(event) => setKind(event.target.value as KindFilter)}
            aria-label="请求类型"
            className="h-9 w-[120px]"
          >
            <option value="all">全部类型</option>
            <option value="chat">对话</option>
            <option value="image">图片</option>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {errorCode ? (
            <Button size="sm" variant="ghost" onClick={() => setErrorCode('')} aria-label={`清除错误码筛选 ${errorCode}`}>
              错误码：{errorCode} ✕
            </Button>
          ) : null}
          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="搜索路径、模型、错误码或错误信息"
            className="sm:max-w-none xl:w-80"
          />
        </div>
      </div>

      {summary && (summary.errors.length > 0 || summary.failed > 0) ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 text-[11.5px] sm:px-5">
          <span className="text-faint">当前筛选：</span>
          <Badge tone="green">成功 {formatNumber(summary.ok)}</Badge>
          <Badge tone={summary.failed > 0 ? 'red' : 'gray'}>失败 {formatNumber(summary.failed)}</Badge>
          {summary.errors.slice(0, 5).map((item) => (
            <button
              key={item.code}
              type="button"
              onClick={() => setErrorCode((current) => (current === item.code ? '' : item.code))}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors',
                errorCode === item.code
                  ? 'border-danger/40 bg-danger-soft text-danger'
                  : 'border-line bg-surface text-muted hover:border-danger/30 hover:text-danger',
              )}
              title={`只看 ${item.code}`}
            >
              <span className="mono">{item.code}</span>
              <span className="nums">{formatNumber(item.count)}</span>
            </button>
          ))}
        </div>
      ) : null}

      {requests.status === 'error' && requests.data ? (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 border-b border-warn/20 bg-warn-soft px-5 py-3 text-[12px] text-warn">
          <span>更新失败，当前显示上次成功获取的请求日志。</span>
          <Button size="sm" variant="ghost" onClick={requests.reload}>重试</Button>
        </div>
      ) : null}

      {requests.status === 'error' && !requests.data ? (
        <ErrorState title="请求日志加载失败" error={requests.error} onRetry={requests.reload} />
      ) : requests.status === 'loading' && !requests.data ? (
        <div className="space-y-3 p-4">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-8 w-full" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title={filtered ? '没有匹配的请求' : '还没有请求'}
          description={
            filtered
              ? '换个状态、类型、错误码或关键词试试。'
              : '调用 /v1/chat/completions 或 /v1/images/generations 后，请求会显示在这里。'
          }
          action={
            filtered ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setStatus('all');
                  setKind('all');
                  setErrorCode('');
                  setQuery('');
                }}
              >
                清除筛选
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="divide-y divide-line/70 md:hidden">
            {items.map((row) => (
              <RequestCard key={row.id} row={row} open={expanded === String(row.id)} onToggle={onToggle} />
            ))}
          </div>
          <div className="hidden md:block">
            <TableWrap>
              <thead>
                <tr>
                  <Th>时间</Th>
                  <Th>类型</Th>
                  <Th>状态</Th>
                  <Th>耗时</Th>
                  <Th className="hidden lg:table-cell">模型</Th>
                  <Th>错误</Th>
                  <Th className="hidden xl:table-cell">密钥</Th>
                  <Th className="hidden xl:table-cell">重试</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <RequestTableRow key={row.id} row={row} open={expanded === String(row.id)} onToggle={onToggle} />
                ))}
              </tbody>
            </TableWrap>
          </div>
        </>
      )}

      {requests.data ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-surface-2/40 px-5 py-3">
          <p className="nums text-[11.5px] text-faint">
            {total ? `${formatNumber(offset + 1)}–${formatNumber(Math.min(offset + PAGE_SIZE, total))}` : '0'} / {formatNumber(total)} 条
            <span className="ml-1 hidden sm:inline">· 每页 {PAGE_SIZE} 条</span>
          </p>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={offset <= 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              icon={<ChevronLeft className="h-3.5 w-3.5" />}
              aria-label="上一页请求日志"
            >
              上一页
            </Button>
            <span className="nums min-w-10 text-center text-[11.5px] text-muted">{currentPage} / {totalPages}</span>
            <Button
              size="sm"
              variant="secondary"
              disabled={offset + PAGE_SIZE >= total}
              onClick={() => setOffset(offset + PAGE_SIZE)}
              iconRight={<ChevronRight className="h-3.5 w-3.5" />}
              aria-label="下一页请求日志"
            >
              下一页
            </Button>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
