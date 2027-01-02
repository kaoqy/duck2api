/**
 * 管理后台 HTTP 客户端（见 docs/CONTRACTS.md §5）。
 * - 同源 cookie 会话：credentials: 'same-origin'
 * - 401 统一广播 admin:unauthorized（App 负责跳 /admin/login）
 * - 错误体形如 {error:{message,code}}，非 2xx 抛 ApiError
 */

export const UNAUTHORIZED_EVENT = 'admin:unauthorized';

export interface ApiErrorBody {
  error?: { message?: string; code?: string; [k: string]: unknown };
  attemptsLeft?: number;
  retryAfter?: number;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: ApiErrorBody;

  constructor(status: number, message: string, code: string, body: ApiErrorBody = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export interface Bootstrap {
  needsSetup: boolean;
  authed: boolean;
  version: string;
}

export interface AdminKey {
  id: string;
  name: string;
  prefix: string;
  created_at: number;
  last_used_at: number | null;
  quota_daily: number | null;
  expires_at: number | null;
  disabled: boolean;
  request_count: number;
  quota_used_today: number;
}

export interface ImageAsset {
  id: string;
  file: string;
  prompt: string;
  model: string;
  width: number;
  height: number;
  key_id: string | number | null;
  proxy_id: string | number | null;
  created_at: number;
  bytes?: number | null;
  mime?: string | null;
  duration_ms?: number | null;
  object_url?: string | null;
}

export interface ImageDedupeSample {
  id: string | number;
  file: string;
  prompt: string;
  created_at: number;
}

export interface ImageDedupeResult {
  ok: boolean;
  dryRun: boolean;
  cutoffAt: number;
  scanned: number;
  candidates: number;
  groups: number;
  skippedGroups: number;
  removable: number;
  kept: number;
  sample?: ImageDedupeSample[];
  removed?: number;
  fileErrors?: number;
}

export interface ProxyHealth {
  ok: boolean;
  latency_ms: number | null;
  checked_at: number | null;
  error: string | null;
  /** 可选：延迟采样历史（mock / 未来后端可提供），用于 sparkline */
  history?: number[];
}

export interface ProxyStats {
  requests: number;
  successRate: number;
  avgLatencyMs: number;
  todayBytes: number;
}

export interface ProxyNode {
  id: string;
  label: string;
  host: string;
  port: number;
  type: string;
  username: string | null;
  weight: number;
  enabled: boolean;
  priority: number;
  fail_count: number;
  success_count: number;
  last_failure_at: number | null;
  last_success_at: number | null;
  cooldown_until: number;
  subscription_id: number | null;
  source: 'manual' | 'subscription';
  health: ProxyHealth;
  stats: ProxyStats;
}

export interface ProxySubscription {
  id: number;
  name: string;
  url: string;
  enabled: boolean;
  interval_sec: number;
  user_agent: string | null;
  last_fetch_at: number | null;
  last_success_at: number | null;
  last_error: string | null;
  last_count: number;
  next_fetch_at: number | null;
  proxy_count: number;
  syncing: boolean;
  created_at: number | null;
  updated_at: number | null;
}

export interface StorageConfig {
  enabled: boolean;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  hasSecret: boolean;
  publicBaseUrl: string;
  keyPrefix: string;
  pathStyle: boolean;
  cacheControl: string;
  fallbackLocal: boolean;
  updatedAt: number | null;
}

export interface StorageTestResult {
  ok: boolean;
  missing?: boolean;
  error?: string;
  key?: string;
  url?: string;
  uploadStatus?: number;
  publicStatus?: number;
  publicReachable?: boolean;
  publicError?: string | null;
}

export interface UpstreamStat {
  id: string;
  name: string;
  requests: number;
  successRate: number;
}

export interface SeriesPoint {
  t: number;
  requests: number;
  errors: number;
  latencyP95: number;
}

export interface LaneSnapshot {
  active: number;
  waiting: number;
  max: number;
}

export interface Stats {
  window: string;
  requests: number;
  successRate: number;
  p50Ms: number;
  p95Ms: number;
  chatCount: number;
  imageCount: number;
  tokensEst: { value: number; estimated: boolean };
  queueP95Ms: number;
  inflight: number;
  queueDepth: number;
  queueMax: number;
  lanes: { chat: LaneSnapshot; image: LaneSnapshot };
  upstreams: UpstreamStat[];
  series: SeriesPoint[];
}

export interface RequestRow {
  id: string;
  ts: number;
  request_id?: string | null;
  method?: string | null;
  kind: 'chat' | 'image' | 'other';
  path: string;
  status: number;
  stream?: boolean;
  queue_ms: number;
  upstream_ms: number;
  total_ms: number;
  client_wait_ms?: number | null;
  retry_count?: number;
  key_id: string | number | null;
  key_name: string | null;
  proxy_id: string | number | null;
  model?: string | null;
  error_code: string | null;
  err_msg?: string | null;
  tokens_est?: number | null;
  resp_bytes?: number | null;
}

export interface RequestSummary {
  total: number;
  ok: number;
  failed: number;
  statuses: { status: number; count: number }[];
  errors: { code: string; count: number }[];
}

export interface LogRow {
  ts: number;
  level: string;
  msg: string;
  fields: Record<string, unknown> | null;
}

export type SettingType = 'int' | 'bool' | 'string' | 'enum';

export interface SettingGroup {
  id: string;
  label: string;
  desc?: string;
}

export interface SettingItem {
  key: string;
  /** 所属分组 id（新接口提供；缺失时前端按 key 前缀降级推导） */
  group?: string;
  type: SettingType;
  value: string | number | boolean;
  default: string | number | boolean;
  min?: number;
  max?: number;
  unit?: string;
  label: string;
  danger?: boolean;
  restart?: boolean;
  live?: boolean | string;
  env?: boolean | string;
  source?: 'default' | 'env' | 'db' | 'runtime' | string;
  values?: string[];
  /** 新接口的枚举值别名，与 values 二选一 */
  enumValues?: string[] | null;
  /** 一行说明（新接口提供）：这条配置在做什么 / 改动的影响 */
  hint?: string | null;
  description?: string | null;
  /** Optional server hints; older metadata remains supported. */
  common?: boolean;
  advanced?: boolean;
  required?: boolean;
}

export interface SettingsResponse {
  groups?: SettingGroup[];
  items: SettingItem[];
}

export interface SettingError {
  key: string;
  message: string;
}

export interface SettingsBatchResult {
  updated: SettingItem[];
  errors: SettingError[];
}

export interface SystemPaths {
  dataDir?: string;
  dbFile?: string;
  outputDir?: string;
  adminDist?: string;
}

export interface SystemInfo {
  version: string;
  nodeVersion: string;
  platform: string;
  pid: number;
  workers: number;
  uptimeMs: number;
  startedAt: number;
  paths?: SystemPaths;
  db?: {
    sizeBytes?: number;
    walBytes?: number;
    writable?: boolean;
    migrations?: number;
  };
  output?: {
    files?: number;
    bytes?: number;
    retention?: {
      days?: number;
      maxFiles?: number;
      sweepMs?: number;
      publicUrls?: boolean;
    };
  };
  memory?: { rssBytes?: number; heapUsedBytes?: number };
  upstream?: {
    mode?: 'socks' | 'croxy' | string;
    proxies?: { total?: number; alive?: number };
    defaultModel?: string;
  };
  captcha?: { url?: string; ok?: boolean; latencyMs?: number | null; error?: string | null };
  keys?: {
    total?: number;
    legacy?: { present?: boolean; source?: string; preview?: string };
  };
}

export interface ModelInfo {
  id: string;
  name?: string;
  kind?: 'chat' | 'image' | string;
  provider?: string;
  imageGeneration?: boolean;
  webSearch?: boolean;
  sizes?: string[] | null;
  aspectRatios?: string[] | null;
  maxImages?: number;
  supportsEdits?: boolean;
  description?: string | null;
}

export interface RetentionSummary {
  outputDir?: string;
  days?: number;
  maxFiles?: number;
  scanned?: number;
  deletedByAge?: number;
  deletedByCount?: number;
  bytesFreed?: number;
  errors?: number;
  durationMs?: number;
  skipped?: string;
  error?: string;
}

export interface SelfCheckItem {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
  ms?: number;
}

export interface SelfCheckResult {
  ok: boolean;
  checkedAt: number;
  checks: SelfCheckItem[];
}

export interface LegacyKey {
  present: boolean;
  source: 'env' | 'file' | 'memory' | string;
  preview: string;
  note?: string;
}

export interface OnboardingStep {
  id: string;
  label: string;
  done: boolean;
  href: string;
  desc?: string;
  snippet?: string;
}

export interface OnboardingState {
  done: boolean;
  items: OnboardingStep[];
}

export interface Paged<T> {
  items: T[];
  total: number;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** 登录/初始化接口不触发全局 401 跳转 */
  skipAuthRedirect?: boolean;
  query?: Record<string, string | number | undefined | null>;
  /**
   * 边缘代理临时故障（502/503/504）或网络错误时的重试次数。
   * GET 默认重试 2 次；写操作默认不重试，避免重复创建（个别幂等接口会显式指定）。
   */
  retries?: number;
}

function buildQuery(query?: RequestOptions['query']): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

const RETRYABLE_STATUS = new Set([502, 503, 504]);

function errorMessageFor(status: number, parsed: ApiErrorBody): string {
  const fromBody = typeof parsed.error?.message === 'string' ? parsed.error.message : '';
  if (fromBody) return fromBody;
  if (status === 401) return '登录已失效，请重新登录';
  if (status === 429) return '尝试过于频繁，请稍后再试';
  if (status === 502) {
    return '网关暂时不可用（502）。如果域名解析到多个服务器，请检查是否有一台未正常运行';
  }
  if (status === 503) return '服务暂时不可用（503），请稍后重试';
  if (status === 504) return '网关超时（504），请稍后重试';
  return `请求失败（HTTP ${status}）`;
}

async function requestOnce<T>(
  path: string,
  options: RequestOptions,
  payloadText: string | undefined,
): Promise<T> {
  const { method = 'GET', signal, skipAuthRedirect, query } = options;

  let res: Response;
  try {
    res = await fetch(`/admin/api${path}${buildQuery(query)}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: payloadText === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: payloadText,
      signal,
    });
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    throw new ApiError(0, '网络异常，无法连接服务', 'ERR_NETWORK');
  }

  const contentType = res.headers.get('content-type') ?? '';
  const payload: unknown = contentType.includes('application/json')
    ? await res.json().catch(() => ({}))
    : {};

  if (res.status === 401 && !skipAuthRedirect) {
    window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
  }

  if (!res.ok) {
    const parsed = (payload ?? {}) as ApiErrorBody;
    const code = parsed.error?.code ?? `ERR_HTTP_${res.status}`;
    throw new ApiError(res.status, errorMessageFor(res.status, parsed), code, parsed);
  }

  return payload as T;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal } = options;
  const retries = options.retries ?? (method === 'GET' || method === 'PATCH' ? 2 : 0);
  const payloadText = body === undefined ? undefined : JSON.stringify(body);
  let attempt = 0;

  for (;;) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await requestOnce<T>(path, options, payloadText);
    } catch (err) {
      const retryable =
        err instanceof ApiError &&
        ((err.status === 0 && err.code === 'ERR_NETWORK') || RETRYABLE_STATUS.has(err.status));
      if (!retryable || attempt >= retries || signal?.aborted) throw err;
      attempt += 1;
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 160 * attempt));
    }
  }
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function normalizeStats(raw: Partial<Stats> & Record<string, unknown>): Stats {
  const lanes = (raw.lanes ?? {}) as Partial<Stats['lanes']>;
  const lane = (l?: Partial<LaneSnapshot>): LaneSnapshot => ({
    active: num(l?.active),
    waiting: num(l?.waiting),
    max: num(l?.max),
  });
  const tokensEst = (raw.tokensEst ?? {}) as Partial<Stats['tokensEst']>;
  return {
    window: typeof raw.window === 'string' ? raw.window : '24h',
    requests: num(raw.requests),
    successRate: num(raw.successRate),
    p50Ms: num(raw.p50Ms),
    p95Ms: num(raw.p95Ms),
    chatCount: num(raw.chatCount),
    imageCount: num(raw.imageCount),
    tokensEst: { value: num(tokensEst.value), estimated: tokensEst.estimated !== false },
    queueP95Ms: num(raw.queueP95Ms),
    inflight: num(raw.inflight),
    queueDepth: num(raw.queueDepth),
    queueMax: num(raw.queueMax),
    lanes: { chat: lane(lanes.chat), image: lane(lanes.image) },
    upstreams: Array.isArray(raw.upstreams) ? raw.upstreams : [],
    series: Array.isArray(raw.series)
      ? raw.series
          .filter((p) => p && typeof p === 'object')
          .map((p) => {
            const point = p as Partial<SeriesPoint>;
            return {
              t: num(point.t),
              requests: num(point.requests),
              errors: num(point.errors),
              // 空桶的 latencyP95 可能是 null，保留 null 让折线断开而不是画成 0
              latencyP95:
                point.latencyP95 === null || point.latencyP95 === undefined
                  ? null
                  : num(point.latencyP95),
            } as unknown as SeriesPoint;
          })
      : [],
  };
}

export const api = {
  bootstrap: (signal?: AbortSignal) =>
    request<Bootstrap>('/bootstrap', { signal, skipAuthRedirect: true }),

  setup: (payload: { username: string; password: string }, signal?: AbortSignal) =>
    request<{ ok: true }>('/setup', {
      method: 'POST',
      body: payload,
      signal,
      skipAuthRedirect: true,
      retries: 2,
    }),

  login: (payload: { username: string; password: string }, signal?: AbortSignal) =>
    request<{ username: string }>('/login', {
      method: 'POST',
      body: payload,
      signal,
      skipAuthRedirect: true,
      retries: 2,
    }),

  logout: () => request<{ ok: true }>('/logout', { method: 'POST', retries: 2 }),

  me: (signal?: AbortSignal) => request<{ username: string; created_at: number }>('/me', { signal }),

  changePassword: (payload: { current: string; password: string }) =>
    request<{ ok: true }>('/password', { method: 'POST', body: payload }),

  keys: (q?: string, signal?: AbortSignal) =>
    request<{ items: AdminKey[] }>('/keys', { query: { q }, signal }).then((r) => ({
      items: (r.items ?? []).map((k) => ({ ...k, disabled: Boolean(k.disabled) })),
    })),

  createKey: (payload: {
    name: string;
    quota_daily?: number | null;
    expires_at?: number | null;
  }) => request<{ item: AdminKey; key: string }>('/keys', { method: 'POST', body: payload }),

  updateKey: (
    id: string,
    patch: Partial<Pick<AdminKey, 'name' | 'disabled' | 'quota_daily' | 'expires_at'>>,
  ) => request<{ item: AdminKey }>(`/keys/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),

  resetQuota: (id: string) =>
    request<{ item: AdminKey }>(`/keys/${encodeURIComponent(id)}/reset-quota`, { method: 'POST' }),

  deleteKey: (id: string) =>
    request<{ ok: true }>(`/keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  stats: (window: string, signal?: AbortSignal) =>
    request<Stats>('/stats', { query: { window }, signal }).then((r) =>
      normalizeStats(r as unknown as Partial<Stats> & Record<string, unknown>),
    ),

  requests: (
    params: {
      limit?: number;
      offset?: number;
      status?: string;
      kind?: string;
      error_code?: string;
      q?: string;
      proxy_id?: string | number;
      key_id?: string | number;
      since?: number;
      until?: number;
    },
    signal?: AbortSignal,
  ) =>
    request<{ items: RequestRow[]; total: number; summary?: RequestSummary }>('/requests', {
      query: params,
      signal,
    }),

  images: (
    params: {
      limit?: number;
      offset?: number;
      key_id?: string | number;
      model?: string;
      from?: number;
      to?: number;
    },
    signal?: AbortSignal,
  ) =>
    request<Paged<ImageAsset>>('/images', { query: params, signal }).then((r) => ({
      items: r.items ?? [],
      total: num(r.total),
    })),

  imageRawUrl: (id: string) => `/admin/api/images/${encodeURIComponent(id)}/raw`,

  deleteImage: (id: string) =>
    request<{ ok: true }>(`/images/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  dedupeLegacyImages: (apply: boolean) =>
    request<ImageDedupeResult>('/images/dedupe-legacy', {
      method: 'POST',
      body: { apply },
      retries: 0,
    }),

  proxies: (signal?: AbortSignal) =>
    request<{ items: ProxyNode[]; mode: 'socks' | 'croxy'; socksEnabled?: boolean }>('/proxies', {
      signal,
    }).then((r) => ({
      items: (r.items ?? []).map((p) => ({
        ...p,
        enabled: Boolean(p.enabled),
        health: p.health ?? { ok: false, latency_ms: null, checked_at: null, error: null },
        stats: p.stats ?? { requests: 0, successRate: 0, avgLatencyMs: 0, todayBytes: 0 },
      })),
      mode: r.mode === 'croxy' ? ('croxy' as const) : ('socks' as const),
      socksEnabled: r.socksEnabled !== false,
    })),

  createProxy: (payload: {
    label: string;
    host: string;
    port: number;
    type: string;
    username?: string;
    password?: string;
    weight?: number;
    priority?: number;
    enabled?: boolean;
  }) =>
    request<{ item: ProxyNode }>('/proxies', {
      method: 'POST',
      body: payload,
      // 边缘代理 502 时重试；后端对完全相同的节点会去重，重复提交不会产生多条记录
      retries: 3,
    }),

  updateProxy: (
    id: string,
    patch: Partial<{
      label: string;
      host: string;
      port: number;
      type: string;
      username: string;
      password: string;
      weight: number;
      priority: number;
      enabled: boolean;
    }>,
  ) => request<{ item: ProxyNode }>(`/proxies/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),

  deleteProxy: (id: string) =>
    request<{ ok: true }>(`/proxies/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  checkProxy: (id: string) =>
    request<{ item: ProxyNode }>(`/proxies/${encodeURIComponent(id)}/check`, {
      method: 'POST',
      retries: 2,
    }),

  checkAllProxies: () =>
    request<{ items: ProxyNode[] }>('/proxies/check-all', { method: 'POST', retries: 2 }),

  resetProxyPriority: () =>
    request<{ ok: true; count: number; items: ProxyNode[] }>('/proxies/reset-priority', {
      method: 'POST',
      retries: 2,
    }),

  proxySubscriptions: (signal?: AbortSignal) =>
    request<{ items: ProxySubscription[] }>('/proxy-subscriptions', { signal }).then((r) => ({
      items: r.items ?? [],
    })),

  createProxySubscription: (payload: {
    name: string;
    url: string;
    interval_sec?: number;
    user_agent?: string;
    enabled?: boolean;
  }) =>
    request<{ item: ProxySubscription }>('/proxy-subscriptions', {
      method: 'POST',
      body: payload,
    }),

  updateProxySubscription: (
    id: number,
    patch: Partial<{
      name: string;
      url: string;
      interval_sec: number;
      user_agent: string;
      enabled: boolean;
    }>,
  ) =>
    request<{ item: ProxySubscription }>(`/proxy-subscriptions/${id}`, {
      method: 'PATCH',
      body: patch,
    }),

  deleteProxySubscription: (id: number) =>
    request<{ ok: true }>(`/proxy-subscriptions/${id}`, { method: 'DELETE' }),

  syncProxySubscription: (id: number) =>
    request<{ ok: boolean; count?: number; error?: string; skipped?: number; item: ProxySubscription }>(
      `/proxy-subscriptions/${id}/sync`,
      { method: 'POST', retries: 2 },
    ),

  syncAllProxySubscriptions: () =>
    request<{ results: { id: number; ok: boolean; count?: number; error?: string }[]; items: ProxySubscription[] }>(
      '/proxy-subscriptions/sync-all',
      { method: 'POST', retries: 2 },
    ),

  storage: (signal?: AbortSignal) =>
    request<{ item: StorageConfig }>('/storage', { signal }).then((r) => r.item),

  updateStorage: (patch: Partial<{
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
  }>) =>
    request<{ item: StorageConfig }>('/storage', { method: 'PATCH', body: patch }),

  testStorage: () =>
    request<{ result: StorageTestResult }>('/storage/test', { method: 'POST', retries: 2 }),

  logs: (params: { level?: string; limit?: number; since?: number }, signal?: AbortSignal) =>
    request<{ items: LogRow[] }>('/logs', { query: params, signal }).then((r) => ({
      items: r.items ?? [],
    })),

  settings: (signal?: AbortSignal) =>
    request<SettingsResponse>('/settings', { signal }).then((r) => ({
      groups: Array.isArray(r.groups) ? r.groups : undefined,
      items: r.items ?? [],
    })),

  /** 单项保存（旧接口兼容用） */
  updateSetting: (key: string, value: string | number | boolean) =>
    request<{ item: SettingItem }>('/settings', { method: 'PATCH', body: { key, value } }),

  /**
   * 批量保存。新后端返回 {updated, errors}；旧后端只支持单项，返回 {item}。
   * 这里统一归一化，调用方只关心 SettingsBatchResult。
   */
  updateSettings: async (changes: { key: string; value: string | number | boolean }[]) => {
    if (changes.length === 0) return { updated: [], errors: [] } as SettingsBatchResult;
    const res = await request<{
      updated?: SettingItem[];
      errors?: SettingError[];
      item?: SettingItem | null;
    }>('/settings', { method: 'PATCH', body: { items: changes } });
    if (Array.isArray(res.updated)) {
      return { updated: res.updated, errors: Array.isArray(res.errors) ? res.errors : [] } as SettingsBatchResult;
    }
    if (res.item) return { updated: [res.item], errors: [] } as SettingsBatchResult;
    return { updated: [], errors: [] } as SettingsBatchResult;
  },

  resetSettings: (key?: string) =>
    request<{ reset: string[] }>('/settings/reset', {
      method: 'POST',
      body: key ? { key } : {},
    }),

  system: (signal?: AbortSignal) => request<SystemInfo>('/system', { signal }),

  /** 模型清单（含 kind 与图片模型元数据），用于画廊筛选等 */
  models: (signal?: AbortSignal) =>
    request<{ items: ModelInfo[]; default: string }>('/models', { signal }),

  selfcheck: () => request<SelfCheckResult>('/system/selfcheck', { method: 'POST', retries: 2 }),

  /** 手动触发一轮图片留存清理 */
  retentionSweep: () =>
    request<{ ok: boolean; summary: RetentionSummary }>('/system/retention/sweep', { method: 'POST', retries: 2 }),

  legacyKey: (signal?: AbortSignal) => request<LegacyKey>('/keys/legacy', { signal }),

  revealLegacyKey: () => request<{ key: string }>('/keys/legacy/reveal', { method: 'POST', retries: 2 }),

  onboarding: (signal?: AbortSignal) => request<OnboardingState>('/onboarding', { signal }),
};

/** 把任意异常转成人类可读文案。 */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return '未知错误';
}
