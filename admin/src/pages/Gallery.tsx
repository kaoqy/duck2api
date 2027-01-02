import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ExternalLink, Images, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { api, errorMessage, type ImageAsset, type ImageDedupeResult } from '@/lib/api';
import { formatBytes, formatDateTime, formatNumber } from '@/lib/format';
import { useAsync } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import { GalleryImageSkeleton, GalleryImageTile } from '@/components/GalleryImageTile';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  CopyButton,
  EmptyState,
  ErrorState,
  Label,
  Modal,
  PageHeader,
  Select,
  Tabs,
} from '@/components/kit';

const PAGE_SIZE = 48;

type Range = 'all' | '1d' | '7d' | '30d';

const RANGES: { id: Range; label: string; ms?: number }[] = [
  { id: 'all', label: '全部' },
  { id: '1d', label: '最近 24 小时', ms: 24 * 3600 * 1000 },
  { id: '7d', label: '最近 7 天', ms: 7 * 24 * 3600 * 1000 },
  { id: '30d', label: '最近 30 天', ms: 30 * 24 * 3600 * 1000 },
];

export default function GalleryPage() {
  const toast = useToast();
  const [range, setRange] = useState<Range>('all');
  const [model, setModel] = useState('');
  const [keyId, setKeyId] = useState('');
  const [extra, setExtra] = useState<ImageAsset[]>([]);
  const [serverOffset, setServerOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selected, setSelected] = useState<ImageAsset | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ImageAsset | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [cleanupPlan, setCleanupPlan] = useState<ImageDedupeResult | null>(null);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [checkingCleanup, setCheckingCleanup] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const requestVersion = useRef(0);
  const loadMoreController = useRef<AbortController | null>(null);
  const cancelLoadMore = useCallback(() => {
    requestVersion.current += 1;
    loadMoreController.current?.abort();
    loadMoreController.current = null;
    setLoadingMore(false);
    setHasMore(false);
  }, []);

  const images = useAsync(
    (signal) =>
      api.images(
        {
          limit: PAGE_SIZE,
          offset: 0,
          key_id: keyId || undefined,
          model: model || undefined,
          from: RANGES.find((item) => item.id === range)?.ms
            ? Date.now() - (RANGES.find((item) => item.id === range)?.ms ?? 0)
            : undefined,
        },
        signal,
      ),
    [range, model, keyId],
  );
  const keysQuery = useAsync((signal) => api.keys(undefined, signal), []);
  const modelsQuery = useAsync((signal) => api.models(signal), []);

  useEffect(() => {
    cancelLoadMore();
    setExtra([]);
    setServerOffset(0);
    return () => {
      requestVersion.current += 1;
      loadMoreController.current?.abort();
      loadMoreController.current = null;
    };
  }, [range, model, keyId, cancelLoadMore]);

  useEffect(() => {
    if (!images.data) return;
    setServerOffset(images.data.items.length);
    setHasMore(images.data.items.length < images.data.total);
  }, [images.data]);

  const items = useMemo(() => {
    const seenIds = new Set<string>();
    const seenFiles = new Set<string>();
    return [...(images.data?.items ?? []), ...extra].filter((item) => {
      const idKey = String(item.id);
      if (seenIds.has(idKey) || seenFiles.has(item.file)) return false;
      seenIds.add(idKey);
      seenFiles.add(item.file);
      return true;
    });
  }, [images.data, extra]);

  const total = images.data?.total ?? 0;
  const activeFilters = Number(range !== 'all') + Number(Boolean(model)) + Number(Boolean(keyId));
  const selectImage = useCallback((index: number) => setSelected(items[index] ?? null), [items]);
  const clearFilters = () => {
    cancelLoadMore();
    setModel('');
    setKeyId('');
    setRange('all');
  };
  const keyName = (id: string | number | null) => {
    if (id === null || id === undefined) return '—';
    const found = keysQuery.data?.items.find((key) => key.id === id);
    return found ? found.name : `#${id}`;
  };

  const reload = () => {
    cancelLoadMore();
    setExtra([]);
    images.reload();
  };

  const loadMore = async () => {
    if (loadingMore || loadMoreController.current || !hasMore || !images.data || images.refreshing) return;
    const version = requestVersion.current;
    const controller = new AbortController();
    loadMoreController.current = controller;
    setLoadingMore(true);
    try {
      const result = await api.images(
        {
          limit: PAGE_SIZE,
          offset: serverOffset,
          key_id: keyId || undefined,
          model: model || undefined,
          from: RANGES.find((item) => item.id === range)?.ms
            ? Date.now() - (RANGES.find((item) => item.id === range)?.ms ?? 0)
            : undefined,
        },
        controller.signal,
      );
      if (controller.signal.aborted || version !== requestVersion.current) return;
      setExtra((prev) => [...prev, ...result.items]);
      const nextOffset = serverOffset + result.items.length;
      setServerOffset(nextOffset);
      setHasMore(result.items.length > 0 && nextOffset < total);
    } catch (err) {
      if (!controller.signal.aborted && version === requestVersion.current) {
        toast.error('加载更多失败', errorMessage(err));
      }
    } finally {
      if (loadMoreController.current === controller) {
        loadMoreController.current = null;
        setLoadingMore(false);
      }
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteImage(pendingDelete.id);
      toast.success('图片已删除', pendingDelete.file);
      setPendingDelete(null);
      cancelLoadMore();
      setExtra((prev) => prev.filter((item) => item.id !== pendingDelete.id));
      images.reload();
    } catch (err) {
      toast.error('删除失败', errorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  const previewCleanup = async () => {
    setCheckingCleanup(true);
    try {
      const result = await api.dedupeLegacyImages(false);
      if (result.removable === 0) {
        toast.info(
          '没有发现旧版重复图片',
          `已检查 ${formatNumber(result.scanned)} 张图片；当前版本生成的图片不会出现在清理范围内`,
        );
        return;
      }
      setCleanupPlan(result);
      setCleanupOpen(true);
    } catch (err) {
      toast.error('检查旧版重复图片失败', errorMessage(err));
    } finally {
      setCheckingCleanup(false);
    }
  };

  const applyCleanup = async () => {
    setCleaning(true);
    try {
      const result = await api.dedupeLegacyImages(true);
      setCleanupOpen(false);
      setCleanupPlan(null);
      const errors = result.fileErrors ?? 0;
      const description =
        `删除 ${formatNumber(result.removed ?? 0)} 张，保留 ${formatNumber(result.kept)} 张` +
        (errors > 0 ? `；${formatNumber(errors)} 个文件删除失败，已保留对应记录` : '');
      if (errors > 0) toast.info('清理完成，但有文件未能删除', description);
      else toast.success('旧版重复图已清理', description);
      reload();
    } catch (err) {
      toast.error('清理失败', errorMessage(err));
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="CREATIVE LIBRARY"
        title="图片画廊"
        description="留住每一次灵感。浏览生成图像、回看提示词，让作品井然有序。"
        actions={
          <>
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-medium text-accent-fg shadow-sm transition-colors hover:bg-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
            >
              公开画廊
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
            <Button
              variant="secondary"
              loading={images.refreshing}
              onClick={reload}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              刷新
            </Button>
            <Button
              variant="secondary"
              loading={checkingCleanup}
              onClick={previewCleanup}
              icon={<Trash2 className="h-3.5 w-3.5" />}
              title="清理旧版把 partial 预览与最终图同时保存产生的重复项"
            >
              清理旧版重复
            </Button>
          </>
        }
      />

      <Card className="mb-7 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line bg-accent-50/40 px-5 py-5 sm:px-6">
          <div className="flex items-center gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-accent/15 bg-surface text-accent shadow-sm">
              <Images className="h-5 w-5" strokeWidth={1.75} aria-hidden />
            </span>
            <div>
              <p className="text-[11px] font-medium text-muted">当前图片库</p>
              <p className="mt-1 flex items-baseline gap-2">
                <span className="nums text-[28px] font-semibold leading-none tracking-tight text-fg">
                  {formatNumber(total)}
                </span>
                <span className="text-[12px] text-muted">张图片</span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-6 text-[12px]">
            <div>
              <p className="text-[11px] text-muted">已载入</p>
              <p className="nums mt-1 font-semibold text-fg">{formatNumber(items.length)} 张</p>
            </div>
            <span className="h-8 w-px bg-line" aria-hidden />
            <div>
              <p className="text-[11px] text-muted">时间范围</p>
              <p className="mt-1 font-medium text-fg">{RANGES.find((item) => item.id === range)?.label}</p>
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-5 p-5 sm:p-6 xl:flex-row xl:items-end xl:justify-between">
          <div className="min-w-0" role="group" aria-label="按时间范围筛选图片">
            <p className="mb-2.5 flex items-center gap-1.5 text-[12px] font-medium text-fg">
              <SlidersHorizontal className="h-3.5 w-3.5 text-muted" aria-hidden />
              筛选作品
            </p>
            <Tabs
              items={RANGES.map((item) => ({ id: item.id, label: item.label }))}
              value={range}
              onChange={(value) => {
                if (value === range) return;
                cancelLoadMore();
                setRange(value as Range);
              }}
            />
          </div>
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:w-[400px] xl:shrink-0">
            <div className="min-w-0">
              <Label htmlFor="gallery-model">模型</Label>
              <Select
                id="gallery-model"
                value={model}
                onChange={(event) => {
                  cancelLoadMore();
                  setModel(event.target.value);
                }}
              >
                <option value="">全部模型</option>
                {(modelsQuery.data?.items ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name || item.id}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0">
              <Label htmlFor="gallery-key">API 密钥</Label>
              <Select
                id="gallery-key"
                value={keyId}
                onChange={(event) => {
                  cancelLoadMore();
                  setKeyId(event.target.value);
                }}
              >
                <option value="">全部密钥</option>
                {(keysQuery.data?.items ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        </div>
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-2.5 text-[11.5px] text-muted sm:px-6">
          <span role="status" aria-live="polite">
            {activeFilters > 0 ? `已应用 ${activeFilters} 项筛选 · ` : ''}
            共 {formatNumber(total)} 张图片{items.length > 0 ? `，已显示 ${formatNumber(items.length)} 张` : ''}
          </span>
          {activeFilters > 0 ? (
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              清除筛选
            </Button>
          ) : (
            <span className="text-faint">点击图片，查看完整创作信息</span>
          )}
        </div>
      </Card>

      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-[14px] font-semibold text-fg">
          作品一览
          <span className="h-1 w-1 rounded-full bg-accent" aria-hidden />
          <span className="nums text-[12px] font-normal text-muted">{formatNumber(items.length)}</span>
        </h2>
        <p className="text-[11.5px] text-faint">图像 · 提示词 · 元数据</p>
      </div>

      {images.status === 'error' && !images.data ? (
        <Card>
          <ErrorState title="图片列表加载失败" error={images.error} onRetry={reload} />
        </Card>
      ) : images.status === 'loading' && !images.data ? (
        <div className="columns-1 gap-5 min-[420px]:columns-2 lg:columns-3 2xl:columns-4" role="status" aria-label="正在加载图片">
          {Array.from({ length: 8 }).map((_, index) => (
            <GalleryImageSkeleton key={index} index={index} />
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Images}
            title={activeFilters > 0 ? '没有找到匹配的图片' : '还没有图片'}
            description={activeFilters > 0
              ? '试试调整时间范围、模型或 API 密钥，寻找更多作品。'
              : '生成图片后会自动保存到本地画廊；如果在配置中心开启了对象存储，还会同步转存一份。'}
            action={activeFilters > 0 ? <Button onClick={clearFilters}>清除筛选</Button> : undefined}
          />
        </Card>
      ) : (
        <>
          <div className="columns-1 gap-5 min-[420px]:columns-2 lg:columns-3 2xl:columns-4" aria-busy={images.refreshing}>
            {items.map((item, index) => (
              <GalleryImageTile
                key={item.id}
                image={item}
                src={api.imageRawUrl(item.id)}
                index={index}
                onSelect={selectImage}
              />
            ))}
          </div>

          <div className="mt-5 flex flex-col items-center gap-3 border-t border-line pt-7">
            {hasMore ? (
              <Button
                size="lg"
                variant="secondary"
                loading={loadingMore}
                onClick={() => void loadMore()}
                icon={<ArrowDown className="h-4 w-4" />}
              >
                加载更多
              </Button>
            ) : null}
            <p className="text-[11.5px] text-faint" role="status" aria-live="polite">
              {hasMore ? `已显示 ${formatNumber(items.length)} / ${formatNumber(total)} 张图片` : `已展示全部 ${formatNumber(items.length)} 张图片`}
            </p>
          </div>
        </>
      )}

      <Modal
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title="图片详情"
        description={selected ? formatDateTime(selected.created_at) : undefined}
        size="lg"
        footer={
          selected ? (
            <>
              <a
                href={api.imageRawUrl(selected.id)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-medium text-accent-fg transition-colors hover:bg-accent/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:ring-offset-2"
              >
                打开原图
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
              <Button
                variant="danger-ghost"
                icon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => {
                  setPendingDelete(selected);
                  setSelected(null);
                }}
              >
                删除图片
              </Button>
            </>
          ) : null
        }
      >
        {selected ? (
          <div className="space-y-5">
            <div className="flex min-h-40 items-center justify-center overflow-hidden rounded-2xl border border-line bg-bg p-2">
              <img
                src={api.imageRawUrl(selected.id)}
                alt={selected.prompt || selected.file}
                width={selected.width || undefined}
                height={selected.height || undefined}
                decoding="async"
                className="mx-auto max-h-[52vh] w-auto max-w-full rounded-xl object-contain"
              />
            </div>
            <div className="rounded-2xl border border-line bg-surface-2 px-4 pb-4 pt-2.5">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-[12px] font-semibold text-muted">提示词</h3>
                {selected.prompt ? <CopyButton text={selected.prompt} label="复制提示词" /> : null}
              </div>
              <p className="mt-2 whitespace-pre-wrap break-words text-[13px] leading-6 text-fg">
                {selected.prompt || '（无）'}
              </p>
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 px-1 text-[12px] sm:grid-cols-3">
              {[
                ['模型', selected.model || '—'],
                ['尺寸', selected.width && selected.height ? `${selected.width} × ${selected.height}` : '—'],
                ['API 密钥', keyName(selected.key_id)],
                ['代理', selected.proxy_id ?? '—'],
                ['大小', selected.bytes != null ? formatBytes(selected.bytes) : '—'],
                ['格式', selected.mime || '—'],
              ].map(([label, value]) => (
                <div key={String(label)}>
                  <dt className="text-[11px] text-muted">{label}</dt>
                  <dd className="mt-1 truncate font-medium text-fg" title={String(value)}>{value}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-faint">
              <Badge className="max-w-full"><span className="truncate">{selected.file}</span></Badge>
              {selected.object_url ? (
                <a
                  href={selected.object_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  对象存储地址
                  <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => !open && setPendingDelete(null)}
        title="删除这张图片？"
        description={
          <>
            图片 <span className="mono text-fg">{pendingDelete?.file}</span>{' '}
            会从本地画廊移除，此操作不可撤销（已转存的对象存储文件需在存储侧另行删除）。
          </>
        }
        confirmLabel="删除图片"
        loading={deleting}
        onConfirm={() => void remove()}
      />

      <ConfirmDialog
        open={cleanupOpen}
        onOpenChange={(open) => {
          if (cleaning) return;
          setCleanupOpen(open);
          if (!open) setCleanupPlan(null);
        }}
        title="清理旧版重复图片"
        description={
          cleanupPlan ? (
            <>
              <span className="block">
                将删除 {formatNumber(cleanupPlan.removable)} 张旧版预览图，保留{' '}
                {formatNumber(cleanupPlan.kept)} 张最终图，共 {formatNumber(cleanupPlan.groups)} 组。
              </span>
              <span className="mt-1.5 block text-[11.5px] text-muted">
                只处理首次启动当前版本之前生成的图片；同一提示词、250ms 内成对出现的图片会删除较早的一张。
              </span>
              {cleanupPlan.skippedGroups > 0 ? (
                <span className="mt-1.5 block text-[11.5px] text-muted">
                  {formatNumber(cleanupPlan.skippedGroups)} 组数量不成对，已跳过，不会删除。
                </span>
              ) : null}
              {cleanupPlan.sample && cleanupPlan.sample.length > 0 ? (
                <span className="mt-1.5 block break-words rounded-lg bg-surface-2 px-2.5 py-2 text-[11px] text-muted">
                  示例提示词：
                  {cleanupPlan.sample
                    .slice(0, 3)
                    .map((item) => item.prompt)
                    .join(' / ')}
                </span>
              ) : null}
            </>
          ) : null
        }
        confirmLabel="确认清理"
        loading={cleaning}
        onConfirm={() => void applyCleanup()}
      />
    </div>
  );
}
