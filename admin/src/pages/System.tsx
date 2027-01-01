import { useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  FolderOpen,
  HardDrive,
  Images,
  Network,
  PlayCircle,
  RefreshCw,
  Server,
  XCircle,
} from 'lucide-react';
import {
  api,
  errorMessage,
  type RetentionSummary,
  type SelfCheckItem,
  type SelfCheckResult,
} from '@/lib/api';
import { cn } from '@/lib/cn';
import {
  formatBytes,
  formatDateTime,
  formatDuration,
  formatNumber,
} from '@/lib/format';
import { useAsync } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  ErrorState,
  PageHeader,
  Section,
  Skeleton,
  StatCard,
} from '@/components/kit';

const FAILURE_ADVICE: Record<string, string> = {
  db_write:
    '检查数据目录权限与磁盘空间（DATA_DIR），并查看服务端日志中的 SQLITE_BUSY / disk I/O 错误。',
  captcha:
    '检查 CAPTCHA_SOLVER 指向的验证码服务是否已启动并监听 127.0.0.1；或在配置中心放宽 /readyz 的 captcha 检查。',
  upstream:
    '检查上游凭据与网络；socks 模式请到代理池页批量重测节点，或在配置中心调整 pool.size 与分流策略。',
  output_dir:
    '检查 OUTPUT_DIR 的挂载与写入权限（Docker volume 映射），确认容器内用户可写。',
  admin_bundle:
    '重新构建前端（npm --prefix admin run build），确认 admin/dist/index.html 存在且可读。',
};

function adviceFor(check: SelfCheckItem): string {
  return FAILURE_ADVICE[check.id] ?? '查看服务端日志定位具体原因后重试。';
}

