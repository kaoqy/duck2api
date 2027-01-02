import type { ReactNode } from 'react';
import { ArrowRight, Braces, Layers3, ShieldCheck, Sparkles } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Logo } from '@/components/Logo';

export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { version } = useAuth();
  return (
    <main className="relative flex min-h-screen items-center justify-center bg-bg px-4 py-6 sm:px-7 sm:py-10 lg:px-10">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[480px] bg-gradient-to-b from-accent-50/70 to-transparent"
        aria-hidden
      />
      <div className="relative grid w-full max-w-[1120px] overflow-hidden rounded-[28px] border border-line bg-surface shadow-[0_24px_80px_-44px_rgba(17,40,50,0.3)] lg:min-h-[720px] lg:grid-cols-[1fr_1.04fr]">
        <section className="relative flex flex-col overflow-hidden border-b border-line bg-accent-50 px-6 py-6 sm:px-10 lg:border-b-0 lg:border-r lg:px-12 lg:py-10">
          <div className="pointer-events-none absolute -bottom-48 -left-40 h-[480px] w-[480px] rounded-full border border-accent/10 lg:bottom-8" aria-hidden />
          <div className="pointer-events-none absolute -bottom-32 -left-24 h-[350px] w-[350px] rounded-full border border-accent/10 lg:bottom-24" aria-hidden />
          <div className="relative">
            <Logo />
          </div>

          <div className="relative mt-7 lg:mt-20">
            <p className="hidden text-[10px] font-semibold uppercase tracking-[0.22em] text-accent lg:block">
              One gateway. More possibilities.
            </p>
            <h2 className="max-w-sm text-[26px] font-semibold leading-[1.35] tracking-tight text-fg sm:text-[30px] lg:mt-4 lg:text-[43px]">
              更简单的连接，<br className="hidden lg:block" />更专注的创造。
            </h2>
            <p className="mt-4 hidden max-w-[33ch] text-[14px] leading-7 text-muted lg:block">
              从一个清晰的入口，管理密钥、配置与每一次请求。让 AI 接入回归简单。
            </p>
          </div>

          <div className="relative my-10 hidden rounded-2xl border border-white/80 bg-white/70 p-5 shadow-[0_12px_32px_-24px_rgba(8,127,117,0.3)] lg:block" aria-hidden>
            <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
              Your connected workspace
            </div>
            <div className="mt-6 flex items-center justify-between gap-2">
              <div className="flex flex-col items-center gap-2.5">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-surface text-muted">
                  <Braces className="h-5 w-5" />
                </span>
                <span className="text-[11px] text-muted">你的应用</span>
              </div>
              <div className="mb-6 flex flex-1 items-center gap-1.5 text-accent/40">
                <span className="h-px flex-1 bg-accent/20" />
                <ArrowRight className="h-3.5 w-3.5" />
              </div>
              <div className="flex flex-col items-center gap-2.5">
                <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent text-white shadow-[0_8px_20px_-8px_rgba(8,127,117,0.5)]">
                  <Layers3 className="h-6 w-6" />
                </span>
                <span className="text-[11px] font-semibold text-accent">Duck2Api</span>
              </div>
              <div className="mb-6 flex flex-1 items-center gap-1.5 text-accent/40">
                <span className="h-px flex-1 bg-accent/20" />
                <ArrowRight className="h-3.5 w-3.5" />
              </div>
              <div className="flex flex-col items-center gap-2.5">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-line bg-surface text-muted">
                  <Sparkles className="h-5 w-5" />
                </span>
                <span className="text-[11px] text-muted">AI 能力</span>
              </div>
            </div>
          </div>

          <div className="relative mt-auto hidden items-center gap-2 text-[11px] text-muted lg:flex">
            <ShieldCheck className="h-4 w-4 text-accent" aria-hidden />
            自托管部署，访问与配置由你掌控
          </div>
        </section>

        <section aria-labelledby="auth-title" className="flex min-w-0 flex-col justify-center px-6 py-8 sm:px-10 sm:py-10 lg:px-14">
          <div className="mx-auto w-full max-w-[380px]">
            <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-accent">Secure workspace</p>
            <h1 id="auth-title" className="text-[27px] font-semibold tracking-tight text-fg">{title}</h1>
            {description ? (
              <p className="mt-2.5 text-[13px] leading-6 text-muted">{description}</p>
            ) : null}
            <div className="mt-8">{children}</div>
            {footer ? <div className="mt-6 border-t border-line pt-5">{footer}</div> : null}
            <p className="mt-8 text-center text-[10px] font-medium uppercase tracking-[0.12em] text-faint">
              Duck2Api{version ? ` v${version.replace(/^v/, '')}` : ''} <span className="mx-1.5 text-line-strong" aria-hidden>/</span> AI Gateway
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
