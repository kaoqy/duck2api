import { useNavigate, Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  KeyRound,
  RefreshCw,
  Rocket,
  Settings2,
  ShieldCheck,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useAsync, useDocumentTitle } from '@/lib/hooks';
import { setOnboardingDismissed, toAppPath } from '@/lib/onboarding';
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
} from '@/components/kit';

export default function OnboardingPage() {
  useDocumentTitle('快速开始');
  const navigate = useNavigate();
  const toast = useToast();
  const onboarding = useAsync((signal) => api.onboarding(signal), []);
  const state = onboarding.data;

  const done = state?.items.filter((item) => item.done).length ?? 0;
  const total = state?.items.length ?? 0;
  const percent = total === 0 ? 0 : Math.round((done / total) * 100);
  const nextStep = state?.items.find((item) => !item.done);
  const snippet = state ? [...state.items].reverse().find((item) => item.snippet)?.snippet : undefined;

  return (
    <div className="mx-auto max-w-[1280px]">
      <PageHeader
        title="快速开始"
        eyebrow="BUILD SOMETHING GREAT"
        description="从一个简单的连接开始。完成以下配置，让第一条请求顺利出发。"
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              loading={onboarding.refreshing}
              onClick={onboarding.reload}
              icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden />}
            >
              刷新状态
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => navigate('/admin')}
              iconRight={<ArrowRight className="h-3.5 w-3.5" aria-hidden />}
            >
              进入控制台
            </Button>
          </>
        }
      />

      {onboarding.status === 'error' && !state ? (
        <Card>
          <ErrorState title="引导状态加载失败" error={onboarding.error} onRetry={onboarding.reload} />
        </Card>
      ) : !state ? (
        <Card className="p-6 sm:p-8" role="status" aria-label="正在加载引导清单">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="mt-4 h-3 w-full max-w-80" />
          <Skeleton className="mt-6 h-2 w-full" />
          <div className="mt-8 space-y-6">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="flex items-center gap-4">
                <Skeleton className="h-10 w-10 shrink-0 rounded-xl" />
                <Skeleton className="h-4 flex-1" />
              </div>
            ))}
          </div>
        </Card>
      ) : total === 0 ? (
        <Card>
          <EmptyState
            icon={Sparkles}
            title="暂无引导步骤"
            description="服务端没有返回引导清单，可以直接进入控制台开始使用。"
            action={
              <Button size="sm" variant="primary" onClick={() => navigate('/admin')}>
                进入控制台
              </Button>
            }
          />
        </Card>
      ) : (
        <>
          <div className="relative mb-6 overflow-hidden rounded-2xl border border-ink bg-ink px-6 py-7 text-white sm:px-8 lg:flex lg:items-center lg:justify-between lg:gap-10">
            <div className="pointer-events-none absolute -right-16 -top-28 h-72 w-72 rounded-full border border-white/5" aria-hidden />
            <div className="pointer-events-none absolute -right-5 -top-16 h-48 w-48 rounded-full border border-white/5" aria-hidden />
            <div className="relative flex items-start gap-4">
              <span className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-accent-200 sm:flex">
                {state.done ? <CheckCircle2 className="h-6 w-6" aria-hidden /> : <Rocket className="h-6 w-6" aria-hidden />}
              </span>
              <div>
                <p className="text-[10px] font-medium uppercase tracking-[0.18em] text-accent-200">Your gateway journey</p>
                <h2 className="mt-2 text-[22px] font-semibold tracking-tight sm:text-[25px]">
                  {state.done ? '一切就绪，开始创造。' : '几步配置，开启更多可能。'}
                </h2>
                <p className="mt-2 max-w-lg text-[12.5px] leading-6 text-slate-300">
                  {state.done ? '你的网关已完成基础配置，可以开始接入业务了。' : '连接服务、创建密钥，再发送一次请求。我们会陪你完成每一步。'}
                </p>
                {nextStep ? (
                  <button
                    type="button"
                    onClick={() => navigate(toAppPath(nextStep.href))}
                    className="mt-4 inline-flex min-h-8 items-center gap-2 rounded-md text-[12px] font-medium text-accent-200 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-200/60"
                  >
                    继续：{nextStep.label}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </button>
                ) : null}
              </div>
            </div>
            <div className="relative mt-6 w-full shrink-0 border-t border-white/10 pt-5 lg:mt-0 lg:w-[220px] lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
              <div className="mb-3 flex items-end justify-between gap-3">
                <span className="text-[11px] text-slate-300">配置完成度</span>
                <span className="nums text-[30px] font-semibold leading-none tracking-tight">{percent}<span className="ml-0.5 text-[14px] font-normal text-slate-400">%</span></span>
              </div>
              <div role="progressbar" aria-label="初始化配置完成度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`已完成 ${done} / ${total} 步`} className="h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-accent-200 transition-[width] duration-500" style={{ width: `${percent}%` }} />
              </div>
              <p className="mt-3 text-[10.5px] text-slate-400">已完成 {done} 项，共 {total} 项配置</p>
            </div>
          </div>

          {onboarding.status === 'error' ? (
            <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/20 bg-warn-soft px-4 py-3 text-[12px] leading-5 text-warn">
              <p>状态刷新失败，以下显示上次加载的清单。</p>
              <button type="button" onClick={onboarding.reload} className="rounded font-semibold underline underline-offset-4">重新刷新</button>
            </div>
          ) : null}

          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <Section
              title="你的接入清单"
              description="按顺序配置，让每一步都清晰可见。"
              actions={<Badge tone={state.done ? 'green' : 'blue'}>{state.done ? '全部完成' : `${done} / ${total} 已完成`}</Badge>}
            >
              <ol className="space-y-3">
                {state.items.map((step, index) => {
                  const isNext = step.id === nextStep?.id;
                  return (
                    <li
                      key={step.id}
                      aria-current={isNext ? 'step' : undefined}
                      className={cn(
                        'flex flex-col gap-3 rounded-xl border p-4 transition-colors sm:flex-row sm:items-center',
                        isNext ? 'border-accent/30 bg-accent-50/60' : 'border-line bg-surface',
                      )}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3.5">
                        <span
                          className={cn(
                            'nums flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[12px] font-semibold',
                            step.done ? 'bg-success-soft text-success' : isNext ? 'bg-accent text-white shadow-sm' : 'border border-line bg-surface-2 text-muted',
                          )}
                          aria-hidden
                        >
                          {step.done ? <Check className="h-4 w-4" /> : String(index + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0 pt-0.5">
                          <h3 className={cn('text-[13px] font-semibold leading-5', step.done ? 'text-muted' : 'text-fg')}>
                            {step.label}
                          </h3>
                          {step.desc ? <p className="mt-1 text-[11.5px] leading-5 text-muted">{step.desc}</p> : null}
                        </div>
                      </div>
                      {step.done ? (
                        <span className="ml-[50px] inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-success sm:ml-0">
                          <Check className="h-3 w-3" aria-hidden />已完成
                        </span>
                      ) : (
                        <Link
                          to={toAppPath(step.href)}
                          className="ml-[50px] inline-flex min-h-8 shrink-0 items-center gap-1.5 self-start rounded-lg text-[11.5px] font-semibold text-accent underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 sm:ml-0 sm:self-center"
                        >
                          {isNext ? '去配置' : '去完成'}<span className="sr-only">：{step.label}</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ol>
              <p className="mt-5 flex items-start gap-2 text-[10.5px] leading-5 text-muted">
                <RefreshCw className="mt-1 h-3 w-3 shrink-0" aria-hidden />
                清单状态来自服务端，完成操作后点击「刷新状态」更新进度。
              </p>
            </Section>

            <div className="min-w-0 space-y-5">
              {snippet ? (
                <Section
                  title={<span className="flex items-center gap-2"><Terminal className="h-4 w-4 text-accent" aria-hidden />跑通第一条请求</span>}
                  description="复制示例，替换密钥与部署地址后即可调用。"
                >
                  <div className="overflow-hidden rounded-xl border border-ink bg-ink">
                    <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-2">
                      <div className="flex items-center gap-2 text-[10px] font-medium uppercase tracking-[0.13em] text-slate-400">
                        <span className="h-1.5 w-1.5 rounded-full bg-accent-200" aria-hidden />
                        Terminal
                      </div>
                      <CopyButton
                        text={snippet}
                        label="复制示例"
                        className="text-slate-300 hover:bg-white/10 hover:text-white"
                        onCopied={() => toast.success('已复制到剪贴板')}
                      />
                    </div>
                    <pre tabIndex={0} aria-label="API 请求示例" className="mono overflow-x-auto px-4 py-5 text-[11.5px] leading-6 text-slate-200 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-200/70"><code>{snippet}</code></pre>
                  </div>
                  <p className="mt-3 flex items-start gap-2 text-[11px] leading-5 text-muted">
                    <KeyRound className="mt-1 h-3 w-3 shrink-0 text-accent" aria-hidden />
                    <span>将 <code className="mono rounded bg-surface-3 px-1 text-fg">sk-...</code> 替换为刚创建的 API 密钥。</span>
                  </p>
                </Section>
              ) : null}

              <Card className="p-5 sm:p-6">
                <h2 className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                  <Sparkles className="h-4 w-4 text-accent" aria-hidden />
                  开始之前，记住这几件事
                </h2>
                <ul className="mt-5 space-y-4">
                  <li className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-50 text-accent"><KeyRound className="h-3.5 w-3.5" aria-hidden /></span>
                    <div><h3 className="text-[11.5px] font-medium text-fg">密钥只展示一次</h3><p className="mt-1 text-[11.5px] leading-5 text-muted">创建后立即保存，避免在公开环境中分享。</p></div>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-muted"><Settings2 className="h-3.5 w-3.5" aria-hidden /></span>
                    <div><h3 className="text-[11.5px] font-medium text-fg">配置在后台完成</h3><p className="mt-1 text-[11.5px] leading-5 text-muted">服务通过 docker run 启动后，在「配置中心」修改参数，保存即时生效。</p></div>
                  </li>
                  <li className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-3 text-muted"><ShieldCheck className="h-3.5 w-3.5" aria-hidden /></span>
                    <div><h3 className="text-[11.5px] font-medium text-fg">遇到问题，先做自检</h3><p className="mt-1 text-[11.5px] leading-5 text-muted">服务异常时，前往「系统」页运行一键自检。</p></div>
                  </li>
                </ul>
              </Card>

              <div className={cn('flex items-start gap-3 rounded-xl border px-4 py-3.5 text-[11.5px] leading-5', state.done ? 'border-success/20 bg-success-soft text-success' : 'border-line bg-surface text-muted')}>
                <CheckCircle2 className={cn('mt-0.5 h-4 w-4 shrink-0', !state.done && 'text-accent')} aria-hidden />
                <span>{state.done ? '引导已全部完成，可以开始接入业务了。' : '全部完成后，概览页的快速开始卡片会自动收起。'}</span>
              </div>

              <div className="flex justify-center">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setOnboardingDismissed(false);
                    toast.success('已重新显示快速开始', '回到概览页即可看到');
                  }}
                >
                  在概览页重新显示快速开始
                </Button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
