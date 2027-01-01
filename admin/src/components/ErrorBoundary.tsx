import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/components/kit';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[admin] UI 渲染异常', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-bg px-4">
          <div className="card w-full max-w-md p-6 text-center">
            <h1 className="text-[16px] font-semibold text-fg">页面出错了</h1>
            <p className="mt-2 text-[13px] leading-6 text-muted">
              渲染过程中发生异常。刷新页面通常可以恢复；如果持续出现，请检查服务端日志。
            </p>
            <pre className="mono mt-4 max-h-40 overflow-auto rounded-lg border border-line bg-surface-2 p-3 text-left text-[11.5px] leading-5 text-muted">
              {this.state.error.message}
            </pre>
            <Button className="mt-5" variant="primary" onClick={() => window.location.reload()}>
              刷新页面
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
