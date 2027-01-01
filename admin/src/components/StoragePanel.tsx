import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudUpload,
  HardDriveUpload,
  Info,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { api, errorMessage, type StorageConfig, type StorageTestResult } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import { Button } from '@/components/ui/Button';
import { Input, Label, Switch } from '@/components/ui/Field';
import { ErrorState, Skeleton } from '@/components/ui/Feedback';
import { Badge, Card } from '@/components/ui/Surface';

interface FormState {
  enabled: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  clearSecret: boolean;
  publicBaseUrl: string;
  keyPrefix: string;
  pathStyle: boolean;
  cacheControl: string;
  fallbackLocal: boolean;
}

function formFrom(config: StorageConfig): FormState {
  return {
    enabled: config.enabled,
    endpoint: config.endpoint,
    region: config.region || 'auto',
    bucket: config.bucket,
    accessKeyId: config.accessKeyId,
    secretAccessKey: '',
    clearSecret: false,
    publicBaseUrl: config.publicBaseUrl,
    keyPrefix: config.keyPrefix,
    pathStyle: config.pathStyle,
    cacheControl: config.cacheControl,
    fallbackLocal: config.fallbackLocal,
  };
}

/** 对象存储配置：生成图转存到 S3 兼容存储并返回公网 URL。 */
export function StoragePanel() {
  const toast = useToast();
  const storage = useAsync((signal) => api.storage(signal), []);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<StorageTestResult | null>(null);

  useEffect(() => {
    if (storage.data) setForm(formFrom(storage.data));
  }, [storage.data]);

  const patch = (next: Partial<FormState>) => {
    setForm((prev) => (prev ? { ...prev, ...next } : prev));
  };

  const save = async () => {
    if (!form) return;
    setSaving(true);
    try {
      const payload: Parameters<typeof api.updateStorage>[0] = {
        enabled: form.enabled,
        endpoint: form.endpoint,
        region: form.region,
        bucket: form.bucket,
        accessKeyId: form.accessKeyId,
        publicBaseUrl: form.publicBaseUrl,
        keyPrefix: form.keyPrefix,
        pathStyle: form.pathStyle,
        cacheControl: form.cacheControl,
        fallbackLocal: form.fallbackLocal,
      };
      if (form.secretAccessKey) payload.secretAccessKey = form.secretAccessKey;
      if (form.clearSecret) payload.clearSecret = true;
      const res = await api.updateStorage(payload);
      if (res.item) {
        storage.setData(res.item);
        setForm(formFrom(res.item));
      }
      toast.success('对象存储配置已保存', form.enabled ? '新生成的图片会转存到对象存储' : '已关闭转存');
    } catch (err) {
      toast.error('保存失败', errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testStorage();
      setTestResult(res.result);
      if (res.result.ok) {
        toast.success('测试上传成功', res.result.url);
      } else {
        toast.error('测试上传失败', res.result.error ?? '请检查配置与公网地址');
      }
    } catch (err) {
      const message = errorMessage(err);
      setTestResult({ ok: false, error: message });
      toast.error('测试上传失败', message);
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card className="mb-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-fg">
            <CloudUpload className="h-4 w-4 text-faint" aria-hidden />
            对象存储
            {storage.data?.enabled ? <Badge tone="success">已开启</Badge> : <Badge tone="neutral">未开启</Badge>}
          </h3>
          <p className="mt-1 text-[12px] text-muted">
            生成图片先落本地画廊，再转存到 S3 兼容对象存储（AWS S3 / Cloudflare R2 / MinIO 等），
            API 响应中的 <span className="mono">url</span> 会返回对象存储公网地址。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            loading={testing}
            onClick={() => void test()}
            icon={<HardDriveUpload className="h-3.5 w-3.5" />}
          >
            测试上传
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={saving}
            onClick={() => void save()}
            icon={<ShieldCheck className="h-3.5 w-3.5" />}
          >
            保存配置
          </Button>
        </div>
      </div>

      {storage.status === 'loading' && !form ? (
        <div className="space-y-4 px-5 py-5">
          {[0, 1, 2].map((i) => (
            <div key={i}>
              <Skeleton className="h-3 w-24" />
              <Skeleton className="mt-2 h-9 w-full max-w-md" />
            </div>
          ))}
        </div>
      ) : storage.status === 'error' && !form ? (
        <ErrorState title="对象存储配置加载失败" error={storage.error} onRetry={storage.reload} />
      ) : form ? (
        <div className="space-y-5 px-5 py-5">
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-white/[0.02] px-3.5 py-3">
            <span>
              <span className="block text-[12.5px] text-fg">启用转存到对象存储</span>
              <span className="mt-0.5 block text-[11px] text-faint">
                关闭时图片只保存在本地，接口返回网关自己的 /files 地址。
              </span>
            </span>
            <Switch checked={form.enabled} onCheckedChange={(v) => patch({ enabled: v })} label="启用对象存储" />
          </label>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <Label htmlFor="storage-endpoint">Endpoint</Label>
              <Input
                id="storage-endpoint"
                value={form.endpoint}
                onChange={(e) => patch({ endpoint: e.target.value })}
                placeholder="https://<accountid>.r2.cloudflarestorage.com 或 https://s3.us-east-1.amazonaws.com"
                className="mono text-[12px]"
              />
              <p className="mt-1.5 text-[11px] text-faint">
                AWS S3 可填区域端点；R2 / MinIO 填各自的 S3 兼容端点。
              </p>
            </div>

            <div>
              <Label htmlFor="storage-region">Region</Label>
              <Input
                id="storage-region"
                value={form.region}
                onChange={(e) => patch({ region: e.target.value })}
                placeholder="auto / us-east-1"
                className="mono text-[12px]"
              />
              <p className="mt-1.5 text-[11px] text-faint">R2 用 auto；AWS 用实际区域。</p>
            </div>

            <div>
              <Label htmlFor="storage-bucket">Bucket</Label>
              <Input
                id="storage-bucket"
                value={form.bucket}
                onChange={(e) => patch({ bucket: e.target.value })}
                placeholder="duckai-images"
                className="mono text-[12px]"
              />
            </div>

            <div>
              <Label htmlFor="storage-ak">Access Key ID</Label>
              <Input
                id="storage-ak"
                value={form.accessKeyId}
                onChange={(e) => patch({ accessKeyId: e.target.value })}
                autoComplete="off"
                spellCheck={false}
                className="mono text-[12px]"
              />
            </div>

            <div>
              <Label htmlFor="storage-sk">Secret Access Key</Label>
              <Input
                id="storage-sk"
                type="password"
                value={form.secretAccessKey}
                onChange={(e) => patch({ secretAccessKey: e.target.value, clearSecret: false })}
                autoComplete="new-password"
                placeholder={storage.data?.hasSecret ? '已保存，留空表示保持不变' : '请输入 Secret Access Key'}
                className="mono text-[12px]"
              />
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <p className="text-[11px] text-faint">密钥只保存在服务端，永远不会回显。</p>
                {storage.data?.hasSecret ? (
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-muted">
                    <input
                      type="checkbox"
                      checked={form.clearSecret}
                      onChange={(e) => patch({ clearSecret: e.target.checked, secretAccessKey: '' })}
                      className="accent-danger"
                    />
                    清除已保存密钥
                  </label>
                ) : null}
              </div>
            </div>

            <div className="md:col-span-2">
              <Label htmlFor="storage-public">公网访问前缀（Public Base URL）</Label>
              <Input
                id="storage-public"
                value={form.publicBaseUrl}
                onChange={(e) => patch({ publicBaseUrl: e.target.value })}
                placeholder="https://cdn.example.com"
                className="mono text-[12px]"
              />
              <p className="mt-1.5 text-[11px] text-faint">
                返回给客户端的 URL 前缀：<span className="mono">{form.publicBaseUrl || '（由 endpoint 推导）'}</span>
                /{form.keyPrefix.replace(/^\/+/, '')}…
              </p>
            </div>

            <div>
              <Label htmlFor="storage-prefix">对象 Key 前缀</Label>
              <Input
                id="storage-prefix"
                value={form.keyPrefix}
                onChange={(e) => patch({ keyPrefix: e.target.value })}
                placeholder="duckai/"
                className="mono text-[12px]"
              />
            </div>

            <div>
              <Label htmlFor="storage-cache">Cache-Control</Label>
              <Input
                id="storage-cache"
                value={form.cacheControl}
                onChange={(e) => patch({ cacheControl: e.target.value })}
                placeholder="public, max-age=31536000, immutable"
                className="mono text-[12px]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-white/[0.02] px-3.5 py-3">
              <span>
                <span className="block text-[12.5px] text-fg">Path Style 访问</span>
                <span className="mt-0.5 block text-[11px] text-faint">
                  MinIO / 自建网关一般需要开启；AWS S3 / R2 可关闭。
                </span>
              </span>
              <Switch checked={form.pathStyle} onCheckedChange={(v) => patch({ pathStyle: v })} label="Path Style 访问" />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-white/[0.02] px-3.5 py-3">
              <span>
                <span className="block text-[12.5px] text-fg">上传失败时回退本地地址</span>
                <span className="mt-0.5 block text-[11px] text-faint">
                  开启：转存失败仍返回网关 /files 地址；关闭：接口直接报错，避免拿到非对象存储链接。
                </span>
              </span>
              <Switch
                checked={form.fallbackLocal}
                onCheckedChange={(v) => patch({ fallbackLocal: v })}
                label="上传失败回退本地"
              />
            </label>
          </div>

          {testResult ? (
            <div
              className={
                testResult.ok
                  ? 'rounded-xl border border-accent/25 bg-accent/10 px-3.5 py-3 text-[12px]'
                  : 'rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-3 text-[12px]'
              }
            >
              <p className={testResult.ok ? 'flex items-center gap-1.5 text-accent' : 'flex items-center gap-1.5 text-danger'}>
                {testResult.ok ? (
                  <CheckCircle2 className="h-4 w-4" aria-hidden />
                ) : (
                  <XCircle className="h-4 w-4" aria-hidden />
                )}
                {testResult.ok ? '上传成功' : testResult.error || '上传失败'}
              </p>
              {testResult.url ? (
                <p className="mono mt-1.5 break-all text-[11px] text-muted">
                  {testResult.publicReachable === false
                    ? `公网地址暂时访问不到（HTTP ${testResult.publicStatus ?? '—'}）：${testResult.url}`
                    : testResult.url}
                </p>
              ) : null}
            </div>
          ) : null}

          <p className="flex items-start gap-1.5 text-[11px] text-faint">
            <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
            「测试上传」会使用<strong className="text-muted">已保存的配置</strong>写入一张 1×1 测试图片并立即探测公网地址，
            修改字段后请先点「保存配置」再测试；对象存储的读取权限需在存储侧设为公开可读（或绑定 CDN 域名）。
          </p>
        </div>
      ) : null}
    </Card>
  );
}
