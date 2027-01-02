import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  ImageOff,
  Images,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { publicApi, type PublicGalleryResponse, type PublicImage } from '@/lib/public-api';
import { cn } from '@/lib/cn';
import { formatDateTime, formatNumber } from '@/lib/format';
import { useDocumentTitle } from '@/lib/hooks';
import { GalleryImageSkeleton, GalleryImageTile } from '@/components/GalleryImageTile';
import { Logo } from '@/components/Logo';
import { Button, Card, EmptyState, Select } from '@/components/kit';

type WindowKey = 'auto' | '24h' | '7d' | '30d';

const WINDOWS: { id: WindowKey; label: string }[] = [
  { id: 'auto', label: '留存期内' },
  { id: '24h', label: '24 小时' },
  { id: '7d', label: '7 天' },
  { id: '30d', label: '30 天' },
];

export default function PublicGalleryPage() {
  useDocumentTitle('图片画廊');
  const [windowKey, setWindowKey] = useState<WindowKey>('auto');
  const [model, setModel] = useState('');
  const [data, setData] = useState<PublicGalleryResponse | null>(null);
  const [extra, setExtra] = useState<PublicImage[]>([]);
  const [serverOffset, setServerOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const lightboxTitleId = useId();
  const lightboxHelpId = useId();
  const requestVersion = useRef(0);
  const loadMoreController = useRef<AbortController | null>(null);
  const invalidateRequests = useCallback(() => {
    requestVersion.current += 1;
    loadMoreController.current?.abort();
    loadMoreController.current = null;
    setLoadingMore(false);
    setHasMore(false);
  }, []);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      invalidateRequests();
      const version = requestVersion.current;
      setStatus('loading');
      setError(null);
      setSelected(null);
      setHasMore(false);
      try {
        const result = await publicApi.gallery(
          { window: windowKey, model: model || undefined },
          signal,
        );
        if (signal?.aborted || version !== requestVersion.current) return;
        setData(result);
        setExtra([]);
        setServerOffset(result.items.length);
        setHasMore(Boolean(result.hasMore));
        setStatus('ready');
      } catch (err) {
        if ((err as Error).name === 'AbortError' || signal?.aborted || version !== requestVersion.current) return;
        setError((err as Error).message || '加载失败');
        setStatus('error');
      }
    },
    [windowKey, model, invalidateRequests],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      requestVersion.current += 1;
      loadMoreController.current?.abort();
      loadMoreController.current = null;
    };
  }, [load]);

  const items = useMemo(() => {
    const seenIds = new Set<string>();
    const seenFiles = new Set<string>();
    return [...(data?.items ?? []), ...extra].filter((item) => {
      const idKey = String(item.id);
      if (seenIds.has(idKey) || seenFiles.has(item.file)) return false;
      seenIds.add(idKey);
      seenFiles.add(item.file);
      return true;
    });
  }, [data, extra]);

  const current = selected !== null ? items[selected] ?? null : null;
  const lightboxOpen = current !== null;
  const selectImage = useCallback((index: number) => {
    if (data?.settings?.publicUrls !== false) setSelected(index);
  }, [data?.settings?.publicUrls]);

  useEffect(() => {
    if (!lightboxOpen) return undefined;
    const previousFocus = document.activeElement;
    closeButtonRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSelected(null);
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setSelected((index) => (index === null ? null : (index - 1 + items.length) % items.length));
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        setSelected((index) => (index === null ? null : (index + 1) % items.length));
      }
      if (event.key === 'Tab') {
        const controls = lightboxRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex="0"]',
        );
        const first = controls?.[0];
        const last = controls?.[controls.length - 1];
        if (!lightboxRef.current?.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        } else if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [lightboxOpen, items.length]);

  const loadMore = async () => {
    if (!data || loadingMore || loadMoreController.current || !hasMore || status !== 'ready') return;
    const version = requestVersion.current;
    const controller = new AbortController();
    loadMoreController.current = controller;
    setLoadingMore(true);
    setError(null);
    try {
      const next = await publicApi.gallery(
        {
          window: windowKey,
          model: model || undefined,
          offset: serverOffset,
        },
        controller.signal,
      );
      if (controller.signal.aborted || version !== requestVersion.current) return;
      setExtra((prev) => [...prev, ...next.items]);
      setServerOffset(serverOffset + next.items.length);
      setHasMore(Boolean(next.hasMore));
    } catch (err) {
      if (!controller.signal.aborted && version === requestVersion.current) {
        setError((err as Error).message || '加载更多失败');
      }
    } finally {
      if (loadMoreController.current === controller) {
        loadMoreController.current = null;
        setLoadingMore(false);
      }
    }
  };

  const total = data?.total ?? 0;
  const closed = error?.includes('未开放');

  return (
    <div className="min-h-screen bg-bg text-fg">
      <a
        href="#gallery-content"
        className="sr-only fixed left-4 top-4 z-[60] rounded-xl bg-accent px-4 py-3 text-sm font-medium text-accent-fg focus:not-sr-only focus:outline-none focus:ring-2 focus:ring-accent/40 focus:ring-offset-2"
      >
        跳转到图片画廊
      </a>
      <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur-xl">
        <div className="mx-auto flex h-[76px] w-full max-w-[1440px] items-center gap-4 px-5 md:px-9">
          <a href="/" className="shrink-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-4 focus-visible:ring-offset-bg" aria-label="Duck2Api 图片画廊首页">
            <Logo subtitle="图片画廊" />
          </a>
          <div className="ml-8 hidden items-center gap-7 self-stretch text-[13px] md:flex" aria-label="当前位置">
            <span className="relative inline-flex items-center font-semibold text-accent">
              发现灵感
              <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-accent" aria-hidden />
            </span>
            <span className="text-muted">生成图像作品集</span>
          </div>
          <a
            href="/admin"
            className="ml-auto inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3.5 text-[12px] font-medium text-fg shadow-card transition-colors hover:border-accent/30 hover:bg-accent-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-bg sm:px-4"
          >
            管理后台
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
          </a>
        </div>
      </header>

      <main id="gallery-content" tabIndex={-1} className="mx-auto w-full max-w-[1440px] px-5 pb-16 pt-10 outline-none md:px-9 md:pt-14">
        <section className="relative overflow-hidden rounded-[28px] border border-line bg-surface p-6 shadow-card sm:p-9 lg:p-11" aria-labelledby="gallery-title">
          <div className="pointer-events-none absolute -right-20 -top-32 h-96 w-96 rounded-full bg-accent-50/80 blur-3xl" aria-hidden />
          <div className="relative grid items-center gap-8 lg:grid-cols-[1fr_auto] lg:gap-14">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-accent/15 bg-accent-50 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-accent">
                <Sparkles className="h-3 w-3" aria-hidden />
                Made with imagination
              </p>
              <h1 id="gallery-title" className="mt-5 text-balance text-[34px] font-semibold leading-[1.25] tracking-tight text-fg sm:text-[44px] lg:text-[48px]">
                图片画廊<span className="text-accent">，</span>
                <br className="sm:hidden" />
                <span className="sm:ml-3">灵感在此成像。</span>
              </h1>
              <p className="mt-4 max-w-[60ch] text-[13px] leading-7 text-muted sm:text-[14px]">
                从一句提示词，到一个新世界。探索服务留存期内生成的图像，发现创作的更多可能。
              </p>
            </div>
            <div className="flex items-center gap-5 border-t border-line pt-6 lg:block lg:min-w-[172px] lg:border-l lg:border-t-0 lg:pl-9 lg:pt-0">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-accent-50 text-accent lg:mb-4">
                <Images className="h-5 w-5" strokeWidth={1.75} aria-hidden />
              </span>
              <div>
                <p className="nums text-[32px] font-semibold leading-none tracking-tight text-fg">
                  {data ? formatNumber(total) : '—'}
                  <span className="ml-2 text-[12px] font-normal tracking-normal text-muted">张图像</span>
                </p>
                <p className="mt-2.5 text-[11.5px] text-muted">{data?.window?.label ?? '留存期内'}的创意记录</p>
              </div>
            </div>
          </div>
        </section>

        <Card className="mt-8 p-4 sm:p-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
              <p className="flex shrink-0 items-center gap-2 text-[12px] font-medium text-muted">
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
                时间范围
              </p>
              <div className="inline-flex max-w-full gap-1 self-start overflow-x-auto rounded-xl bg-surface-2 p-1" role="group" aria-label="按时间筛选">
                {WINDOWS.map((item) => {
                  const active = windowKey === item.id;
                  if (item.id !== 'auto' && data?.window?.days) {
                    const days = item.id === '24h' ? 1 : Number(item.id.replace(/\D/g, ''));
                    if (days > data.window.days) return null;
                  }
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        if (item.id === windowKey) return;
                        invalidateRequests();
                        setWindowKey(item.id);
                      }}
                      className={cn(
                        'inline-flex h-9 shrink-0 items-center justify-center rounded-lg px-3.5 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40',
                        active
                          ? 'bg-accent text-accent-fg shadow-sm'
                          : 'text-muted hover:bg-surface hover:text-fg',
                      )}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex min-w-0 items-center gap-3 sm:gap-4">
              <label htmlFor="public-gallery-model" className="shrink-0 text-[12px] font-medium text-muted">模型</label>
              <Select
                id="public-gallery-model"
                value={model}
                onChange={(event) => {
                  invalidateRequests();
                  setModel(event.target.value);
                }}
                className="min-w-0 flex-1 sm:w-48 sm:flex-none"
              >
                <option value="">全部模型</option>
                {(data?.models ?? []).map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </Select>
              <span className="h-6 w-px shrink-0 bg-line" aria-hidden />
              <Button variant="ghost" loading={status === 'loading'} onClick={() => void load()} icon={<RefreshCw className="h-3.5 w-3.5" />}>
                刷新
              </Button>
            </div>
          </div>
        </Card>

        <div className="mb-5 mt-7 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2.5 text-[15px] font-semibold text-fg">
            探索作品
            <span className="nums rounded-full border border-line bg-surface px-2 py-0.5 text-[10.5px] font-medium text-muted">{formatNumber(items.length)}</span>
          </h2>
          <p className="text-[11.5px] text-muted" role="status" aria-live="polite">
            {status === 'ready'
              ? `${data?.window?.label ?? '留存期内'} · 共 ${formatNumber(total)} 张图片`
              : status === 'loading'
                ? '正在加载图片…'
                : ''}
          </p>
        </div>

        {error && data ? (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/20 bg-danger-soft px-4 py-3 text-[12px] text-danger" role="alert">
            <p>{error}</p>
            <Button size="sm" variant="secondary" onClick={() => void (hasMore ? loadMore() : load())}>重试</Button>
          </div>
        ) : null}

        {data?.settings?.publicUrls === false ? <div role="status" className="mb-5 rounded-xl border border-warn/20 bg-warn-soft px-4 py-3 text-[12px] leading-5 text-warn">站点未开放图片公开访问。当前仅展示作品信息，查看原图需要使用 API Key。</div> : null}

        {status === 'loading' && !data ? (
          <div className="columns-1 gap-5 min-[420px]:columns-2 lg:columns-3 xl:columns-4" role="status" aria-label="正在加载图片">
            {Array.from({ length: 8 }).map((_, index) => (
              <GalleryImageSkeleton key={index} index={index} />
            ))}
          </div>
        ) : status === 'error' && !data ? (
          <Card className="py-6">
            <EmptyState
              icon={ImageOff}
              title={closed ? '公共画廊未开放' : '图片加载失败'}
              description={closed
                 ? '站点已关闭公开画廊，请通过 API Key 访问图片，或联系管理员。'
                 : error || '请稍后重试。'}
              action={!closed ? <Button variant="primary" onClick={() => void load()} icon={<RefreshCw className="h-3.5 w-3.5" />}>重试</Button> : undefined}
            />
          </Card>
        ) : items.length === 0 ? (
          <Card className="py-6">
            <EmptyState icon={Images} title="还没有图片" description="当前筛选条件下没有可展示的生成图片，换个时间范围或模型再看看。" />
          </Card>
        ) : (
          <>
            <div className="columns-1 gap-5 min-[420px]:columns-2 lg:columns-3 xl:columns-4" aria-busy={status === 'loading'}>
              {items.map((item, index) => (
                <GalleryImageTile
                  key={item.id}
                  image={item}
                  src={data?.settings?.publicUrls === false ? '' : item.url || (item.file ? `/files/${encodeURIComponent(item.file)}` : '')}
                  index={index}
                  onSelect={selectImage}
                  showCaption={Boolean(data?.settings?.showPrompt && item.prompt)}
                />
              ))}
            </div>

            <div className="mt-6 flex flex-col items-center gap-3 border-t border-line pt-8">
              {hasMore ? (
                <Button size="lg" loading={loadingMore} onClick={() => void loadMore()} icon={<ArrowDown className="h-4 w-4" />}>
                  {loadingMore ? '加载中…' : '加载更多'}
                </Button>
              ) : null}
              <p className="text-[11.5px] text-faint" role="status" aria-live="polite">
                {hasMore ? `已展示 ${formatNumber(items.length)} / ${formatNumber(total)} 张图片，还有更多灵感等你发现` : `已展示全部 ${formatNumber(items.length)} 张图片`}
              </p>
            </div>
          </>
        )}

        <footer className="mt-14 flex flex-col items-center justify-between gap-3 border-t border-line pt-6 text-center text-[11px] text-faint sm:flex-row sm:text-left">
          <p>Duck2Api <span className="mx-2 text-line-strong" aria-hidden>/</span> 让每一次想象，都有迹可循。</p>
          <p>图像仅在服务设定的留存期内展示</p>
        </footer>
      </main>

      {current && selected !== null
        ? createPortal(
            <div
              ref={lightboxRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby={lightboxTitleId}
              aria-describedby={lightboxHelpId}
              className="fixed inset-0 z-50 flex flex-col bg-fg/[.97] backdrop-blur-xl"
            >
              <div className="flex items-center justify-between gap-3 border-b border-surface/10 px-4 py-4 text-accent-fg/80 md:px-7">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="hidden h-9 w-9 items-center justify-center rounded-xl border border-surface/15 bg-surface/5 text-accent-fg/70 sm:inline-flex">
                    <Images className="h-4 w-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <h2 id={lightboxTitleId} className="truncate text-[13px] font-medium text-accent-fg">图片详情</h2>
                    <p className="nums mt-0.5 text-[11px] text-accent-fg/50" aria-live="polite">{selected + 1} / {items.length}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {current.url || current.file ? (
                    <a
                      href={current.url || `/files/${encodeURIComponent(current.file)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center gap-2 rounded-xl border border-surface/15 bg-surface/5 px-3 text-[12px] text-accent-fg/80 transition-colors hover:bg-surface/10 hover:text-accent-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-fg/60"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden />
                      打开原图
                    </a>
                  ) : null}
                  <button
                    ref={closeButtonRef}
                    type="button"
                    aria-label="关闭大图"
                    onClick={() => setSelected(null)}
                    className="flex h-10 w-10 items-center justify-center rounded-xl text-accent-fg/70 transition-colors hover:bg-surface/10 hover:text-accent-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-fg/60"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="relative flex min-h-0 flex-1 items-center justify-center px-11 py-6 md:px-20">
                {selected > 0 ? (
                  <button
                    type="button"
                    aria-label="上一张"
                    onClick={() => setSelected((selected - 1 + items.length) % items.length)}
                    className="absolute left-2 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-surface/15 bg-fg/60 text-accent-fg/80 transition-colors hover:bg-surface/15 hover:text-accent-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-fg/60 md:left-6 md:h-11 md:w-11"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                ) : null}
                <img
                  src={current.url || `/files/${encodeURIComponent(current.file)}`}
                  alt={current.prompt || '生成图片'}
                  width={current.width || undefined}
                  height={current.height || undefined}
                  decoding="async"
                  className="max-h-full min-h-0 max-w-full rounded-lg object-contain shadow-pop"
                />
                {selected < items.length - 1 ? (
                  <button
                    type="button"
                    aria-label="下一张"
                    onClick={() => setSelected((selected + 1) % items.length)}
                    className="absolute right-2 z-10 flex h-10 w-10 items-center justify-center rounded-full border border-surface/15 bg-fg/60 text-accent-fg/80 transition-colors hover:bg-surface/15 hover:text-accent-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-fg/60 md:right-6 md:h-11 md:w-11"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                ) : null}
              </div>

              <div className="max-h-[28vh] shrink-0 overflow-y-auto border-t border-surface/10 bg-surface/[.03] px-5 py-5 md:px-8">
                <div className="mx-auto max-w-[1040px]">
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-accent-fg/40">Prompt</p>
                  <p className="whitespace-pre-wrap break-words text-[13px] leading-7 text-accent-fg/90">{current.prompt || '（无提示词）'}</p>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-accent-fg/45">
                    <p>{current.model || '未知模型'} <span className="mx-1.5" aria-hidden>·</span> {formatDateTime(current.created_at)}</p>
                    <p id={lightboxHelpId}>← → 切换图片 <span className="mx-1.5" aria-hidden>·</span> Esc 关闭</p>
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
