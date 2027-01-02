import { memo, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Check,
  Clock,
  Image as ImageIcon,
  MessageSquare,
  Network,
  RefreshCw,
  Rocket,
  Server,
  X,
  Zap,
} from 'lucide-react';
import { api, type RequestRow, type SeriesPoint } from '@/lib/api';
import { cn } from '@/lib/cn';
import {
  formatCompact,
  formatMs,
  formatNumber,
  formatPercent,
  formatTime,
  formatWindow,
  toPercent,
} from '@/lib/format';
import { useAsync } from '@/lib/hooks';
import { isOnboardingDismissed, setOnboardingDismissed, toAppPath } from '@/lib/onboarding';
import { useToast } from '@/lib/toast';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  ErrorState,
  PageHeader,
  Section,
  Skeleton,
  StatCard,
  Tabs,
  Td,
  TableWrap,
  Th,
} from '@/components/kit';

const WINDOWS = [
  { id: '1h', label: '1 小时' },
  { id: '24h', label: '24 小时' },
  { id: '7d', label: '7 天' },
  { id: '30d', label: '30 天' },
] as const;

type WindowKey = (typeof WINDOWS)[number]['id'];

function formatAxis(t: number, windowKey: WindowKey): string {
  const date = new Date(t);
  const pad = (value: number) => String(value).padStart(2, '0');
  if (windowKey === '7d' || windowKey === '30d') {
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const TrafficBars = memo(function TrafficBars({
  series,
  windowKey,
}: {
  series: SeriesPoint[];
  windowKey: WindowKey;
}) {
  const width = 720;
  const height = 170;
  const left = 40;
  const right = 12;
  const top = 12;
  const bottom = 26;
  const plotW = width - left - right;
  const plotH = height - top - bottom;
  const points = series.slice(-48);
  const maxValue = Math.max(1, ...points.map((point) => point.requests));
  const barSlot = plotW / Math.max(1, points.length);
  const barWidth = Math.max(2, Math.min(18, barSlot * 0.68));

  if (points.length === 0 || points.every((point) => point.requests === 0)) {
    return (
      <div className="flex h-[220px] items-center justify-center text-[12.5px] text-faint">
        当前统计窗口内还没有请求
      </div>
    );
  }

  const tickCount = Math.min(5, points.length);
  const tickIndexes = new Set<number>();
  for (let i = 0; i < tickCount; i += 1) {
    tickIndexes.add(Math.round((i * (points.length - 1)) / Math.max(1, tickCount - 1)));
  }

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-auto w-full"
      role="img"
      aria-label="请求量趋势"
    >
      {[0, 0.5, 1].map((ratio) => {
        const y = top + plotH * (1 - ratio);
        return (
          <g key={ratio}>
            <line x1={left} x2={width - right} y1={y} y2={y} stroke="var(--chart-line)" strokeWidth="1" strokeDasharray="3 4" />
            <text x={left - 8} y={y + 3} textAnchor="end" fontSize="10" fill="var(--chart-muted)">
              {Math.round(maxValue * ratio)}
            </text>
          </g>
        );
      })}

      {points.map((point, index) => {
        const total = Math.max(0, point.requests);
        const errors = Math.min(total, Math.max(0, point.errors));
        const success = total - errors;
        const x = left + index * barSlot + (barSlot - barWidth) / 2;
        const totalHeight = (total / maxValue) * plotH;
        const successHeight = (success / maxValue) * plotH;
        const baseY = top + plotH;
        return (
          <g key={`${point.t}-${index}`}>
            <title>
              {formatAxis(point.t, windowKey)} · 请求 {formatNumber(total)} · 失败 {formatNumber(errors)}
            </title>
            {success > 0 ? (
              <rect
                x={x}
                y={baseY - successHeight}
                width={barWidth}
                height={Math.max(1, successHeight)}
                rx={3}
                fill="var(--brand)"
                opacity="0.85"
              />
            ) : null}
            {errors > 0 ? (
              <rect
                x={x}
                y={baseY - totalHeight}
                width={barWidth}
                height={Math.max(1, (errors / maxValue) * plotH)}
                rx={2}
                fill="#c63f46"
                opacity="0.85"
              />
            ) : null}
          </g>
        );
      })}

      {points.map((point, index) => {
        if (!tickIndexes.has(index)) return null;
        const x = left + index * barSlot + barSlot / 2;
        return (
          <text
            key={`tick-${point.t}-${index}`}
            x={x}
            y={height - 8}
            textAnchor="middle"
            fontSize="10"
            fill="var(--chart-muted)"
          >
            {formatAxis(point.t, windowKey)}
          </text>
        );
      })}
    </svg>
  );
});

function statusTone(status: number): 'green' | 'amber' | 'red' | 'gray' {
  if (status >= 200 && status < 300) return 'green';
  if (status === 429) return 'amber';
  if (status >= 400) return 'red';
  return 'gray';
}

const RequestRowItem = memo(function RequestRowItem({ row }: { row: RequestRow }) {
  return (
    <tr className="border-b border-line/70 last:border-b-0">
      <Td className="whitespace-nowrap text-muted">{formatTime(row.ts)}</Td>
      <Td>
        <Badge tone={row.kind === 'image' ? 'blue' : 'gray'}>
          {row.kind === 'image' ? '图片' : row.kind === 'chat' ? '对话' : '其它'}
        </Badge>
      </Td>
      <Td className="hidden sm:table-cell">
        <span className="mono text-[11.5px] text-muted">{row.path}</span>
      </Td>
      <Td>
        <Badge tone={statusTone(row.status)}>{row.status}</Badge>
        {row.error_code ? (
          <span className="mono mt-1 block max-w-[160px] truncate text-[10.5px] text-danger" title={row.err_msg || row.error_code}>
            {row.error_code}
          </span>
        ) : null}
      </Td>
      <Td className="nums whitespace-nowrap">{formatMs(row.total_ms)}</Td>
      <Td className="hidden truncate text-muted md:table-cell">
        {row.key_name || (row.key_id ? `#${row.key_id}` : '—')}
      </Td>
    </tr>
  );
});

function QueueBar({
  label,
  active,
  waiting,
  max,
}: {
  label: string;
  active: number;
  waiting: number;
  max: number;
}) {
  const ratio = max > 0 ? Math.min(1, active / max) : 0;
  return (
    <div>
      <div className="flex items-center justify-between text-[12px]">
        <span className="flex items-center gap-1.5 text-muted">
          {label === '对话' ? (
            <MessageSquare className="h-3.5 w-3.5" aria-hidden />
          ) : label === '图片' ? (
            <ImageIcon className="h-3.5 w-3.5" aria-hidden />
          ) : <Server className="h-3.5 w-3.5" aria-hidden />}
          {label}
        </span>
        <span className="nums text-fg">
          {formatNumber(active)}
          <span className="text-faint"> / {formatNumber(max)}</span>
          {waiting > 0 ? <span className="ml-1.5 text-warn">排队 {formatNumber(waiting)}</span> : null}
        </span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3" role="meter" aria-label={`${label}使用率`} aria-valuemin={0} aria-valuemax={max} aria-valuenow={active}>
        <div
          className={cn(
            'h-full rounded-full transition-[width]',
            ratio >= 1 ? 'bg-danger' : ratio >= 0.8 ? 'bg-warn' : 'bg-accent',
          )}
          style={{ width: `${Math.max(ratio > 0 ? 2 : 0, ratio * 100)}%` }}
        />
      </div>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div>
      <Skeleton className="h-7 w-32" />
      <Skeleton className="mt-2 h-4 w-72" />
      <div className="mt-6 grid grid-cols-2 gap-4 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="card p-4">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="mt-3 h-7 w-24" />
            <Skeleton className="mt-2 h-3 w-20" />
          </div>
        ))}
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="card p-5 xl:col-span-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="mt-4 h-44 w-full" />
        </div>
        <div className="card p-5">
          <Skeleton className="h-4 w-24" />
          <div className="mt-4 space-y-4">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-8 w-full" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const toast = useToast();
  const [windowKey, setWindowKey] = useState<WindowKey>('24h');
  const [onboardingHidden, setOnboardingHidden] = useState(() => isOnboardingDismissed());
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);

  const stats = useAsync((signal) => api.stats(windowKey, signal), [windowKey], {
    refreshMs: 30_000,
  });
  const requests = useAsync((signal) => api.requests({ limit: 8 }, signal), [], {
    refreshMs: 30_000,
  });
  const system = useAsync((signal) => api.system(signal), [], { refreshMs: 60_000 });
  const onboarding = useAsync((signal) => api.onboarding(signal), [], { refreshMs: 60_000, enabled: !onboardingHidden });

  useEffect(() => {
    if (stats.data) setLastUpdated(Date.now());
  }, [stats.data]);

  const refreshing = stats.refreshing || requests.refreshing || system.refreshing;
  const data = stats.data;
  const state = onboarding.data;

  const failures = useMemo(() => {
    if (!data) return 0;
    const successRate = toPercent(data.successRate) / 100;
    return Math.max(0, data.requests - Math.round(data.requests * successRate));
  }, [data]);

  const dismissOnboarding = () => {
    setOnboardingDismissed(true);
    setOnboardingHidden(true);
  };

  const refresh = () => {
    stats.reload();
    requests.reload();
    system.reload();
    onboarding.reload();
    toast.info('正在刷新数据');
  };

  if (stats.status === 'error' && !data) {
    return (
      <div>
        <PageHeader title="概览" description="服务运行状态与最近请求。" />
        <Card>
          <ErrorState title="统计数据加载失败" error={stats.error} onRetry={stats.reload} />
        </Card>
      </div>
    );
  }

  if (stats.status === 'loading' && !data) {
    return <DashboardSkeleton />;
  }

  return (
    <div>
      <PageHeader
        title="概览"
        eyebrow="SERVICE OVERVIEW"
        description="从一次请求到每一张图片，掌握网关的运行脉搏。"
        actions={
          <>
            {lastUpdated ? (
              <span className="hidden text-[11.5px] text-faint sm:inline">
                更新于 {formatTime(lastUpdated)}
              </span>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              loading={refreshing}
              onClick={refresh}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              刷新
            </Button>
          </>
        }
      />

      <div className="relative mb-5 flex flex-col justify-between gap-4 overflow-hidden rounded-2xl border border-accent/10 bg-accent-50 px-5 py-5 sm:flex-row sm:items-center sm:px-6">
        <div className="relative z-10 flex items-center gap-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/10 bg-surface/80 text-accent shadow-card"><Activity className="h-5 w-5" aria-hidden /></span>
          <div><p className="text-[14px] font-semibold text-fg">你的 AI 网关，一目了然。</p><p className="mt-1 text-[11.5px] leading-5 text-muted">兼容 OpenAI 接口 · 对话与图片统一接入 · 数据每 30 秒更新</p></div>
        </div>
        <div className="relative z-10 flex items-center gap-2 self-start rounded-lg border border-accent/10 bg-surface/80 py-1.5 pl-3 pr-1.5"><span className="mono text-[11px] text-accent">{window.location.host}/v1</span><CopyButton text={`${window.location.origin}/v1`} iconOnly label="复制 API 接入地址" /></div>
        <div className="workspace-grid pointer-events-none absolute inset-y-0 right-0 w-1/3 opacity-50" aria-hidden />
      </div>

      {state && !state.done && !onboardingHidden ? (
        <Section
          className="mb-5"
          title={
            <span className="flex items-center gap-2">
              <Rocket className="h-4 w-4 text-accent" aria-hidden />
              快速开始
              <Badge tone="blue">
                {state.items.filter((item) => item.done).length}/{state.items.length}
              </Badge>
            </span>
          }
          description="按步骤完成接入，或直接查看完整引导。"
          actions={
            <button
              type="button"
              onClick={dismissOnboarding}
              aria-label="关闭快速开始"
              className="rounded-md p-1 text-faint transition-colors hover:bg-surface-3 hover:text-fg"
            >
              <X className="h-4 w-4" />
            </button>
          }
        >
          <ul className="grid gap-2 md:grid-cols-2">
            {state.items.map((step, index) => (
              <li
                key={step.id}
                className="flex items-center gap-3 rounded-lg border border-line bg-surface-2/40 px-3 py-3"
              >
                <span
                  className={cn(
                    'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold',
                    step.done
                      ? 'border-success bg-success text-white'
                      : 'border-line bg-surface-2 text-faint',
                  )}
                >
                  {step.done ? <Check className="h-3 w-3" /> : index + 1}
                </span>
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate text-[12.5px]',
                    step.done ? 'text-muted line-through' : 'text-fg',
                  )}
                >
                  {step.label}
                </span>
                {step.done ? (
                  <Badge tone="green">已完成</Badge>
                ) : (
                  <Link
                    to={toAppPath(step.href)}
                    className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-accent hover:underline"
                  >
                    去完成
                    <ArrowRight className="h-3 w-3" aria-hidden />
                  </Link>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-end">
            <Link
              to="/admin/onboarding"
              className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg"
            >
              查看完整引导
              <ArrowRight className="h-3 w-3" aria-hidden />
            </Link>
          </div>
        </Section>
      ) : null}

      {data ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            <StatCard
              icon={Activity}
              label={`请求总数 · ${formatWindow(windowKey)}`}
              value={formatNumber(data.requests)}
              hint={`对话 ${formatNumber(data.chatCount)} · 图片 ${formatNumber(data.imageCount)}`}
            />
            <StatCard
              icon={Zap}
              label="成功率"
              value={formatPercent(data.successRate)}
              hint={`失败 ${formatNumber(failures)} 次`}
            />
            <StatCard
              icon={Clock}
              label="延迟 P95"
              value={formatMs(data.p95Ms)}
              hint={`P50 ${formatMs(data.p50Ms)} · 队列 P95 ${formatMs(data.queueP95Ms)}`}
            />
            <StatCard
              icon={Server}
              label="当前排队"
              value={
                <>
                  {formatNumber(data.queueDepth)}
                  <span className="text-[14px] font-normal text-faint">
                    {' '}
                    / {formatNumber(data.queueMax)}
                  </span>
                </>
              }
              hint={`在飞 ${formatNumber(data.inflight)} 个请求`}
            />
          </div>

          <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-3">
            <Section
              className="xl:col-span-2"
              title="请求趋势"
              description={`最近 ${formatWindow(windowKey)} 的请求量与失败量`}
              actions={
                <Tabs
                  items={WINDOWS.map((item) => ({ id: item.id, label: item.label }))}
                  value={windowKey}
                  onChange={(value) => setWindowKey(value as WindowKey)}
                />
              }
            >
              <div className="mb-3 flex flex-wrap items-center gap-4 text-[11.5px] text-muted">
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-accent" aria-hidden />
                  成功请求
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-sm bg-danger" aria-hidden />
                  失败请求
                </span>
              </div>
              <TrafficBars series={data.series} windowKey={windowKey} />
            </Section>

            <Section title="实时容量" description="当前并发与上游出口水位">
              <div className="space-y-5">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-1.5 text-[12px] text-muted">
                    <Network className="h-3.5 w-3.5" aria-hidden />
                    上游模式
                  </span>
                  <div className="flex items-center gap-2">
                    {system.data?.upstream?.proxies ? (
                      <span className="nums text-[11.5px] text-faint">
                        {formatNumber(system.data.upstream.proxies.alive)} /{' '}
                        {formatNumber(system.data.upstream.proxies.total)} 可用
                      </span>
                    ) : null}
                    <Badge tone={system.data?.upstream?.mode === 'socks' ? 'green' : 'amber'}>
                      {system.data?.upstream?.mode ?? '—'}
                    </Badge>
                  </div>
                </div>

                <QueueBar
                  label="对话"
                  active={data.lanes.chat.active}
                  waiting={data.lanes.chat.waiting}
                  max={data.lanes.chat.max}
                />
                <QueueBar
                  label="图片"
                  active={data.lanes.image.active}
                  waiting={data.lanes.image.waiting}
                  max={data.lanes.image.max}
                />

                <div className="border-t border-line pt-3">
                  <QueueBar
                    label="队列"
                    active={data.queueDepth}
                    waiting={0}
                    max={Math.max(1, data.queueMax)}
                  />
                </div>

                <div className="border-t border-line pt-3 text-[11.5px] text-muted">
                  估算消耗 token <span className="nums text-fg">{formatCompact(data.tokensEst.value)}</span>
                  {data.tokensEst.estimated ? '（估算）' : ''}
                </div>
              </div>
            </Section>
          </div>

          <Section
            className="mt-5 overflow-hidden"
            title="最近请求"
            description="最新 8 条请求记录"
            actions={
              <Link
                to="/admin/logs"
                className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg"
              >
                查看全部日志
                <ArrowRight className="h-3 w-3" aria-hidden />
              </Link>
            }
            bodyClassName="p-0"
          >
            {requests.status === 'error' && !requests.data ? (
              <ErrorState title="最近请求加载失败" error={requests.error} onRetry={requests.reload} />
            ) : requests.data && requests.data.items.length === 0 ? (
              <EmptyState
                icon={Clock}
                title="还没有请求"
                description="创建 API 密钥并调用 /v1/chat/completions 或 /v1/images/generations 后，请求会显示在这里。"
              />
            ) : (
              <>
                <div className="divide-y divide-line/70 md:hidden">
                  {(requests.data?.items ?? []).map((row) => (
                    <div key={row.id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <Badge tone={row.kind === 'image' ? 'blue' : 'gray'}>
                            {row.kind === 'image' ? '图片' : row.kind === 'chat' ? '对话' : '其它'}
                          </Badge>
                          <span className="text-[11px] text-faint">{formatTime(row.ts)}</span>
                        </div>
                        <p className="mono mt-1 truncate text-[11px] text-muted">{row.path}</p>
                        {row.error_code ? (
                          <p className="mono mt-0.5 truncate text-[10.5px] text-danger" title={row.err_msg || row.error_code}>
                            {row.error_code}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Badge tone={statusTone(row.status)}>{row.status}</Badge>
                        <span className="nums text-[11px] text-muted">{formatMs(row.total_ms)}</span>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="hidden md:block">
                  <TableWrap>
                    <thead>
                      <tr>
                        <Th>时间</Th>
                        <Th>类型</Th>
                        <Th className="hidden sm:table-cell">路径</Th>
                        <Th>状态</Th>
                        <Th>耗时</Th>
                        <Th className="hidden md:table-cell">密钥</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {(requests.data?.items ?? []).map((row) => (
                        <RequestRowItem key={row.id} row={row} />
                      ))}
                    </tbody>
                  </TableWrap>
                </div>
              </>
            )}
          </Section>
        </>
      ) : null}

      {data && system.data && system.data.upstream?.mode !== 'socks' && (
        <p className="mt-4 flex items-center gap-1.5 text-[11.5px] text-faint">
          <Network className="h-3.5 w-3.5" aria-hidden />
          当前未使用 SOCKS 代理，可在「代理池」新增节点，或在「配置中心」配置代理订阅。
        </p>
      )}
    </div>
  );
}
