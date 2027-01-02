import { useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Download,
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
  ConfirmDialog,
  ErrorState,
  PageHeader,
  Section,
  Skeleton,
  StatCard,
  EmptyState,
} from '@/components/kit';

const FAILURE_ADVICE: Record<string, string> = {
  db_write:
    '检查数据目录权限与磁盘空间（DATA_DIR），并查看服务端日志中的 SQLITE_BUSY / disk I/O 错误。',
  captcha:
    '检查 CAPTCHA_SOLVER 指向的验证码服务是否已启动并监听 127.0.0.1；或在配置中心放宽 /readyz 的 captcha 检查。',
  upstream:
    '检查上游凭据与网络；使用 SOCKS 时请到代理池批量重测节点，再按需检查配置中心的上游与网络设置。',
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
      <ul className="grid gap-3 lg:grid-cols-2">
        {result.checks.map((check) => (
          <li
            key={check.id}
            className={cn(
              'rounded-lg border px-3.5 py-3',
              check.ok ? 'border-success/15 bg-success-soft/40' : 'border-danger/20 bg-danger-soft',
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
      <span className="min-w-0 break-words text-right text-[12px] text-muted">{children}</span>
    </div>
  );
}

export default function SystemPage() {
  const toast = useToast();
  const system = useAsync((signal) => api.system(signal), [], { refreshMs: 60_000 });
  const models = useAsync((signal) => api.models(signal), []);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<SelfCheckResult | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [sweeping, setSweeping] = useState(false);
  const [sweepResult, setSweepResult] = useState<RetentionSummary | null>(null);
  const [sweepConfirm, setSweepConfirm] = useState(false);

  const data = system.data;

  const runSelfCheck = async () => {
    if (checking) return;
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
      setSweepConfirm(false);
      setSweepResult(result.summary);
      toast[result.ok ? 'success' : 'info']('清理完成');
      system.reload();
    } catch (err) {
      toast.error('清理失败', errorMessage(err));
    } finally {
      setSweeping(false);
    }
  };

  const exportSnapshot = () => {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), system: data, selfCheck: checkResult }, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url; link.download = `duck2api-status-${new Date().toISOString().slice(0, 10)}.json`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('运行快照已导出', '仅包含运行状态，不包含 API 密钥或数据库内容。');
  };

  return (
    <div>
      <PageHeader
        title="系统"
        eyebrow="SYSTEM & HEALTH"
        description="运行状态、健康检查与数据维护，都在一个清晰的工作台。"
        actions={
          <>
            <Button size="sm" onClick={exportSnapshot} disabled={!data} icon={<Download className="h-3.5 w-3.5" />}>导出快照</Button>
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
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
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
            className="mt-5"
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
              <EmptyState icon={CheckCircle2} title="给网关做一次健康检查" description="检查数据库、上游连接、图片目录和静态资源，异常项会附上具体处理建议。" action={<Button
                  size="sm"
                  variant="primary"
                  loading={checking}
                  onClick={() => void runSelfCheck()}
                  icon={<PlayCircle className="h-3.5 w-3.5" />}
                >
                  开始自检
                </Button>} />
            )}
          </Section>

          <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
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

          <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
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
                  onClick={() => setSweepConfirm(true)}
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
              ) : models.status === 'error' && !models.data ? (
                <ErrorState title="模型列表加载失败" error={models.error} onRetry={models.reload} />
              ) : models.data?.items.length === 0 ? (
                <EmptyState icon={Images} title="暂无可用模型" description="服务端尚未返回可用模型。" />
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

          <Section className="mt-5" title="备份与恢复" description="运行快照便于排查问题；完整备份请在服务端保存持久化数据。" actions={<Button size="sm" onClick={exportSnapshot} icon={<Download className="h-3.5 w-3.5" />}>导出运行快照</Button>}>
            <div className="flex items-start gap-3 rounded-xl border border-line bg-surface-2 p-4"><Database className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden /><div><p className="text-[12px] font-medium text-fg">将数据目录纳入你的备份策略</p><p className="mt-1 text-[11.5px] leading-5 text-muted">备份 SQLite 数据库及图片目录，使用 SQLite 在线备份工具或停止服务后复制数据库及其 WAL 文件。导出的 JSON 仅包含运行状态，不是数据库备份，也不包含密钥。</p></div></div>
          </Section>
        </>
      )}
      <ConfirmDialog open={sweepConfirm} onOpenChange={setSweepConfirm} title="立即执行图片留存清理？" description="将按当前留存天数和文件数量策略删除过期图片。此操作不能撤销，请确认已完成必要备份。" confirmLabel="确认清理" loading={sweeping} onConfirm={() => void runSweep()} />
    </div>
  );
}
