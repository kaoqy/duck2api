import { useNavigate, Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  RefreshCw,
  Rocket,
  Sparkles,
} from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useAsync } from '@/lib/hooks';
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
    <div>
      <PageHeader
        title="快速开始"
        description="从服务启动到跑通第一条请求：按顺序完成下面的步骤。"
        actions={
          <>
            <Button
              size="sm"
              variant="secondary"
              loading={onboarding.refreshing}
              onClick={onboarding.reload}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              刷新状态
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => navigate('/admin')}
              iconRight={<ArrowRight className="h-3.5 w-3.5" />}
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
        <Card className="p-6">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="mt-3 h-3 w-80" />
          <div className="mt-6 space-y-4">
            {Array.from({ length: 5 }).map((_, index) => (
              <div key={index} className="flex items-center gap-3">
                <Skeleton className="h-6 w-6 rounded-full" />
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
          <Section
            title={
              <span className="flex items-center gap-2">
                <Rocket className="h-4 w-4 text-accent" aria-hidden />
                初始化清单
              </span>
            }
            description={`已完成 ${done} / ${total} 步`}
            actions={
              <Badge tone={state.done ? 'green' : 'blue'}>
                {state.done ? '全部完成' : `${percent}%`}
              </Badge>
            }
          >
            <div className="mb-5 h-1.5 overflow-hidden rounded-full bg-surface-3">
              <div
                className="h-full rounded-full bg-accent transition-[width]"
                style={{ width: `${percent}%` }}
              />
            </div>
            <ol className="space-y-2">
              {state.items.map((step, index) => (
                <li
                  key={step.id}
                  className={cn(
                    'flex flex-col gap-2 rounded-lg border px-3.5 py-3 sm:flex-row sm:items-center',
                    step.done ? 'border-line bg-surface-2' : 'border-line',
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span
                      className={cn(
                        'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold',
                        step.done
                          ? 'border-success bg-success text-white'
                          : 'border-line bg-surface-2 text-faint',
                      )}
                      aria-hidden
                    >
                      {step.done ? <Check className="h-3 w-3" /> : index + 1}
                    </span>
                    <div className="min-w-0">
                      <p className={cn('text-[13px] font-medium', step.done ? 'text-muted' : 'text-fg')}>
                        {step.label}
                      </p>
                      {step.desc ? (
                        <p className="mt-0.5 text-[11.5px] leading-5 text-muted">{step.desc}</p>
                      ) : null}
                    </div>
                  </div>
                  {step.done ? (
                    <Badge tone="green" className="shrink-0">
                      已完成
                    </Badge>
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
            </ol>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-faint">
              <span>清单状态由服务端返回；完成操作后点「刷新状态」。</span>
              {nextStep ? (
                <button
                  type="button"
                  onClick={() => navigate(toAppPath(nextStep.href))}
                  className="text-muted hover:text-fg"
                >
                  下一步：{nextStep.label}
                </button>
              ) : null}
            </div>
          </Section>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
            {snippet ? (
              <Section title="跑通第一条请求" description="将 sk-... 替换为刚创建的密钥，按实际部署地址调用。">
                <div className="relative">
                  <pre className="mono overflow-x-auto rounded-lg border border-line bg-surface-2 p-3 pr-12 text-[11.5px] leading-5 text-muted">
                    {snippet}
                  </pre>
                  <div className="absolute right-2 top-2">
                    <CopyButton
                      text={snippet}
                      iconOnly
                      onCopied={() => toast.success('已复制到剪贴板')}
                    />
                  </div>
                </div>
              </Section>
            ) : (
              <div />
            )}

            <div className="space-y-4">
              <Card className="p-4">
                <h3 className="flex items-center gap-2 text-[13px] font-semibold text-fg">
                  <Sparkles className="h-4 w-4 text-faint" aria-hidden />
                  说明
                </h3>
                <ul className="mt-3 space-y-2 text-[12px] leading-5 text-muted">
                  <li>· 服务只需 docker run 启动，其余配置都在后台完成。</li>
                  <li>· API 密钥明文只显示一次，创建后请立即保存。</li>
                  <li>· 运行参数在「配置中心」修改，保存即时生效。</li>
                  <li>· 服务异常时到「系统」页做一次一键自检。</li>
                </ul>
              </Card>

              {state.done ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-success/20 bg-success-soft px-3.5 py-3 text-[12px] leading-5 text-success">
                  <CheckCircle2 className="mt-px h-4 w-4 shrink-0" aria-hidden />
                  <span>引导已全部完成，可以开始接入业务了。</span>
                </div>
              ) : (
                <div className="flex items-start gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-3 text-[12px] leading-5 text-muted">
                  <CheckCircle2 className="mt-px h-4 w-4 shrink-0 text-faint" aria-hidden />
                  <span>完成全部步骤后，概览页的快速开始卡片会自动消失。</span>
                </div>
              )}

              <Button
                size="sm"
                variant="secondary"
                className="w-full"
                onClick={() => {
                  setOnboardingDismissed(false);
                  toast.success('已重新显示快速开始', '回到概览页即可看到');
                }}
              >
                在概览页重新显示快速开始
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
