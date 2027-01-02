import { useCallback, useEffect, useRef, useState } from 'react';

export type AsyncStatus = 'loading' | 'success' | 'error';

export interface AsyncState<T> {
  status: AsyncStatus;
  data: T | null;
  error: Error | null;
  /** 后台刷新中（保留旧数据，不闪骨架） */
  refreshing: boolean;
}

export interface UseAsyncResult<T> extends AsyncState<T> {
  reload: () => void;
  /** 本地更新 data（乐观更新 / 局部 patch） */
  setData: (updater: T | ((prev: T | null) => T | null)) => void;
}

/**
 * 极简数据获取 hook：loading / success / error / refreshing + reload + 可选轮询。
 * loader 用 ref 持有，依赖通过 deps 显式声明，避免闭包抖动。
 */
export function useAsync<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  deps: unknown[],
  options: { refreshMs?: number; enabled?: boolean } = {},
): UseAsyncResult<T> {
  const { refreshMs = 0, enabled = true } = options;
  const loaderRef = useRef(loader);
  loaderRef.current = loader;
  const refreshRef = useRef(refreshMs);
  refreshRef.current = refreshMs;
  const rescheduleRef = useRef<(() => void) | null>(null);
  const dataRevision = useRef(0);

  const [state, setState] = useState<AsyncState<T>>({
    status: 'loading',
    data: null,
    error: null,
    refreshing: false,
  });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let alive = true;
    let inFlight = false;
    let timer: number | undefined;

    // Schedule after completion instead of setInterval: slow APIs never overlap,
    // and background tabs do not keep polling an unattended console.
    const schedule = () => {
      window.clearTimeout(timer);
      if (alive && !inFlight && refreshRef.current > 0 && document.visibilityState !== 'hidden') {
        timer = window.setTimeout(() => void load(), refreshRef.current);
      }
    };
    const load = async () => {
      if (inFlight || !alive) return;
      inFlight = true;
      const startedAtRevision = dataRevision.current;
      setState((prev) => ({
        status: prev.data === null ? 'loading' : 'success',
        data: prev.data,
        error: null,
        refreshing: prev.data !== null,
      }));
      try {
        const data = await loaderRef.current(controller.signal);
        if (alive) setState((previous) => startedAtRevision === dataRevision.current
          ? { status: 'success', data, error: null, refreshing: false }
          : { ...previous, refreshing: false });
      } catch (err: unknown) {
        if (alive && startedAtRevision === dataRevision.current && (err as Error)?.name !== 'AbortError') {
          setState((prev) => ({
            status: 'error',
            data: prev.data,
            error: err instanceof Error ? err : new Error(String(err)),
            refreshing: false,
          }));
        }
      } finally {
        inFlight = false;
        schedule();
      }
    };
    const onVisibility = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'hidden' && !inFlight) schedule();
    };
    rescheduleRef.current = schedule;
    void load();
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      alive = false;
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      rescheduleRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce, enabled]);

  // Changing the auto-refresh preference only reschedules; it never forces a GET.
  useEffect(() => { rescheduleRef.current?.(); }, [refreshMs]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const setData = useCallback((updater: T | ((prev: T | null) => T | null)) => {
    dataRevision.current += 1;
    setState((prev) => ({
      ...prev,
      status: 'success',
      error: null,
      refreshing: false,
      data: typeof updater === 'function' ? (updater as (p: T | null) => T | null)(prev.data) : updater,
    }));
  }, []);

  return { ...state, reload, setData };
}

const dialogStack: symbol[] = [];
let bodyOverflow = '';
const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Shared dialog behavior for modals, detail drawers, and mobile navigation. */
export function useDialog(open: boolean, onClose: () => void, dismissible = true) {
  const ref = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  const dismissRef = useRef(dismissible);
  closeRef.current = onClose;
  dismissRef.current = dismissible;

  useEffect(() => {
    if (!open) return;
    const token = Symbol('dialog');
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialogStack.length === 0) {
      bodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    dialogStack.push(token);
    const focusables = () => Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
      .filter((node) => node.getClientRects().length > 0 && node.getAttribute('aria-hidden') !== 'true');
    const frame = window.requestAnimationFrame(() => {
      const target = ref.current?.querySelector<HTMLElement>('[data-autofocus], [autofocus]') ?? focusables()[0] ?? ref.current;
      target?.focus({ preventScroll: true });
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (dialogStack.at(-1) !== token) return;
      if (event.key === 'Escape' && dismissRef.current) {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      }
      if (event.key !== 'Tab') return;
      const nodes = focusables();
      const first = nodes[0];
      const last = nodes.at(-1);
      if (!first) {
        event.preventDefault();
        ref.current?.focus();
      } else if (event.shiftKey && (document.activeElement === first || !ref.current?.contains(document.activeElement))) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !ref.current?.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      const index = dialogStack.indexOf(token);
      if (index >= 0) dialogStack.splice(index, 1);
      if (dialogStack.length === 0) document.body.style.overflow = bodyOverflow;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [open]);
  return ref;
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window === 'undefined' ? false : window.matchMedia(query).matches,
  );

  useEffect(() => {
    const mql = window.matchMedia(query);
    const handler = (e: MediaQueryListEvent) => setMatches(e.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', handler);
    return () => mql.removeEventListener('change', handler);
  }, [query]);

  return matches;
}

export function useIsMobile(): boolean {
  return useMediaQuery('(max-width: 767px)');
}

export function useIsRail(): boolean {
  return useMediaQuery('(max-width: 1279px)');
}

export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

export function useCopy(timeout = 2500) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  const copy = useCallback(
    async (text: string): Promise<boolean> => {
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        // iOS/非安全上下文回退
        try {
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          ok = document.execCommand('copy');
          document.body.removeChild(ta);
        } catch {
          ok = false;
        }
      }
      if (ok) {
        setCopied(true);
        if (timerRef.current) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), timeout);
      }
      return ok;
    },
    [timeout],
  );

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  return { copied, copy };
}

export function useDocumentTitle(title?: string) {
  useEffect(() => {
    const prev = document.title;
    if (title) document.title = `${title} · Duck2Api`;
    return () => {
      document.title = prev;
    };
  }, [title]);
}

/** 键盘事件：Esc 关闭等通用逻辑之外的按键监听 */
export function useHotkey(combo: { key: string; meta?: boolean; ctrl?: boolean }, handler: () => void) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = combo.meta ? e.metaKey || e.ctrlKey : true;
      if (e.key.toLowerCase() === combo.key.toLowerCase() && mod) {
        e.preventDefault();
        handler();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [combo.key, combo.meta, combo.ctrl, handler]);
}
