import { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';
import { api, errorMessage } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  CopyButton,
} from '@/components/kit';

function sourceLabel(source: string): string {
  if (source === 'env') return '环境变量';
  if (source === 'memory') return '运行时内存';
  if (source === 'file') return 'data/api_key 文件';
  if (source.includes('(generated)')) return '自动生成的文件';
  if (source.includes('api_key') || source.startsWith('/')) return 'data/api_key 文件';
  return source;
}

/** 「内置兼容密钥」卡片：默认遮罩，显示完整密钥需要二次确认，30 秒后自动遮回。 */
export function LegacyKeyCard() {
  const toast = useToast();
  const legacy = useAsync((signal) => api.legacyKey(signal), []);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [revealed, setRevealed] = useState<{ key: string; until: number } | null>(null);
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    if (!revealed) {
      setRemaining(0);
      return undefined;
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((revealed.until - Date.now()) / 1000));
      setRemaining(left);
      if (left === 0) setRevealed(null);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [revealed]);

  const reveal = async () => {
    setRevealing(true);
    try {
      const result = await api.revealLegacyKey();
      setRevealed({ key: result.key, until: Date.now() + 30_000 });
      setConfirmOpen(false);
      toast.success('已显示完整密钥', '30 秒后自动隐藏，本次操作会记录审计日志');
    } catch (err) {
      toast.error('显示失败', errorMessage(err));
    } finally {
      setRevealing(false);
    }
  };

  if (legacy.status === 'error' || !legacy.data || !legacy.data.present) return null;

  const label = sourceLabel(legacy.data.source);

  return (
    <Card className="mb-4 border-warn/25 bg-warn-soft/40">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-warn/10 text-warn">
            <KeyRound className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13px] font-semibold text-fg">内置兼容密钥</h3>
              <span title={legacy.data.source}>
                <Badge tone="amber">{label}</Badge>
              </span>
            </div>
            <p className="mt-1 text-[12px] leading-5 text-muted">
              {legacy.data.note ?? '用于兼容旧调用方；显示完整明文会写入审计日志，请仅用于迁移。'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span className="mono rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[11.5px] text-muted">
            {revealed ? revealed.key : legacy.data.preview}
          </span>
          {revealed ? (
            <>
              <CopyButton
                text={revealed.key}
                label="复制"
                onCopied={() => toast.success('已复制到剪贴板')}
              />
              <Button
                size="sm"
                variant="ghost"
                icon={<EyeOff className="h-3.5 w-3.5" />}
                onClick={() => setRevealed(null)}
              >
                隐藏{remaining > 0 ? `（${remaining}s）` : ''}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              icon={<Eye className="h-3.5 w-3.5" />}
              onClick={() => setConfirmOpen(true)}
            >
              显示完整密钥
            </Button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="显示内置兼容密钥？"
        description="完整密钥会在页面明文展示 30 秒，服务端会记录一条审计日志。迁移完成后建议停用该密钥。"
        confirmLabel="显示密钥"
        loading={revealing}
        danger={false}
        onConfirm={() => void reveal()}
      />
    </Card>
  );
}
