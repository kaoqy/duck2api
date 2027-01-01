import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  ImageOff,
  RefreshCw,
  X,
} from 'lucide-react';
import { publicApi, type PublicGalleryResponse, type PublicImage } from '@/lib/public-api';
import { cn } from '@/lib/cn';
import { formatDateTime, formatRelative } from '@/lib/format';
import { useDocumentTitle } from '@/lib/hooks';
import { Logo } from '@/components/Logo';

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

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setStatus('loading');
      setError(null);
      setSelected(null);
      setHasMore(false);
      try {
        const result = await publicApi.gallery(
          { window: windowKey, model: model || undefined },
          signal,
        );
        setData(result);
        setExtra([]);
        setServerOffset(result.items.length);
        setHasMore(Boolean(result.hasMore));
        setStatus('ready');
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setError((err as Error).message || '加载失败');
        setStatus('error');
      }
    },
    [windowKey, model],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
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

  useEffect(() => {
    if (selected === null) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSelected(null);
      if (event.key === 'ArrowLeft') {
        setSelected((index) => (index === null ? null : (index - 1 + items.length) % items.length));
      }
      if (event.key === 'ArrowRight') {
        setSelected((index) => (index === null ? null : (index + 1) % items.length));
      }
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [selected, items.length]);

  const loadMore = async () => {
    if (!data || loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const next = await publicApi.gallery({
        window: windowKey,
        model: model || undefined,
        offset: serverOffset,
      });
      setExtra((prev) => [...prev, ...next.items]);
      setServerOffset(serverOffset + next.items.length);
      setHasMore(Boolean(next.hasMore));
    } catch (err) {
      setError((err as Error).message || '加载更多失败');
    } finally {
      setLoadingMore(false);
    }
  };

  const total = data?.total ?? 0;
  const closed = error?.includes('未开放');
  const current = selected !== null ? items[selected] : null;

  return (
    <div className="min-h-screen bg-bg text-fg">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-[1440px] items-center gap-4 px-5 md:px-8">
          <a href="/" className="shrink-0" aria-label="Duck2Api 图片画廊首页">
            <Logo subtitle="图片画廊" />
          </a>
          <a
            href="/admin"
            className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-[12.5px] text-muted transition-colors hover:bg-surface-2 hover:text-fg"
          >
            管理后台
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
          </a>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] px-5 pb-20 pt-9 md:px-8 md:pt-12">
        <section className="max-w-[70ch]">
          <p className="text-[12px] font-medium text-accent">Image Gallery</p>
          <h1 className="mt-2 text-[30px] font-semibold leading-tight tracking-tight text-fg md:text-[36px]">
            图片画廊
          </h1>
          <p className="mt-2 max-w-[60ch] text-[13px] leading-6 text-muted">
            这里展示服务在留存期内生成的图片。需要管理密钥、代理或查看日志，请进入管理后台。
          </p>
        </section>

        <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3 border-b border-line pb-4">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="按时间筛选">
            {WINDOWS.map((item) => {
              const active = windowKey === item.id;
              if (item.id !== 'auto' && data?.window?.days) {
                if (Number(item.id.replace(/\D/g, '')) > data.window.days) return null;
              }
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setWindowKey(item.id)}
                  className={cn(
                    'h-8 rounded-lg px-3 text-[12.5px] transition-colors',
                    active
                      ? 'bg-accent-50 font-medium text-accent'
                      : 'text-muted hover:bg-surface-2 hover:text-fg',
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-[12px] text-faint">
              模型
              <select
                value={model}
                onChange={(event) => setModel(event.target.value)}
                aria-label="按模型筛选"
                className="h-8 rounded-lg border border-line bg-surface px-2.5 text-[12.5px] text-fg"
              >
                <option value="">全部</option>
                {(data?.models ?? []).map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            >
              <RefreshCw
                className={cn('h-3.5 w-3.5', status === 'loading' && 'animate-spin')}
                aria-hidden
              />
              刷新
            </button>
          </div>
        </div>

        <p className="mt-3 text-[11.5px] text-faint">
          {status === 'ready'
            ? `${data?.window?.label ?? '留存期内'} · 共 ${total} 张图片`
            : status === 'loading'
              ? '正在加载图片…'
              : ''}
        </p>

        {status === 'loading' && !data ? (
          <div className="mt-6 columns-2 gap-4 sm:columns-3 xl:columns-4">
            {Array.from({ length: 8 }).map((_, index) => (
              <div
                key={index}
                className="mb-4 break-inside-avoid overflow-hidden rounded-xl border border-line bg-surface"
              >
                <div
                  className="animate-pulse bg-surface-3"
                  style={{ height: `${180 + (index % 4) * 40}px` }}
                />
                <div className="space-y-2 p-3">
                  <div className="h-3 w-3/4 animate-pulse rounded bg-surface-3" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-surface-3" />
                </div>
              </div>
            ))}
          </div>
        ) : status === 'error' && !data ? (
          <div className="mt-8 flex flex-col items-center justify-center rounded-xl border border-line bg-surface px-6 py-16 text-center">
            <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-surface-3 text-faint">
              <ImageOff className="h-5 w-5" aria-hidden />
            </span>
            <p className="text-[14px] font-medium text-fg">
              {closed ? '公共画廊未开放' : '图片加载失败'}
            </p>
            <p className="mt-1 max-w-md text-[12.5px] leading-5 text-muted">
              {closed
                ? '站点已关闭公开画廊，请通过 API Key 访问图片，或联系管理员。'
                : error}
            </p>
            {!closed ? (
              <button
                type="button"
                onClick={() => void load()}
                className="mt-4 inline-flex h-9 items-center rounded-lg bg-accent px-4 text-[13px] font-medium text-accent-fg hover:bg-accent/90"
              >
                重试
              </button>
            ) : null}
          </div>
        ) : items.length === 0 ? (
          <div className="mt-8 flex flex-col items-center justify-center rounded-xl border border-line bg-surface px-6 py-16 text-center">
            <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-surface-3 text-faint">
              <ImageOff className="h-5 w-5" aria-hidden />
            </span>
            <p className="text-[14px] font-medium text-fg">还没有图片</p>
            <p className="mt-1 text-[12.5px] text-muted">当前筛选条件下没有可展示的生成图片。</p>
          </div>
        ) : (
          <>
            <div className="mt-6 columns-2 gap-4 sm:columns-3 xl:columns-4">
              {items.map((item, index) => {
                const src =
                  item.url || (item.file ? `/files/${encodeURIComponent(item.file)}` : '');
                return (
                  <figure key={`${item.id}-${index}`} className="mb-4 break-inside-avoid">
                    <button
                      type="button"
                      onClick={() => setSelected(index)}
                      className="group block w-full overflow-hidden rounded-xl border border-line bg-surface shadow-card"
                      aria-label={`查看图片：${item.prompt || item.file}`}
                    >
                      {src ? (
                        <img
                          src={src}
                          alt={item.prompt || '生成图片'}
                          loading="lazy"
                          decoding="async"
                          className="w-full bg-surface-2 transition-transform duration-200 group-hover:scale-[1.01]"
                        />
                      ) : (
                        <div className="flex aspect-square items-center justify-center bg-surface-2 text-faint">
                          <ImageOff className="h-5 w-5" aria-hidden />
                        </div>
                      )}
                    </button>
                    {data?.settings?.showPrompt && item.prompt ? (
                      <figcaption className="mt-2 px-0.5">
                        <p className="line-clamp-2 text-[12px] leading-5 text-fg">{item.prompt}</p>
                        <p className="mt-1 truncate text-[11px] text-faint">
                          {item.model || '未知模型'} · {formatRelative(item.created_at)}
                        </p>
                      </figcaption>
                    ) : null}
                  </figure>
                );
              })}
            </div>

            {hasMore ? (
              <div className="mt-4 flex justify-center">
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  className="inline-flex h-9 items-center rounded-lg border border-line bg-surface px-4 text-[13px] font-medium text-fg transition-colors hover:bg-surface-2 disabled:opacity-50"
                >
                  {loadingMore ? '加载中…' : '加载更多'}
                </button>
              </div>
            ) : null}
          </>
        )}
      </main>

      {current && selected !== null
        ? createPortal(
            <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/90 backdrop-blur-sm">
              <div className="flex items-center justify-between px-4 py-3 text-white/80 md:px-6">
                <span className="text-[12px]">
                  {selected + 1} / {items.length}
                </span>
                <div className="flex items-center gap-2">
                  {current.url || current.file ? (
                    <a
                      href={current.url || `/files/${encodeURIComponent(current.file)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] text-white/80 hover:bg-white/10 hover:text-white"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden />
                      打开原图
                    </a>
                  ) : null}
                  <button
                    type="button"
                    aria-label="关闭大图"
                    onClick={() => setSelected(null)}
                    className="rounded-lg p-2 text-white/80 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-4 md:px-16">
                {selected > 0 ? (
                  <button
                    type="button"
                    aria-label="上一张"
                    onClick={() => setSelected((selected - 1 + items.length) % items.length)}
                    className="absolute left-2 rounded-full bg-black/30 p-2 text-white/80 hover:bg-black/50 hover:text-white md:left-6"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                ) : null}
                <img
                  src={current.url || `/files/${encodeURIComponent(current.file)}`}
                  alt={current.prompt || '生成图片'}
                  className="max-h-full max-w-full object-contain"
                />
                {selected < items.length - 1 ? (
                  <button
                    type="button"
                    aria-label="下一张"
                    onClick={() => setSelected((selected + 1) % items.length)}
                    className="absolute right-2 rounded-full bg-black/30 p-2 text-white/80 hover:bg-black/50 hover:text-white md:right-6"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                ) : null}
              </div>

              <div className="max-h-[26vh] overflow-y-auto bg-black/35 px-4 py-3 text-white/75 md:px-6">
                <p className="text-[13px] leading-6 text-white/90">{current.prompt || '（无提示词）'}</p>
                <p className="mt-1 text-[11px] text-white/50">
                  {current.model || '未知模型'} · {formatDateTime(current.created_at)}
                </p>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
