import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  HardDriveUpload,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { api, errorMessage, type StorageConfig, type StorageTestResult } from '@/lib/api';
import { useAsync } from '@/lib/hooks';
import { useToast } from '@/lib/toast';
import {
  Badge,
  Button,
  ErrorState,
  Input,
  Label,
  Section,
  Skeleton,
  Switch,
} from '@/components/kit';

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

/** 对象存储配置：把生成图片转存到 S3 兼容存储并返回公网 URL。 */
export function StoragePanel() {
  const toast = useToast();
  const storage = useAsync((signal) => api.storage(signal), []);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<StorageTestResult | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const dirty = useMemo(() => Boolean(form && storage.data && JSON.stringify(form) !== JSON.stringify(formFrom(storage.data))), [form, storage.data]);

  useEffect(() => {
    if (storage.data) setForm(formFrom(storage.data));
  }, [storage.data]);

  const patch = (next: Partial<FormState>) => {
    setForm((prev) => (prev ? { ...prev, ...next } : prev));
  };

  const save = async () => {
    if (!form || saving) return;
    if (form.enabled) {
      const missing: string[] = [];
      if (!form.endpoint.trim()) missing.push('Endpoint');
      if (!form.bucket.trim()) missing.push('Bucket');
      if (!form.accessKeyId.trim()) missing.push('Access Key ID');
      if (!form.secretAccessKey && (!storage.data?.hasSecret || form.clearSecret)) missing.push('Secret Access Key');
      if (missing.length > 0) {
        toast.error('配置不完整', `请填写：${missing.join('、')}`);
        return;
      }
    }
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
      setTestResult(null);
      toast.success('对象存储配置已保存', form.enabled ? '新生成的图片会转存到对象存储' : '已关闭转存');
    } catch (err) {
      toast.error('保存失败', errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    if (testing) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testStorage();
      setTestResult(res.result);
      if (res.result.ok) {
        toast.success('测试上传成功', res.result.publicReachable === false ? '但公网地址暂时不可访问' : res.result.url);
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

  const configured =
    storage.data?.enabled &&
    Boolean(storage.data.endpoint && storage.data.bucket && storage.data.accessKeyId && storage.data.hasSecret);

  return (
    <Section
      title={
        <span className="flex flex-wrap items-center gap-2">
          <CloudUpload className="h-4 w-4 text-accent" aria-hidden />
          对象存储
          {storage.data?.enabled ? <Badge tone="green">已开启</Badge> : <Badge>未开启</Badge>}
          {storage.data?.enabled && !configured ? <Badge tone="amber">待补全配置</Badge> : null}
          {dirty ? <Badge tone="blue">未保存</Badge> : null}
        </span>
      }
      description="连接 S3、Cloudflare R2 或 MinIO。图片仍会进入本地画廊，API 优先返回对象存储公网地址。"
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            loading={testing}
            onClick={() => void test()}
            icon={<HardDriveUpload className="h-3.5 w-3.5" />}
            disabled={!storage.data || dirty || saving}
            title={dirty ? '请先保存配置再测试' : undefined}
          >
            测试上传
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={saving}
            onClick={() => void save()}
            disabled={!form || !dirty || testing}
          >
            保存配置
          </Button>
        </>
      }
    >
      {storage.status === 'error' && !form ? (
        <ErrorState title="对象存储配置加载失败" error={storage.error} onRetry={storage.reload} />
      ) : !form ? (
        <div className="space-y-4">
          {Array.from({ length: 3 }).map((_, index) => (
            <div key={index}>
              <Skeleton className="h-3 w-24" />
              <Skeleton className="mt-2 h-10 w-full max-w-xl" />
            </div>
          ))}
        </div>
      ) : (
        <fieldset disabled={saving} className="min-w-0 space-y-5 border-0 p-0">
          {storage.data?.enabled && !configured ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-warn/25 bg-warn-soft px-3.5 py-2.5 text-[12px] leading-5 text-warn">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>对象存储已开启但配置不完整，当前不会转存；补全 Endpoint、Bucket、Access Key 与 Secret Key 后保存。</span>
            </div>
          ) : null}

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3.5 py-3">
            <span>
              <span className="block text-[12.5px] font-medium text-fg">启用对象存储转存</span>
              <span className="mt-0.5 block text-[11.5px] leading-4 text-muted">
                关闭时图片只保存在本地，接口返回网关自己的 /files 地址。
              </span>
            </span>
            <Switch
              checked={form.enabled}
              onCheckedChange={(value) => patch({ enabled: value })}
              label="启用对象存储"
            />
          </label>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <Label htmlFor="storage-endpoint">Endpoint</Label>
              <Input
                id="storage-endpoint"
                value={form.endpoint}
                onChange={(event) => patch({ endpoint: event.target.value })}
                placeholder="https://<accountid>.r2.cloudflarestorage.com 或 https://s3.us-east-1.amazonaws.com"
                className="mono text-[12px]"
              />
              <p className="mt-1.5 text-[11.5px] text-faint">
                AWS S3 填区域端点；R2 / MinIO 填各自的 S3 兼容端点。
              </p>
            </div>

            <div>
              <Label htmlFor="storage-region">Region</Label>
              <Input
                id="storage-region"
                value={form.region}
                onChange={(event) => patch({ region: event.target.value })}
                placeholder="auto / us-east-1"
                className="mono text-[12px]"
              />
              <p className="mt-1.5 text-[11.5px] text-faint">R2 用 auto；AWS 用实际区域。</p>
            </div>

            <div>
              <Label htmlFor="storage-bucket">Bucket</Label>
              <Input
                id="storage-bucket"
                value={form.bucket}
                onChange={(event) => patch({ bucket: event.target.value })}
                placeholder="duck2api"
                className="mono text-[12px]"
              />
            </div>

            <div>
              <Label htmlFor="storage-ak">Access Key ID</Label>
              <Input
                id="storage-ak"
                value={form.accessKeyId}
                onChange={(event) => patch({ accessKeyId: event.target.value })}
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
                onChange={(event) => patch({ secretAccessKey: event.target.value, clearSecret: false })}
                autoComplete="new-password"
                placeholder={storage.data?.hasSecret ? '已保存，留空表示保持不变' : '请输入 Secret Access Key'}
                className="mono text-[12px]"
              />
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <p className="text-[11.5px] text-faint">密钥只保存在服务端，永远不会回显。</p>
                {storage.data?.hasSecret ? (
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-muted">
                    <input
                      type="checkbox"
                      checked={form.clearSecret}
                      onChange={(event) => patch({ clearSecret: event.target.checked, secretAccessKey: '' })}
                      className="h-3.5 w-3.5 accent-danger"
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
                onChange={(event) => patch({ publicBaseUrl: event.target.value })}
                placeholder="https://cdn.example.com"
                className="mono text-[12px]"
              />
              <p className="mt-1.5 break-all text-[11.5px] text-faint">
                返回给客户端的 URL 前缀：<span className="mono">{form.publicBaseUrl || '（由 Endpoint 推导）'}</span>
                /{form.keyPrefix.replace(/^\/+/, '')}…
              </p>
            </div>

            <div className={advanced ? undefined : 'hidden'}>
              <Label htmlFor="storage-prefix">对象 Key 前缀</Label>
              <Input
                id="storage-prefix"
                value={form.keyPrefix}
                onChange={(event) => patch({ keyPrefix: event.target.value })}
                placeholder="duckai/"
                className="mono text-[12px]"
              />
            </div>

            <div className={advanced ? undefined : 'hidden'}>
              <Label htmlFor="storage-cache">Cache-Control</Label>
              <Input
                id="storage-cache"
                value={form.cacheControl}
                onChange={(event) => patch({ cacheControl: event.target.value })}
                placeholder="public, max-age=31536000, immutable"
                className="mono text-[12px]"
              />
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-line pt-4"><div><p className="text-[12px] font-semibold text-fg">高级存储选项</p><p className="mt-1 text-[11px] text-faint">路径风格、对象前缀和上传失败策略。</p></div><Switch checked={advanced} onCheckedChange={setAdvanced} label="显示高级存储选项" /></div>

          <div className={advanced ? 'grid grid-cols-1 gap-3 md:grid-cols-2' : 'hidden'}>
            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3.5 py-3">
              <span>
                <span className="block text-[12.5px] font-medium text-fg">Path Style 访问</span>
                <span className="mt-0.5 block text-[11.5px] leading-4 text-muted">
                  MinIO / 自建网关一般需要开启；AWS S3 / R2 可关闭。
                </span>
              </span>
              <Switch
                checked={form.pathStyle}
                onCheckedChange={(value) => patch({ pathStyle: value })}
                label="Path Style 访问"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-surface-2 px-3.5 py-3">
              <span>
                <span className="block text-[12.5px] font-medium text-fg">上传失败时回退本地地址</span>
                <span className="mt-0.5 block text-[11.5px] leading-4 text-muted">
                  开启：转存失败仍返回网关 /files 地址；关闭：接口直接报错，避免返回非对象存储链接。
                </span>
              </span>
              <Switch
                checked={form.fallbackLocal}
                onCheckedChange={(value) => patch({ fallbackLocal: value })}
                label="上传失败回退本地"
              />
            </label>
          </div>

          {testResult ? (
            <div
              className={
                testResult.ok
                  ? 'rounded-xl border border-success/20 bg-success-soft px-3.5 py-3 text-[12px]'
                  : 'rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-3 text-[12px]'
              }
            >
              <p className={testResult.ok ? 'flex items-center gap-1.5 font-medium text-success' : 'flex items-center gap-1.5 font-medium text-danger'}>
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

          <p className="flex items-start gap-1.5 text-[11.5px] leading-4 text-faint">
            <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            「测试上传」会使用已保存的配置写入一张 1×1 测试图片并立即探测公网地址；修改字段后请先点「保存配置」再测试。
            对象存储读取权限需在存储侧设为公开可读（或绑定 CDN 域名）。
          </p>
        </fieldset>
      )}
    </Section>
  );
}
