import type { ReactNode } from 'react';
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
    <div className="relative flex min-h-screen items-center justify-center bg-bg px-4 py-10">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-gradient-to-b from-accent-50 to-transparent"
        aria-hidden
      />
      <div className="relative w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <Logo />
        </div>
        <div className="card p-6 sm:p-7">
          <h1 className="text-[20px] font-semibold tracking-tight text-fg">{title}</h1>
          {description ? (
            <p className="mt-1.5 text-[12.5px] leading-5 text-muted">{description}</p>
          ) : null}
          <div className="mt-6">{children}</div>
        </div>
        {footer ? <div className="mt-5">{footer}</div> : null}
        <p className="mt-5 text-center text-[11.5px] text-faint">
          Duck2Api{version ? ` v${version.replace(/^v/, '')}` : ''}
        </p>
      </div>
    </div>
  );
}
