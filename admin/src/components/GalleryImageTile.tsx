import { memo, useState } from 'react';
import { ImageOff, Maximize2 } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatDateTime, formatRelative } from '@/lib/format';
import { Skeleton } from '@/components/kit';

interface GalleryImage {
  id: string | number;
  file: string;
  prompt: string | null;
  model: string | null;
  width: number | null;
  height: number | null;
  created_at: number;
}

export const GalleryImageTile = memo(function GalleryImageTile({
  image,
  src,
  index,
  onSelect,
  showCaption = true,
}: {
  image: GalleryImage;
  src: string;
  index: number;
  onSelect: (index: number) => void;
  showCaption?: boolean;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = failedSrc === src;
  const hasDimensions = Boolean(image.width && image.height && image.width > 0 && image.height > 0);

  return (
    <figure className="mb-5 break-inside-avoid overflow-hidden rounded-2xl border border-line bg-surface p-2 shadow-card transition-shadow hover:shadow-md motion-reduce:transition-none">
      <button
        type="button"
        onClick={() => onSelect(index)}
        className="group relative block w-full overflow-hidden rounded-xl bg-surface-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
        style={{ aspectRatio: hasDimensions ? `${image.width} / ${image.height}` : '1 / 1' }}
        aria-label={`查看图片：${image.prompt || image.file}`}
      >
        {src && !failed ? (
          <img
            src={src}
            alt={image.prompt || image.file || '生成图片'}
            width={hasDimensions ? image.width! : undefined}
            height={hasDimensions ? image.height! : undefined}
            loading="lazy"
            decoding="async"
            onError={() => setFailedSrc(src)}
            className="absolute inset-0 h-full w-full object-contain transition-transform duration-500 group-hover:scale-[1.025] motion-reduce:transform-none motion-reduce:transition-none"
          />
        ) : (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center text-faint">
            <ImageOff className="h-7 w-7" strokeWidth={1.5} aria-hidden />
            <span className="text-[12px]">{failed ? '图片暂时无法显示' : '暂无图片预览'}</span>
          </span>
        )}
        <span
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-fg/30 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
          aria-hidden
        />
        <span
          className="pointer-events-none absolute right-3 top-3 flex h-8 w-8 translate-y-1 items-center justify-center rounded-full border border-line/60 bg-surface/95 text-fg opacity-0 shadow-sm transition duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 motion-reduce:transform-none motion-reduce:transition-none"
          aria-hidden
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </span>
        {hasDimensions ? (
          <span
            className="pointer-events-none absolute bottom-3 left-3 rounded-full bg-surface/95 px-2.5 py-1 text-[10px] font-medium text-fg opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
            aria-hidden
          >
            {image.width} × {image.height}
          </span>
        ) : null}
      </button>
      {showCaption ? (
        <figcaption className="px-2 pb-2 pt-3">
          <p className="line-clamp-2 break-words text-[13px] leading-[1.7] text-fg">
            {image.prompt || '（无提示词）'}
          </p>
          <div className="mt-3 flex min-w-0 items-center justify-between gap-2 border-t border-line/70 pt-2.5 text-[10.5px] text-muted">
            <span className="truncate">{image.model || '未知模型'}</span>
            <time
              className="shrink-0 text-faint"
              dateTime={image.created_at > 0 ? new Date(image.created_at).toISOString() : undefined}
              title={formatDateTime(image.created_at)}
            >
              {formatRelative(image.created_at)}
            </time>
          </div>
        </figcaption>
      ) : null}
    </figure>
  );
});

export function GalleryImageSkeleton({ index = 0 }: { index?: number }) {
  return (
    <div
      className="mb-5 break-inside-avoid overflow-hidden rounded-2xl border border-line bg-surface p-2 shadow-card"
      aria-hidden
    >
      <Skeleton
        className={cn(
          'w-full rounded-xl',
          index % 3 === 0 ? 'aspect-[4/5]' : index % 3 === 1 ? 'aspect-square' : 'aspect-[5/4]',
        )}
      />
      <div className="space-y-2.5 px-2 pb-2 pt-4">
        <Skeleton className="h-3 w-5/6" />
        <Skeleton className="h-3 w-2/3" />
        <div className="flex justify-between border-t border-line/70 pt-2.5">
          <Skeleton className="h-2.5 w-1/3" />
          <Skeleton className="h-2.5 w-1/4" />
        </div>
      </div>
    </div>
  );
}