function SelfCheckList({ result }: { result: SelfCheckResult }) {
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]">
        <Badge tone={result.ok ? 'green' : 'red'}>{result.ok ? '全部通过' : '存在失败项'}</Badge>
        <span className="text-faint">检查时间 {formatDateTime(result.checkedAt)}</span>
      </div>
      <ul className="space-y-2">
        {result.checks.map((check) => (
          <li
            key={check.id}
            className={cn(
              'rounded-lg border px-3.5 py-3',
              check.ok ? 'border-line bg-surface-2' : 'border-danger/20 bg-danger-soft',
            )}
          >
            <div className="flex items-start gap-2.5">
              {check.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-2">
                  <p className="text-[12.5px] font-medium text-fg">{check.label}</p>
                  <span className="mono text-[10.5px] text-faint">{check.id}</span>
                  {typeof check.ms === 'number' ? (
                    <span className="nums ml-auto text-[10.5px] text-faint">{check.ms} ms</span>
                  ) : null}
                </div>
                <p className={cn('mt-1 break-words text-[11.5px] leading-5', check.ok ? 'text-muted' : 'text-danger')}>
                  {check.detail}
                </p>
                {!check.ok ? (
                  <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-5 text-warn">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    下一步：{adviceFor(check)}
                  </p>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line/70 py-2.5 last:border-b-0">
      <span className="shrink-0 text-[12px] text-faint">{label}</span>
      <span className="min-w-0 truncate text-right text-[12px] text-muted">{children}</span>
    </div>
  );
}

export default function SystemPage() {
  const toast = useToast();
  const system = useAsync((signal) => api.system(signal), [], { refreshMs: 30_000 });
  const models = useAsync((signal) => api.models(signal), []);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<SelfCheckResult | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [sweeping, setSweeping] = useState(false);
  const [sweepResult, setSweepResult] = useState<RetentionSummary | null>(null);

  const data = system.data;

  const runSelfCheck = async () => {
    setChecking(true);
    setCheckError(null);
    try {
      const result = await api.selfcheck();
      setCheckResult(result);
      if (result.ok) {
        toast.success('自检通过', `${result.checks.length} 项检查全部正常`);
      } else {
        const failed = result.checks.filter((check) => !check.ok).length;
        toast.error(`自检发现 ${failed} 项异常`, '展开对应项查看下一步建议');
      }
    } catch (err) {
      setCheckError(errorMessage(err));
      toast.error('自检失败', errorMessage(err));
    } finally {
      setChecking(false);
    }
  };

  const runSweep = async () => {
    if (sweeping) return;
    setSweeping(true);
    try {
      const result = await api.retentionSweep();
      setSweepResult(result.summary);
      toast[result.ok ? 'success' : 'info']('清理完成');
      system.reload();
    } catch (err) {
      toast.error('清理失败', errorMessage(err));
    } finally {
      setSweeping(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="系统"
        description="运行时信息与一键自检；失败项会给出下一步处理建议。"
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              loading={system.refreshing}
              onClick={system.reload}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              刷新
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={checking}
              onClick={() => void runSelfCheck()}
              icon={<PlayCircle className="h-3.5 w-3.5" />}
            >
              一键自检
            </Button>
          </>
        }
      />

      {system.status === 'error' && !data ? (
        <Card>
          <ErrorState title="系统信息加载失败" error={system.error} onRetry={system.reload} />
        </Card>
      ) : !data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <Card key={index} className="p-4">
                <Skeleton className="h-3 w-16" />
                <Skeleton className="mt-3 h-7 w-24" />
              </Card>
            ))}
          </div>
          <Card className="p-5">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="mt-4 h-24 w-full" />
          </Card>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <StatCard
              icon={Cpu}
              label="版本"
              value={`v${String(data.version || '').replace(/^v/, '')}`}
              hint={<span className="mono">{data.nodeVersion}</span>}
            />
            <StatCard
              icon={Clock}
              label="运行时长"
              value={formatDuration(data.uptimeMs)}
              hint={data.startedAt ? `启动于 ${formatDateTime(data.startedAt)}` : undefined}
            />
            <StatCard
              icon={Server}
              label="进程"
              value={`PID ${data.pid}`}
              hint={`${data.workers} worker · ${data.platform}`}
            />
            <StatCard
              icon={HardDrive}
              label="内存"
              value={formatBytes(data.memory?.rssBytes)}
              hint={`堆 ${formatBytes(data.memory?.heapUsedBytes)}`}
            />
          </div>

          <Section
            className="mt-4"
            title="一键自检"
            description="检查数据库写入、验证码服务、上游出口、图片目录与后台静态资源。"
            actions={
              <Button
                size="sm"
                variant="secondary"
                loading={checking}
                onClick={() => void runSelfCheck()}
                icon={<PlayCircle className="h-3.5 w-3.5" />}
              >
                重新检查
              </Button>
            }
          >
            {checkResult ? (
              <SelfCheckList result={checkResult} />
            ) : checkError ? (
              <ErrorState title="自检失败" error={checkError} onRetry={() => void runSelfCheck()} />
            ) : (
              <div className="rounded-lg border border-line bg-surface-2 px-4 py-5 text-center">
                <p className="text-[12.5px] text-muted">还没有运行过自检。</p>
                <Button
                  className="mt-3"
                  size="sm"
                  variant="primary"
                  loading={checking}
                  onClick={() => void runSelfCheck()}
                  icon={<PlayCircle className="h-3.5 w-3.5" />}
                >
                  开始自检
                </Button>
              </div>
            )}
          </Section>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Section
              title={
                <span className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-faint" aria-hidden />
                  数据与路径
                </span>
              }
            >
              <div className="mb-3 grid grid-cols-2 gap-3 rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-[12px]">
                <div>
                  <p className="text-[11px] text-faint">数据库</p>
                  <p className="nums mt-0.5 text-fg">{formatBytes(data.db?.sizeBytes)}</p>
                </div>
                <div>
                  <p className="text-[11px] text-faint">WAL</p>
                  <p className="nums mt-0.5 text-fg">{formatBytes(data.db?.walBytes)}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 text-[12px]">
                <span className="text-faint">可写</span>
                {data.db?.writable ? <Badge tone="green">是</Badge> : <Badge tone="red">否</Badge>}
                <span className="ml-2 text-faint">迁移</span>
                <span className="nums text-fg">{data.db?.migrations ?? '—'}</span>
              </div>
              <div className="mt-3">
                {[
                  ['数据目录', data.paths?.dataDir],
                  ['数据库文件', data.paths?.dbFile],
                  ['图片目录', data.paths?.outputDir],
                  ['后台静态资源', data.paths?.adminDist],
                ].map(([label, value]) => (
                  <div
                    key={String(label)}
                    className="flex items-center justify-between gap-2 border-b border-line/70 py-2.5 last:border-b-0"
                  >
                    <span className="shrink-0 text-[12px] text-faint">{label}</span>
                    <div className="flex min-w-0 items-center gap-1">
                      <span className="mono truncate text-[11.5px] text-muted" title={value}>
                        {value || '—'}
                      </span>
                      {value ? <CopyButton text={value} iconOnly /> : null}
                    </div>
                  </div>
                ))}
              </div>
            </Section>

            <Section
              title={
                <span className="flex items-center gap-2">
                  <Network className="h-4 w-4 text-faint" aria-hidden />
                  上游与验证码
                </span>
              }
            >
              <div className="space-y-1">
                <InfoRow label="上游模式">
                  <Badge tone={data.upstream?.mode === 'socks' ? 'green' : 'amber'}>
                    {data.upstream?.mode ?? '—'}
                  </Badge>
                </InfoRow>
                <InfoRow label="代理节点">
                  <span className="nums">
                    {formatNumber(data.upstream?.proxies?.alive)} / {formatNumber(data.upstream?.proxies?.total)}
                  </span>
                  <span className="ml-1 text-faint">存活</span>
                </InfoRow>
                <InfoRow label="默认模型">
                  <span className="mono">{data.upstream?.defaultModel ?? '—'}</span>
                </InfoRow>
                <InfoRow label="验证码服务">
                  {data.captcha?.ok ? (
                    <Badge tone="green">可达</Badge>
                  ) : (
                    <Badge tone="red">不可用</Badge>
                  )}
                  {data.captcha?.latencyMs != null ? (
                    <span className="nums ml-2">{data.captcha.latencyMs} ms</span>
                  ) : null}
                </InfoRow>
              </div>
              <p className="mono mt-3 break-all text-[11px] leading-4 text-faint">
                {data.captcha?.url ?? '—'}
              </p>
              {data.captcha?.error ? (
                <p className="mt-2 rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-[11.5px] leading-4 text-danger">
                  {data.captcha.error}
                </p>
              ) : null}
            </Section>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Section
              title={
                <span className="flex items-center gap-2">
                  <Images className="h-4 w-4 text-faint" aria-hidden />
                  图片与留存
                </span>
              }
            >
              <div className="space-y-1">
                <InfoRow label="本地图片">
                  <span className="nums">{formatNumber(data.output?.files)}</span> 个 ·{' '}
                  <span className="nums">{formatBytes(data.output?.bytes)}</span>
                </InfoRow>
                <InfoRow label="留存天数">
                  {data.output?.retention?.days ? `${data.output.retention.days} 天` : '永久'}
                </InfoRow>
                <InfoRow label="最多保留">
                  {data.output?.retention?.maxFiles ? formatNumber(data.output.retention.maxFiles) : '不限'}
                </InfoRow>
                <InfoRow label="公开访问">
                  {data.output?.retention?.publicUrls === false ? (
                    <Badge tone="amber">需 API Key</Badge>
                  ) : (
                    <Badge tone="green">免鉴权</Badge>
                  )}
                </InfoRow>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  loading={sweeping}
                  onClick={() => void runSweep()}
                  icon={<FolderOpen className="h-3.5 w-3.5" />}
                >
                  {sweeping ? '清理中…' : '立即清理'}
                </Button>
                {sweepResult ? (
                  <p className="text-[11.5px] leading-4 text-muted">
                    {sweepResult.skipped
                      ? sweepResult.skipped
                      : `扫描 ${sweepResult.scanned ?? 0} 个，删除 ${(sweepResult.deletedByAge ?? 0) + (sweepResult.deletedByCount ?? 0)} 个，释放 ${formatBytes(sweepResult.bytesFreed ?? 0)}`}
                  </p>
                ) : null}
              </div>
            </Section>

            <Section
              title="模型"
              description="当前对外暴露的模型列表（/v1/models）"
              actions={<Badge>{models.data?.items.length ?? 0} 个</Badge>}
            >
              {models.status === 'loading' && !models.data ? (
                <div className="space-y-2">
                  {Array.from({ length: 4 }).map((_, index) => (
                    <Skeleton key={index} className="h-7 w-full" />
                  ))}
                </div>
              ) : (
                <ul className="space-y-2">
                  {(models.data?.items ?? []).map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2 text-[12px]"
                    >
                      <span className="mono truncate text-fg">{item.id}</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {item.kind === 'image' ? (
                          <Badge tone="blue">图片</Badge>
                        ) : (
                          <Badge>对话</Badge>
                        )}
                        {item.imageGeneration ? <Badge tone="green">可生图</Badge> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        </>
      )}
    </div>
  );
}
