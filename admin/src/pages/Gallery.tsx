import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Images, RefreshCw, Trash2 } from 'lucide-react';
import { api, errorMessage, type ImageAsset, type ImageDedupeResult } from '@/lib/api';
import { formatBytes, formatDateTime, formatNumber, formatRelative } from '@/lib/format';
import { useAsync } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Label,
  Modal,
  PageHeader,
  Select,
  Skeleton,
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
    setExtra([]);
    setServerOffset(0);
    setHasMore(false);
  }, [range, model, keyId]);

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
  const keyName = (id: string | number | null) => {
    if (id === null || id === undefined) return '—';
    const found = keysQuery.data?.items.find((key) => key.id === id);
    return found ? found.name : `#${id}`;
  };

  const reload = () => {
    setExtra([]);
    setHasMore(false);
    images.reload();
  };

  const loadMore = async () => {
    if (loadingMore || !images.data) return;
    setLoadingMore(true);
    try {
      const result = await api.images({
        limit: PAGE_SIZE,
        offset: serverOffset,
        key_id: keyId || undefined,
        model: model || undefined,
        from: RANGES.find((item) => item.id === range)?.ms
          ? Date.now() - (RANGES.find((item) => item.id === range)?.ms ?? 0)
          : undefined,
      });
      setExtra((prev) => [...prev, ...result.items]);
      const nextOffset = serverOffset + result.items.length;
      setServerOffset(nextOffset);
      setHasMore(result.items.length > 0 && nextOffset < total);
    } catch (err) {
      toast.error('加载更多失败', errorMessage(err));
    } finally {
      setLoadingMore(false);
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.deleteImage(pendingDelete.id);
      toast.success('图片已删除', pendingDelete.file);
      setPendingDelete(null);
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
        title="图片画廊"
        description="生成图片与元数据；点击图片查看详情，原图可下载或删除。"
        actions={
          <>
            <a
              href="/"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12.5px] text-muted transition-colors hover:bg-surface-2 hover:text-fg"
            >
              公开画廊
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </a>
            <Button
              size="sm"
              variant="secondary"
              loading={images.refreshing}
              onClick={reload}
              icon={<RefreshCw className="h-3.5 w-3.5" />}
            >
              刷新
            </Button>
            <Button
              size="sm"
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

      <Card className="mb-4">
        <div className="flex flex-col gap-4 p-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="mb-2 text-[12px] font-medium text-muted">时间范围</p>
            <Tabs
              items={RANGES.map((item) => ({ id: item.id, label: item.label }))}
              value={range}
              onChange={(value) => setRange(value as Range)}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:w-[440px]">
            <div>
              <Label htmlFor="gallery-model">模型</Label>
              <Select
                id="gallery-model"
                value={model}
                onChange={(event) => setModel(event.target.value)}
              >
                <option value="">全部模型</option>
                {(modelsQuery.data?.items ?? []).map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name || item.id}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="gallery-key">API 密钥</Label>
              <Select
                id="gallery-key"
                value={keyId}
                onChange={(event) => setKeyId(event.target.value)}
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
        <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-[11.5px] text-faint">
          <span>
            共 {formatNumber(total)} 张图片{items.length > 0 ? `，已显示 ${formatNumber(items.length)} 张` : ''}
          </span>
          {(model || keyId || range !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setModel('');
                setKeyId('');
                setRange('all');
              }}
              className="text-muted hover:text-fg"
            >
              清除筛选
            </button>
          )}
        </div>
      </Card>

      {images.status === 'error' && !images.data ? (
        <Card>
          <ErrorState title="图片列表加载失败" error={images.error} onRetry={reload} />
        </Card>
      ) : images.status === 'loading' && !images.data ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="card overflow-hidden">
              <Skeleton className="aspect-square w-full rounded-none" />
              <div className="space-y-2 p-3">
                <Skeleton className="h-3 w-3/4" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon={Images}
            title="还没有图片"
            description="生成图片后会自动保存到本地画廊；如果在配置中心开启了对象存储，还会同步转存一份。"
          />
        </Card>
      ) : (
        <>
          <div className="columns-2 gap-4 sm:columns-3 xl:columns-4">
            {items.map((item) => (
              <figure key={item.id} className="mb-4 break-inside-avoid">
                <button
                  type="button"
                  onClick={() => setSelected(item)}
                  className="group block w-full overflow-hidden rounded-xl border border-line bg-surface-2 shadow-card"
                  aria-label={`查看图片：${item.prompt || item.file}`}
                >
                  <img
                    src={api.imageRawUrl(item.id)}
                    alt={item.prompt || item.file}
                    loading="lazy"
                    decoding="async"
                    className="w-full transition-transform duration-200 group-hover:scale-[1.01]"
                  />
                </button>
                <figcaption className="mt-2 px-0.5">
                  <p className="line-clamp-2 text-[12px] leading-5 text-fg">
                    {item.prompt || '（无提示词）'}
                  </p>
                  <p className="mt-1 truncate text-[11px] text-faint">
                    {item.model || '未知模型'} · {formatRelative(item.created_at)}
                  </p>
                </figcaption>
              </figure>
            ))}
          </div>

          {hasMore ? (
            <div className="mt-4 flex justify-center">
              <Button variant="secondary" loading={loadingMore} onClick={() => void loadMore()}>
                加载更多
              </Button>
            </div>
          ) : null}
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
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 text-[13px] font-medium text-fg transition-colors hover:bg-surface-2"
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
          <div className="space-y-4">
            <div className="overflow-hidden rounded-xl border border-line bg-surface-2">
              <img
                src={api.imageRawUrl(selected.id)}
                alt={selected.prompt || selected.file}
                className="mx-auto max-h-[52vh] w-auto"
              />
            </div>
            <div>
              <p className="text-[11.5px] text-faint">提示词</p>
              <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-6 text-fg">
                {selected.prompt || '（无）'}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-xl border border-line bg-surface-2 px-3.5 py-3 text-[12px] sm:grid-cols-3">
              {[
                ['模型', selected.model || '—'],
                ['尺寸', selected.width && selected.height ? `${selected.width} × ${selected.height}` : '—'],
                ['API 密钥', keyName(selected.key_id)],
                ['代理', selected.proxy_id ?? '—'],
                ['大小', selected.bytes != null ? formatBytes(selected.bytes) : '—'],
                ['格式', selected.mime || '—'],
              ].map(([label, value]) => (
                <div key={String(label)}>
                  <p className="text-[11px] text-faint">{label}</p>
                  <p className="mt-0.5 truncate text-fg">{value}</p>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-faint">
              <Badge>{selected.file}</Badge>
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
