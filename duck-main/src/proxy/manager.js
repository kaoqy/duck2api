'use strict';

/**
 * UpstreamManager — 契约 §7 / 需求 §4.5 的实现。
 *
 * 职责：
 *  1. 节点池：来自 DB `proxy_node`（repo.proxies.listRaw，DB 优先），否则环境变量
 *     `SOCKS_NODES`（`host:port[:user[:pass]][@tag]` 逗号分隔）。
 *  2. 分流：加权平滑轮询（默认）或最少连接，见 selection.js。
 *  3. 健康：TCP + SOCKS CONNECT 探测（health.js → socks5.probeSocksNode），
 *     连续 N 次失败摘除、探测成功恢复、定时重检、结果写回 proxy_health。
 *  4. 熔断回退：池内无存活节点 → 整条链路回退 croxy 网页会话（fallback），
 *     绝不因"没有 socks 节点"整体 502。
 *  5. 与 DuckAIClient 集成：每条节点一个 undici.Agent（自定义 SOCKS connector）
 *     作为 `dispatcher` 注入 DuckAIClient；chat / generateImage / editImage
 *     签名与 pool.js 的 runner 一致，流式仍用 onText/onReasoning 回调。
 *  6. 重试：只对*节点/网络*类失败在池内换节点重试（指数退避 + 抖动）；
 *     已 flush 过任何流的响应绝不重试。418/captcha 等 HTTP 级可重试错误交给
 *     server.js 的 withRetry（避免双层重试相乘）。
 */

const { AsyncLocalStorage } = require('node:async_hooks');
const { requestContext } = require('../queue/context');
const { withRetry } = require('../upstream/retry');

const { DuckAIError } = require('../errors');
const { DuckAIClient } = require('../client');
const { normalizeNode, parseSocksNodes, createSocksAgent, SOCKS_ERROR_CODES } = require('./socks5');
const { Selector } = require('./selection');
const {
  HealthMonitor,
  applyProbeResult,
  applyRequestFailure,
  applyRequestSuccess,
  entryIsAlive,
  parseProbeTarget,
  errorString,
} = require('./health');

const DEFAULT_SETTINGS = {
  strategy: 'weighted',
  checkIntervalMs: 300000,
  failThreshold: 3,
  probeTimeoutMs: 8000,
  probeTarget: 'duck.ai:443',
  connectTimeoutMs: 10000,
  totalTimeoutMs: 300000,
  retryMax: 2,
  retryBaseMs: 500,
  retryMaxMs: 8000,
  poolSize: 4,
  maxInFlight: 1,
  queueTimeoutMs: 30000,
  priorityPenalty: 20,
  priorityRecover: 5,
  cooldownMs: 30000,
  cooldownMaxMs: 300000,
  reloadMs: 30000,
};

/**
 * 代理评分落库节流：内存里的 priority / failCount / cooldownUntil 仍然即时更新
 * （选路与健康判断不受影响），DB 侧按 250ms 窗口合并写入，避免每个成功请求都做
 * 一次同步 SQLite UPDATE。写入是累加/带时间戳守卫的，多 worker 不会互相覆盖。
 */
const SCORE_FLUSH_MS = 250;
const SCORE_FLUSH_MAX = 256;

const NETWORK_CODE_RE =
  /^(ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|EPIPE|UND_ERR_[A-Z_]+|ABORT_ERR)$/;

/**
 * 节点/网络类失败：说明"这个出口不行"，值得换节点重试。
 * HTTP 级错误（400/401/418/...）与业务错误不在此列。
 */
function isNodeError(error) {
  if (!error) return false;
  if (error.name === 'SocksError') return true;
  let current = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    const code = String(current.code || '');
    if (code.startsWith('ERR_SOCKS_')) return true;
    if (NETWORK_CODE_RE.test(code)) return true;
    if (current.name === 'SocksError') return true;
    current = current.cause;
  }
  const status = Number(error.status);
  if (status === 502 || status === 504) return true;
  const message = String(error.message || '');
  if (/fetch failed|socket hang up|other side closed|ECONNREFUSED|ECONNRESET|socks (proxy|connector)/i.test(message)) {
    return true;
  }
  return false;
}

const RETRYABLE_CODES = new Set([
  'ERR_BN_LIMIT',
  'ERR_CHALLENGE',
  'ERR_CHALLENGE_CAPTCHA',
  'ERR_HTML_CHALLENGE',
  'ERR_CAPTCHA_REQUIRED',
  'ERR_INVALID_VQD',
  'ERR_VQD',
  'ERR_RATE_LIMIT',
  'ERR_SERVICE_LIMIT',
  'ERR_USER_LIMIT',
  'ERR_ACCOUNT_LIMIT',
  'ERR_INPUT_LIMIT',
  'ERR_OUTPUT_LIMIT',
  'ERR_CONVERSATION_LIMIT',
  'ERR_SERVICE_UNAVAILABLE',
  'ERR_SERVICE_OFFLINE',
  'ERR_NETWORK',
  'ERR_UPSTREAM',
  'ERR_STATUS',
  'ERR_BOOTSTRAP',
  'ERR_COUNTRY_NOT_SUPPORTED',
  'ERR_MODERATION_UNAVAILABLE',
  'ERR_MODEL_RESTRICTED',
  'ERR_POOL_BUSY',
  'ERR_POOL_EMPTY',
]);

const RETRYABLE_STATUSES = new Set([408, 418, 424, 425, 429, 500, 502, 503, 504, 520, 521, 522, 524, 529]);

/**
 * 哪些失败值得"换一个代理再试"：
 *   - 节点 / 网络 / SOCKS 错误；
 *   - 上游 418 验证码、429 限流、5xx 暂时故障；
 *   - Duck.ai 的业务码（BN_LIMIT、RATE_LIMIT、地区限制等）。
 *
 * 400 / 401 / 内容审核拒绝 / 模型不存在这类确定性错误不换代理，避免无意义地
 * 把整个池子轮询一遍。
 */
function isRetryableUpstream(error) {
  if (!error) return false;
  if (isNodeError(error)) return true;
  if (error.name === 'CaptchaRequiredError') return true;
  const code = String(error.code || '');
  if (RETRYABLE_CODES.has(code)) return true;
  const status = Number(error.status);
  if (RETRYABLE_STATUSES.has(status)) return true;
  const message = String(error.message || '');
  return /ERR_BN_LIMIT|ERR_CHALLENGE|ERR_RATE_LIMIT|ERR_MODEL_RESTRICTED|ERR_COUNTRY_NOT_SUPPORTED|rate limit|too many requests|service unavailable/i.test(message);
}

/** Exponential backoff with jitter (50%..100% of the exponential step). */
function backoffMs(attempt, baseMs, maxMs, random = Math.random) {
  const step = Math.max(1, Number(baseMs) || DEFAULT_SETTINGS.retryBaseMs);
  const cap = Math.max(step, Number(maxMs) || DEFAULT_SETTINGS.retryMaxMs);
  const exponential = Math.min(cap, step * 2 ** Math.max(0, Number(attempt) - 1));
  const jitter = 0.5 + random() * 0.5;
  return Math.max(1, Math.round(exponential * jitter));
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    let timer = null;
    const onAbort = () => {
      cleanup();
      const error = new Error('request aborted');
      error.name = 'AbortError';
      error.code = 'ABORT_ERR';
      reject(error);
    };
    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    if (signal && signal.aborted) {
      onAbort();
      return;
    }
    timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    if (timer.unref) timer.unref();
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function withDeadline(promise, timeoutMs, label = 'deadline') {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true, label }), timeoutMs);
    if (timer.unref) timer.unref();
  });
  return Promise.race([promise.then((value) => ({ value })), timeout]).finally(() => clearTimeout(timer));
}

function todayKey(now = Date.now()) {
  return Math.floor(now / 86400000);
}

/** Very rough byte estimate for in-memory `todayBytes` (DB has the real number). */
function estimateBytes(result) {
  if (!result) return 0;
  let bytes = 0;
  if (typeof result.text === 'string') bytes += Buffer.byteLength(result.text);
  if (typeof result.reasoning === 'string') bytes += Buffer.byteLength(result.reasoning);
  if (typeof result.title === 'string') bytes += Buffer.byteLength(result.title);
  if (Array.isArray(result.images)) {
    for (const image of result.images) {
      const data = image && (image.b64Image || image.b64_json || image.data);
      if (typeof data === 'string') bytes += Math.round(data.length * 0.75);
    }
  }
  return bytes;
}

/** Config module (`config.value(key)`) 或纯对象两种形态都支持。 */
function readConfig(config, key, fallback) {
  try {
    if (config && typeof config.value === 'function') {
      const value = config.value(key);
      if (value !== undefined && value !== null) return value;
    }
  } catch (error) {
    /* ignore */
  }
  try {
    const snapshot = config && typeof config.get === 'function' ? config.get() : config;
    let current = snapshot;
    for (const part of String(key).split('.')) {
      if (!current || typeof current !== 'object') return fallback;
      current = current[part];
    }
    if (current !== undefined && current !== null) return current;
  } catch (error) {
    /* ignore */
  }
  return fallback;
}

function readConfigSnapshot(config) {
  try {
    if (config && typeof config.get === 'function') return config.get() || {};
  } catch (error) {
    /* ignore */
  }
  return config && typeof config === 'object' ? config : {};
}

/** repo.proxies 适配层：data-auth 尚未交付时也能跑（返回空 → 用环境变量）。 */
function createRepoAdapter(repo) {
  const proxies = repo && repo.proxies;
  if (!proxies) {
    return {
      available: false,
      listRaw: () => [],
      get: () => null,
      setHealth: () => false,
      updateScore: () => false,
    };
  }
  const has = (name) => typeof proxies[name] === 'function';
  return {
    available: has('listRaw') || has('list') || has('get'),
    listRaw(options = {}) {
      if (has('listRaw')) return proxies.listRaw(options) || [];
      if (has('list')) {
        const rows = proxies.list() || [];
        return rows.map((row) => {
          const full = has('get') ? proxies.get(row.id) : null;
          return {
            ...row,
            password: full && full.password !== undefined ? full.password : null,
            __passwordMissing: !full || full.password === undefined || full.password === null,
          };
        });
      }
      return [];
    },
    get(id) {
      return has('get') ? proxies.get(id) : null;
    },
    setHealth(id, health) {
      // env/string ids (env-1, ...) have no proxy_node row: never write health for them.
      const numericId = Number(id);
      if (!has('setHealth') || !Number.isInteger(numericId) || numericId <= 0) return false;
      try {
        proxies.setHealth(numericId, {
          ok: !!health.ok,
          latency_ms: health.latency_ms === undefined ? null : health.latency_ms,
          error: health.error ? String(health.error) : null,
          checked_at: health.checked_at,
        });
        return true;
      } catch (error) {
        return false;
      }
    },
    updateScore(id, patch) {
      const numericId = Number(id);
      if (!has('updateScore') || !Number.isInteger(numericId) || numericId <= 0) return false;
      try {
        return Boolean(proxies.updateScore(numericId, patch));
      } catch (error) {
        return false;
      }
    },
  };
}

class UpstreamManager {
  /**
   * @param {object} options
   * @param {object} options.config   config 模块（server.js 传入）
   * @param {object} [options.repo]   db repo（repo.proxies）
   * @param {object} [options.logger]
   * @param {object} [options.fallback] croxy runner（legacy.runner）
   * @param {Function} [options.onFallback] 返回最新 fallback runner 的工厂
   */
  constructor(options = {}) {
    this.config = options.config || null;
    this.repo = options.repo || null;
    this.logger = options.logger || null;
    this.fallbackRunner = options.fallback || null;
    this.options = options;
    this.handlesRetries = true;
    this.capacity = options.capacity || null;
    this.repoAdapter = options.repoAdapter || createRepoAdapter(this.repo);
    this.clientFactory =
      typeof options.clientFactory === 'function'
        ? options.clientFactory
        : (entry, clientOptions) => new DuckAIClient(clientOptions);
    this.clientOptions = { ...(options.clientOptions || {}) };
    this.selector = new Selector(DEFAULT_SETTINGS.strategy);
    this.settings = { ...DEFAULT_SETTINGS };
    /** @type {Map<string, object>} */
    this.entries = new Map();
    this.mode = 'croxy';
    this.monitor = null;
    this._als = new AsyncLocalStorage();
    this._waiters = [];
    this._lastProxyId = null;
    this._closed = false;
    this._configSubscription = null;
    this._applyScheduled = null;
    this._reloadTimer = null;
    this._recoverTimer = null;
    this._lastRecoverAt = 0;
    this._lastDbSignature = '';
    this._scorePending = new Map();
    this._scoreTimer = null;
    this._degraded = [];
    this.stats = {
      requests: 0,
      successes: 0,
      failures: 0,
      nodeFailures: 0,
      fallbacks: 0,
      retries: 0,
      removed: 0,
      lastError: null,
    };
    this._readSettings();
    this._settingsSnapshot = readConfigSnapshot(this.config);
  }

  /* ------------------------------- 生命周期 ------------------------------- */

  async init() {
    this._readSettings();
    this._load();
    this.selector.setStrategy(this.settings.strategy);
    this.monitor = new HealthMonitor({
      getEntries: () => [...this.entries.values()],
      failThreshold: this.settings.failThreshold,
      intervalMs: this.settings.checkIntervalMs,
      probeTimeoutMs: this.settings.probeTimeoutMs,
      target: this.settings.probeTarget,
      probeTls: true,
      rejectUnauthorized: this.settings.tlsVerify,
      logger: this.logger,
      onChange: (entry, result) => this._onProbe(entry, result),
    });
    this.monitor.start();
    if (!this.options.managedConfig) this._subscribeConfig();
    this._startReloadTimer();
    if (this.entries.size > 0) {
      // 初次探测有界：节点全挂也不能阻塞启动（最多 ~2 个探测超时）
      const budget = Math.min(this.settings.probeTimeoutMs * 2, 15000);
      const outcome = await withDeadline(this.monitor.checkAll(), budget, 'initial-probe');
      if (outcome.timedOut) this._log('warn', '[proxy] initial health sweep timed out; continuing in background');
    }
    this._refreshMode();
    this._log('info', '[proxy] upstream manager ready', {
      mode: this.mode,
      nodes: this.entries.size,
      alive: this._aliveEntries().length,
      strategy: this.settings.strategy,
      source: this._nodeSource,
      degraded: this._degraded,
    });
    return this;
  }

  /** 预热：socks 模式下立刻做一轮健康探测；croxy 模式下预热回退池。不抛错。 */
  async warm() {
    if (this._closed) return this;
    try {
      if (this.mode === 'socks' && this.monitor && this.entries.size) {
        await withDeadline(this.monitor.checkAll(), Math.min(this.settings.probeTimeoutMs * 2, 15000), 'warm-probe');
        this._refreshMode();
      }
      if (this.mode === 'croxy') {
        const runner = this._fallbackSafe();
        if (runner && typeof runner.warm === 'function') {
          const outcome = await withDeadline(Promise.resolve().then(() => runner.warm()), 20000, 'warm-croxy');
          if (outcome.timedOut) this._log('warn', '[proxy] croxy fallback warm timed out');
        }
      }
    } catch (error) {
      this._log('warn', '[proxy] warm failed (will retry lazily)', { error: error.message });
    }
    return this;
  }

  async close() {
    this._closed = true;
    this._flushScores();
    if (this._configSubscription && typeof this.config?.onChange === 'function' && typeof this.config?.offChange === 'function') {
      try {
        this.config.offChange(this._configSubscription);
      } catch (error) {
        /* ignore */
      }
    }
    this._configSubscription = null;
    if (this._applyScheduled) clearTimeout(this._applyScheduled);
    if (this._reloadTimer) clearInterval(this._reloadTimer);
    this._reloadTimer = null;
    if (this._recoverTimer) clearTimeout(this._recoverTimer);
    this._recoverTimer = null;
    if (this.monitor) this.monitor.stop();
    for (const entry of this.entries.values()) {
      try {
        await entry.agent?.close?.();
      } catch (error) {
        /* ignore */
      }
    }
    this.entries.clear();
    this.capacity?.resources([]);
    this._waiters = [];
    this._log('info', '[proxy] upstream manager closed');
  }

  /* ------------------------------- 配置/节点 ------------------------------ */

  _readSettings() {
    const config = this.config;
    const snapshot = readConfigSnapshot(config);
    const envNodes = typeof snapshot.socksNodes === 'string' && snapshot.socksNodes
      ? snapshot.socksNodes
      : process.env.SOCKS_NODES || '';
    const socksEnabled =
      snapshot.socksEnabled === false ? false : readConfig(config, 'socksEnabled', true) !== false;
    this.settings = {
      enabled: socksEnabled,
      strategy: String(readConfig(config, 'proxy.strategy', DEFAULT_SETTINGS.strategy)),
      checkIntervalMs: Number(readConfig(config, 'proxy.checkIntervalMs', DEFAULT_SETTINGS.checkIntervalMs)),
      failThreshold: Number(readConfig(config, 'proxy.failThreshold', DEFAULT_SETTINGS.failThreshold)),
      probeTimeoutMs: Number(readConfig(config, 'proxy.probeTimeoutMs', DEFAULT_SETTINGS.probeTimeoutMs)),
      probeTarget: readConfig(config, 'proxy.probeTarget', DEFAULT_SETTINGS.probeTarget),
      connectTimeoutMs: Number(readConfig(config, 'timeouts.connectMs', DEFAULT_SETTINGS.connectTimeoutMs)),
      totalTimeoutMs: Number(readConfig(config, 'timeouts.totalMs', DEFAULT_SETTINGS.totalTimeoutMs)),
      retryMax: Math.max(0, Number(readConfig(config, 'retry.max', DEFAULT_SETTINGS.retryMax))),
      retryBaseMs: Number(readConfig(config, 'retry.baseMs', DEFAULT_SETTINGS.retryBaseMs)),
      retryMaxMs: Number(readConfig(config, 'retry.maxMs', DEFAULT_SETTINGS.retryMaxMs)),
      poolSize: Math.max(1, Number(readConfig(config, 'pool.size', DEFAULT_SETTINGS.poolSize))),
      // 是否校验上游 TLS 证书。默认校验；代理做中间人劫持（证书过期/自签）时，
      // 只能显式关闭才能用这些出口——会降低安全性，配置中心有明确提示。
      tlsVerify: readConfig(config, 'socks.tlsVerify', true) !== false,
      // 每个 socks 出口的并发上限（与 croxy 会话池大小解耦）：多节点高并发的核心旋钮
      maxInFlight: Math.max(1, Number(readConfig(config, 'proxy.maxInFlight', DEFAULT_SETTINGS.maxInFlight))),
      queueTimeoutMs: Number(readConfig(config, 'queue.timeoutMs', DEFAULT_SETTINGS.queueTimeoutMs)),
      priorityPenalty: Math.max(1, Number(readConfig(config, 'proxy.priorityPenalty', DEFAULT_SETTINGS.priorityPenalty))),
      priorityRecover: Math.max(1, Number(readConfig(config, 'proxy.priorityRecover', DEFAULT_SETTINGS.priorityRecover))),
      cooldownMs: Math.max(1000, Number(readConfig(config, 'proxy.cooldownMs', DEFAULT_SETTINGS.cooldownMs))),
      cooldownMaxMs: Math.max(1000, Number(readConfig(config, 'proxy.cooldownMaxMs', DEFAULT_SETTINGS.cooldownMaxMs))),
      reloadMs: DEFAULT_SETTINGS.reloadMs,
      envNodes,
      captchaSolver: snapshot.captchaSolver,
      debug: snapshot.debug,
    };
    this._settingsSnapshot = snapshot;
    return this.settings;
  }

  /**
   * 节点来源：DB（proxy_node）优先；DB 无任何行时退回 `SOCKS_NODES`。
   * 任何来源失败都只降级，不抛错——init() 不该因为"没配节点"而失败。
   */
  _load() {
    let raw = [];
    let dbRows = [];
    let source = 'none';
    try {
      const rows = this.repoAdapter.listRaw({ enabledOnly: false }) || [];
      dbRows = rows;
      if (rows.length > 0) {
        raw = rows;
        source = 'db';
        if (rows.some((row) => row.__passwordMissing)) {
          this._degraded.push('repo.proxies 无 listRaw/password 字段：密码不可用（data-auth 适配层）');
        }
      }
    } catch (error) {
      this._log('error', '[proxy] failed to read proxy nodes from db; falling back to SOCKS_NODES', {
        error: error.message,
      });
      this._degraded.push(`读取 DB 节点失败: ${error.message}`);
    }
    if (raw.length === 0) {
      try {
        raw = parseSocksNodes(this.settings.envNodes);
        if (raw.length > 0) source = 'env';
      } catch (error) {
        this._log('error', '[proxy] SOCKS_NODES is invalid', { error: error.message });
        this._degraded.push(`SOCKS_NODES 解析失败: ${error.message}`);
        raw = [];
      }
    }
    this._nodeSource = source;
    if (!this.settings.enabled) {
      this._log('info', '[proxy] SOCKS_ENABLED=false：强制使用 croxy 回退');
      raw = [];
    }

    const next = new Map();
    let selectionChanged = false;
    for (const row of raw) {
      let node;
      try {
        node = normalizeNode(row);
      } catch (error) {
        this._log('warn', '[proxy] skipping invalid proxy node', { error: error.message, row: { ...row, password: undefined } });
        continue;
      }
      const key = node.id === null || node.id === undefined ? `${node.type}://${node.host}:${node.port}` : String(node.id);
      const existing = this.entries.get(key);
      if (existing && sameNode(existing.node, node)) {
        const sameSelection =
          existing.enabled === (node.enabled !== false) &&
          existing.weight === node.weight &&
          existing.priority === (node.priority == null ? existing.priority : Number(node.priority));
        if (!sameSelection) selectionChanged = true;
        existing.node = node;
        existing.enabled = node.enabled !== false;
        existing.weight = node.weight;
        existing.label = node.label;
        existing.priority = node.priority == null ? existing.priority : Number(node.priority);
        existing.failCount = node.failCount == null ? existing.failCount : Number(node.failCount);
        existing.successCount = node.successCount == null ? existing.successCount : Number(node.successCount);
        existing.cooldownUntil = node.cooldownUntil == null ? existing.cooldownUntil : Number(node.cooldownUntil);
        existing.lastFailureAt = node.lastFailureAt == null ? existing.lastFailureAt : Number(node.lastFailureAt);
        existing.lastSuccessAt = node.lastSuccessAt == null ? existing.lastSuccessAt : Number(node.lastSuccessAt);
        next.set(key, existing);
        continue;
      }
      if (existing) this._disposeEntry(existing);
      selectionChanged = true;
      next.set(key, this._createEntry(node));
    }
    for (const [key, entry] of this.entries) {
      if (!next.has(key)) {
        this._disposeEntry(entry);
        selectionChanged = true;
      }
    }
    this.entries = next;
    this._publishResources();
    if (selectionChanged) this.selector.reset();
    this._lastDbSignature = this._dbSignature(dbRows);
    return next;
  }

  _dbSignature(rows) {
    return (rows || [])
      .map((row) =>
        [
          row.id,
          row.label,
          row.host,
          row.port,
          row.type,
          row.username,
          row.password,
          row.weight,
          row.enabled,
          row.priority,
          row.cooldown_until,
          row.subscription_id,
          row.external_key,
        ]
          .map((value) => (value === undefined || value === null ? '' : String(value)))
          .join('\u0001'),
      )
      .join('\u0002');
  }

  _createEntry(node) {
    const key = node.id === null || node.id === undefined ? `${node.type}://${node.host}:${node.port}` : String(node.id);
    const entry = {
      key,
      id: node.id === null || node.id === undefined ? null : node.id,
      node,
      label: node.label,
      weight: node.weight,
      enabled: node.enabled !== false,
      priority: node.priority == null ? 100 : Number(node.priority),
      failCount: node.failCount == null ? 0 : Number(node.failCount),
      successCount: node.successCount == null ? 0 : Number(node.successCount),
      cooldownUntil: node.cooldownUntil == null ? 0 : Number(node.cooldownUntil),
      lastFailureAt: node.lastFailureAt == null ? null : Number(node.lastFailureAt),
      lastSuccessAt: node.lastSuccessAt == null ? null : Number(node.lastSuccessAt),
      health: { ok: null, latency_ms: null, checked_at: null, error: null },
      failStreak: 0,
      removed: false,
      removedAt: null,
      healthy: null,
      broken: null,
      inFlight: 0,
      agent: null,
      client: null,
      clients: [],
      clientCursor: 0,
      retired: false,
      stats: {
        requests: 0,
        successes: 0,
        failures: 0,
        totalLatencyMs: 0,
        todayBytes: 0,
        dayKey: todayKey(),
        lastUsedAt: 0,
        lastError: null,
      },
    };
    if (node.type !== 'socks5' && node.type !== 'socks4') {
      // DB 的 proxy_node.type 允许 http，但 src/proxy 只实现 socks5 / socks4。
      // 明确标记 broken，让后台看到原因，而不是静默连不通。
      entry.broken = `不支持的代理类型 "${node.type}"（src/proxy 目前只实现 socks5 / socks4）`;
      entry.health.error = entry.broken;
      entry.removed = true;
      this._log('warn', '[proxy] unsupported proxy type in node pool', {
        node: `${node.host}:${node.port}`,
        type: node.type,
      });
      return entry;
    }
    try {
      entry.agent = createSocksAgent(node, {
        connectTimeoutMs: this.settings.connectTimeoutMs,
        connections: this.settings.maxInFlight,
        rejectUnauthorized: this.settings.tlsVerify,
      });
    } catch (error) {
      entry.broken = error.message;
      entry.health.error = error.message;
      entry.removed = true;
      this._log('error', '[proxy] cannot create socks dispatcher for node', {
        node: `${node.host}:${node.port}`,
        error: error.message,
      });
    }
    return entry;
  }

  _disposeEntry(entry) {
    entry.retired = true;
    const closeAgent = () => {
      try {
        entry.agent?.close?.().catch?.(() => {});
      } catch (error) {
        /* ignore */
      }
    };
    if (entry.agent) {
      if (entry.inFlight > 0) {
        const timer = setTimeout(closeAgent, 30000);
        if (timer.unref) timer.unref();
      } else {
        closeAgent();
      }
    }
  }

  _subscribeConfig() {
    const config = this.config;
    if (!config || typeof config.onChange !== 'function' || this._configSubscription) return;
    try {
      this._configSubscription = () => {
        if (this._closed || this._applyScheduled) return;
        // 采样合并：setting 批量更新时只重建一次
        this._applyScheduled = setTimeout(() => {
          this._applyScheduled = null;
          try {
            this.applyConfig();
          } catch (error) {
            this._log('warn', '[proxy] applyConfig after config change failed', { error: error.message });
          }
        }, 50);
        if (this._applyScheduled.unref) this._applyScheduled.unref();
      };
      config.onChange(this._configSubscription);
    } catch (error) {
      this._log('warn', '[proxy] config.onChange unavailable', { error: error.message });
    }
  }

  /**
   * 周期对比 DB 行签名：订阅同步或其他 worker 的修改会在这里被拾取。
   * 只有签名变化时才 `_load()`，避免每 30 秒白白重算节点。
   */
  _startReloadTimer() {
    if (this._reloadTimer) clearInterval(this._reloadTimer);
    const ms = Math.max(5000, Number(this.settings.reloadMs) || DEFAULT_SETTINGS.reloadMs);
    this._reloadTimer = setInterval(() => {
      if (this._closed) return;
      try {
        this._refreshFromDbIfChanged();
      } catch (error) {
        this._log('warn', '[proxy] periodic reload failed', { error: errorString(error) });
      }
    }, ms);
    if (this._reloadTimer.unref) this._reloadTimer.unref();
  }

  _refreshFromDbIfChanged() {
    let rows;
    try {
      rows = this.repoAdapter.listRaw({ enabledOnly: false }) || [];
    } catch (error) {
      return;
    }
    const signature = this._dbSignature(rows);
    if (signature === this._lastDbSignature) return;
    this._load();
    this._refreshMode();
  }

  /** 热生效：重读配置 + 重载节点 + 重建调度器/健康参数。返回摘要。 */
  applyConfig() {
    const before = { mode: this.mode, nodes: this.entries.size, strategy: this.settings.strategy };
    const previous = this.settings;
    this._readSettings();
    this._load();
    this.selector.setStrategy(this.settings.strategy);
    for (const entry of this.entries.values()) {
      for (const client of entry.clients) {
        if (previous.captchaSolver !== this.settings.captchaSolver) client.setCaptchaSolver?.(this.settings.captchaSolver);
      }
      if (
        previous.maxInFlight !== this.settings.maxInFlight ||
        previous.connectTimeoutMs !== this.settings.connectTimeoutMs ||
        previous.tlsVerify !== this.settings.tlsVerify
      ) {
        const oldAgent = entry.agent;
        try {
          entry.agent = createSocksAgent(entry.node, {
            connectTimeoutMs: this.settings.connectTimeoutMs,
            connections: this.settings.maxInFlight,
            rejectUnauthorized: this.settings.tlsVerify,
          });
          for (const client of entry.clients) client._dispatcher = entry.agent;
          // Gracefully close, never destroy sockets of already active streams.
          oldAgent?.close?.().catch?.(() => {});
        } catch (error) { this._log('warn', '[proxy] transport reconfigure failed', { error: error.message }); }
      }
    }
    if (this.monitor) {
      this.monitor
        .setFailThreshold(this.settings.failThreshold)
        .setTarget(this.settings.probeTarget)
        .setProbeTimeoutMs(this.settings.probeTimeoutMs)
        .setTls?.(true, this.settings.tlsVerify)
        .setIntervalMs(this.settings.checkIntervalMs);
    }
    this._refreshMode();
    this._startReloadTimer();
    const summary = {
      ok: true,
      mode: this.mode,
      nodes: this.entries.size,
      alive: this._aliveEntries().length,
      strategy: this.settings.strategy,
      source: this._nodeSource,
      changed: before.mode !== this.mode || before.nodes !== this.entries.size,
    };
    this._log('info', '[proxy] applyConfig', summary);
    return summary;
  }

  /* --------------------------------- 模式 --------------------------------- */

  _aliveEntries() {
    return [...this.entries.values()].filter(entryIsAlive);
  }

  _resource(entry) {
    return {
      key: `socks:${entry.key}`, alive: entryIsAlive(entry), weight: entry.weight,
      priority: entry.priority, cooldownUntil: entry.cooldownUntil, health: { latency_ms: entry.health?.latency_ms },
    };
  }

  _publishResources() {
    if (!this.capacity) return;
    const entries = Array.from(this.entries.values(), (entry) => this._resource(entry));
    if (this._fallbackSafe()) entries.push({ key: '__fallback__', alive: true, weight: 1 });
    this.capacity.resources(entries);
  }

  _publishEntry(entry) { this.capacity?.updateResource(this._resource(entry)); }

  _refreshMode() {
    const next = this._aliveEntries().length > 0 && this.settings.enabled ? 'socks' : 'croxy';
    if (next !== this.mode) {
      this._log(next === 'croxy' ? 'warn' : 'info', '[proxy] mode change', {
        from: this.mode,
        to: next,
        alive: this._aliveEntries().length,
        nodes: this.entries.size,
        reason:
          next === 'croxy'
            ? '池内无存活 socks 节点，回退 croxy 网页会话模式'
            : 'socks 节点恢复可用',
      });
      this.mode = next;
      if (next === 'croxy') {
        this._lastProxyId = null;
        this._resolveFallback();
      }
    }
    // 节点被连续失败摘除后，池子可能瞬间变成 0 个可用出口；不要等下一个
    // 5 分钟周期才恢复——立刻安排一次有界重测（带节流，避免失败风暴时反复探测）。
    if (this.settings.enabled && this.entries.size > 0 && this._aliveEntries().length === 0) {
      this._recoverSoon();
    }
    return this.mode;
  }

  _recoverSoon() {
    if (this._closed || !this.monitor || this._recoverTimer) return;
    const wait = Math.max(0, 3000 - (Date.now() - this._lastRecoverAt));
    this._recoverTimer = setTimeout(() => {
      this._recoverTimer = null;
      if (this._closed || !this.monitor) return;
      this._lastRecoverAt = Date.now();
      Promise.resolve()
        .then(() => this.monitor.checkAll())
        .then(() => this._refreshMode())
        .catch(() => {});
    }, wait);
    this._recoverTimer.unref?.();
  }

  _resolveFallback() {
    if (typeof this.options.onFallback !== 'function') return this.fallbackRunner;
    try {
      const runner = this.options.onFallback();
      if (runner) this.fallbackRunner = runner;
    } catch (error) {
      this._log('warn', '[proxy] onFallback threw; keeping previous fallback', { error: error.message });
    }
    return this.fallbackRunner;
  }

  _fallbackSafe() {
    return this._resolveFallback() || this.fallbackRunner || null;
  }

  _fallback() {
    const runner = this._fallbackSafe();
    if (!runner) {
      const error = new DuckAIError(
        '没有任何可用上游：socks 节点池为空，且未配置 croxy 网页会话回退',
        { code: 'ERR_UPSTREAM', status: 502 },
      );
      throw error;
    }
    return runner;
  }

  /* ------------------------------- 健康/记账 ------------------------------- */

  /** 合并节点评分更新；达到阈值立刻落库，否则 250ms 窗口后批量落库。 */
  _queueScore(id, patch) {
    const numericId = Number(id);
    if (!Number.isInteger(numericId) || numericId <= 0) return;
    const pending = this._scorePending.get(numericId);
    if (pending) {
      for (const [key, value] of Object.entries(patch)) {
        if (key === 'success_count_delta') {
          pending.success_count_delta = (pending.success_count_delta || 0) + (Number(value) || 0);
        } else if (key === 'event_at') {
          pending.event_at = Math.max(pending.event_at || 0, Number(value) || 0);
        } else {
          pending[key] = value;
        }
      }
    } else {
      this._scorePending.set(numericId, { ...patch });
    }
    if (this._scorePending.size >= SCORE_FLUSH_MAX) {
      this._flushScores();
      return;
    }
    if (!this._scoreTimer) {
      this._scoreTimer = setTimeout(() => {
        this._scoreTimer = null;
        this._flushScores();
      }, SCORE_FLUSH_MS);
      this._scoreTimer.unref?.();
    }
  }

  /** 同步落库（关闭/优雅退出时调用，保证不丢已累计的评分）。 */
  _flushScores() {
    if (this._scoreTimer) {
      clearTimeout(this._scoreTimer);
      this._scoreTimer = null;
    }
    if (this._scorePending.size === 0) return 0;
    const pending = this._scorePending;
    this._scorePending = new Map();
    let flushed = 0;
    for (const [id, patch] of pending) {
      try {
        if (this.repoAdapter.updateScore(id, patch)) flushed += 1;
      } catch (error) {
        /* 评分落库失败只影响重启后的展示，不影响本次请求 */
      }
    }
    return flushed;
  }

  _onProbe(entry, result) {
    const now = Date.now();
    if (entry.health.ok) {
      entry.cooldownUntil = 0;
      entry.failCount = 0;
      entry.priority = Math.min(100, entry.priority + this.settings.priorityRecover);
      entry.lastSuccessAt = now;
      this.repoAdapter.updateScore(entry.id, {
        priority: entry.priority,
        fail_count: 0,
        cooldown_until: 0,
        last_success_at: now,
        event_at: now,
      });
    }
    this.repoAdapter.setHealth(entry.id, entry.health);
    this.stats.removed = this._removedCount();
    this._publishEntry(entry);
    this._refreshMode();
    return result;
  }

  _removedCount() {
    return [...this.entries.values()].filter((entry) => entry.removed).length;
  }

  _onRequestSuccess(entry, result, latencyMs) {
    const now = Date.now();
    entry.stats.successes += 1;
    entry.stats.totalLatencyMs += Math.max(0, Number(latencyMs) || 0);
    if (entry.stats.dayKey !== todayKey()) {
      entry.stats.dayKey = todayKey();
      entry.stats.todayBytes = 0;
    }
    entry.stats.todayBytes += estimateBytes(result);
    entry.stats.lastUsedAt = now;
    entry.failCount = 0;
    entry.cooldownUntil = 0;
    entry.priority = Math.min(100, entry.priority + this.settings.priorityRecover);
    entry.successCount += 1;
    entry.lastSuccessAt = now;
    applyRequestSuccess(entry);
    this._queueScore(entry.id, {
      priority: entry.priority,
      fail_count: 0,
      success_count_delta: 1,
      last_success_at: now,
      cooldown_until: 0,
      event_at: now,
    });
    this.stats.successes += 1;
    this._publishEntry(entry);
    this._refreshMode();
  }

  _onRequestFailure(entry, error, latencyMs) {
    const now = Date.now();
    entry.stats.failures += 1;
    entry.stats.lastError = { code: error.code || null, message: errorString(error), at: now };
    entry.failCount += 1;
    entry.priority = Math.max(0, entry.priority - this.settings.priorityPenalty);
    const exponent = Math.min(Math.max(0, entry.failCount - 1), 4);
    const cooldown = Math.min(
      this.settings.cooldownMaxMs,
      this.settings.cooldownMs * 2 ** exponent,
    );
    entry.cooldownUntil = now + cooldown;
    entry.lastFailureAt = now;
    applyRequestFailure(entry, error, { failThreshold: this.settings.failThreshold, latencyMs });
    entry.stats.lastUsedAt = now;
    this.repoAdapter.setHealth(entry.id, entry.health);
    this.repoAdapter.updateScore(entry.id, {
      priority: entry.priority,
      fail_count: entry.failCount,
      last_failure_at: now,
      cooldown_until: entry.cooldownUntil,
      event_at: now,
    });
    this.stats.nodeFailures += 1;
    this.stats.lastError = { code: error.code || null, message: errorString(error), at: now };
    this._publishEntry(entry);
    this._refreshMode();
  }

  /* --------------------------------- 选路 --------------------------------- */

  _selectableEntries({ allowCooling = false, exclude = null } = {}) {
    const now = Date.now();
    const alive = this._aliveEntries().filter(
      (entry) => !entry.broken && (!exclude || !exclude.has(entry.key)),
    );
    const ready = alive.filter((entry) => !entry.cooldownUntil || entry.cooldownUntil <= now);
    if (ready.length > 0) return ready;
    if (!allowCooling || alive.length === 0) return [];
    // 全部处于冷却时，仅给非等待路径一个"最早恢复"的兜底，避免完全无节点可选。
    return alive
      .slice()
      .sort((a, b) => (a.cooldownUntil || 0) - (b.cooldownUntil || 0))
      .slice(0, 1);
  }

  _pick(exclude) {
    const candidates = this._selectableEntries({ allowCooling: true, exclude });
    if (candidates.length === 0) return null;
    return this.selector.select(candidates, { exclude });
  }

  _log(level, message, fields) {
    const logger = this.logger;
    if (logger && typeof logger[level] === 'function') {
      try {
        logger[level](message, fields);
        return;
      } catch (error) {
        /* ignore */
      }
    }
    if (level === 'error' || level === 'warn') {
      // 没有 logger 时不要吞掉重要信息（测试/独立使用）
      // eslint-disable-next-line no-console
      if (fields) console.error(message, fields);
      else console.error(message);
    }
  }

  _clientFor(entry) {
    if (!entry.agent) {
      throw new DuckAIError(`proxy node ${entry.key} has no usable dispatcher: ${entry.broken || 'unknown'}`, {
        code: 'ERR_UPSTREAM',
        status: 503,
      });
    }
    if (!Array.isArray(entry.clients)) entry.clients = [];
    const limit = this.settings.maxInFlight;
    if (entry.clients.length < limit) {
      const client = this._newClient(entry);
      entry.clients.push(client);
      if (!entry.client) entry.client = client;
      return client;
    }
    const index = Math.abs(Number(entry.clientCursor) || 0) % limit;
    entry.clientCursor = (index + 1) % limit;
    return entry.clients[index];
  }

  _newClient(entry) {
    const clientOptions = {
      timeout: this.settings.totalTimeoutMs,
      captchaSolver: this.settings.captchaSolver,
      debug: this.settings.debug,
      proxy: null,
      croxy: false,
      ...this.clientOptions,
      dispatcher: entry.agent,
    };
    return this.clientFactory(entry, clientOptions);
  }

  _withActiveProxy(entry, fn) {
    const proxyId = entry && entry.id !== null && entry.id !== undefined ? entry.id : null;
    return this._als.run({ proxyId, key: entry && entry.key }, fn);
  }

  /** v1 记账用：当前请求实际使用的 socks 节点 id（croxy 模式返回 null）。 */
  activeProxyId() {
    const context = requestContext();
    if (context) return context.proxyId;
    const store = this._als.getStore();
    if (store && store.proxyId !== undefined) return store.proxyId;
    if (this.mode !== 'socks') return null;
    return this._lastProxyId;
  }

  /* --------------------------------- 重试 --------------------------------- */

  _wrapCallbacks(params) {
    const state = { flushed: false };
    const wrapped = { ...(params || {}) };
    for (const name of ['onText', 'onReasoning', 'onEvent', 'onChunk', 'onTitle', 'onRaw']) {
      const fn = params && params[name];
      if (typeof fn !== 'function') continue;
      wrapped[name] = (...args) => {
        state.flushed = true;
        return fn(...args);
      };
    }
    return { wrapped, state };
  }

  /**
   * 在池内核上执行一次上游调用。
   *
   * - 每个请求通过 `_acquireSlot` 选择当前可用（未冷却、未满载）的出口；
   * - 节点/网络、418 验证码、429 限流、5xx、地区/风控等可重试失败会降权当前出口；
   * - 排除已失败出口后换下一个出口重试，直到成功或达到 `retry.max`；
   * - 一旦有流回调触发（state.flushed）就绝不再试，避免重复输出。
   */
  async _execute(operation) {
    const { lane, params, invoke, fallback } = operation;
    const signal = params && params.signal;
    if (readConfigSnapshot(this.config) !== this._settingsSnapshot) {
      this._readSettings();
      this.selector.setStrategy(this.settings.strategy);
    }
    this.stats.requests += 1;

    const { wrapped, state } = this._wrapCallbacks(params);
    wrapped.maxRetries = 0;
    const firstLease = requestContext()?.firstLease;
    if ((!firstLease && this.mode === 'croxy') || firstLease?.mode === 'croxy') {
      return this._callFallback(lane, (runner) => invoke(runner, wrapped), { signal, state });
    }
    const maxRetries = Math.max(0, this.settings.retryMax);
    const counted = new Set();
    let attempt = 0;
    let lastError = null;
    let lastEntry = null;

    for (;;) {
      if (signal && signal.aborted) throw lastError || abortError();
      const reserved = requestContext()?.firstLease?.mode === 'socks';
      const anyAlive = reserved ? null : this._selectableEntries({ allowCooling: true, exclude: counted });
      if (!reserved && anyAlive.length === 0) {
        if (!lastError) {
          lastError = new DuckAIError('没有可用的 socks 出口（全部冷却或已移除）', {
            code: 'ERR_POOL_EMPTY',
            status: 502,
          });
        }
        break;
      }
      let entry;
      let handle;
      try {
        handle = await this._leaseSlot({
          signal,
          timeoutMs: this._remainingQueueMs(),
          exclude: counted,
        });
        entry = handle.entry;
      } catch (error) {
        lastError = error;
        break;
      }
      if (!entry) break;
      counted.add(entry.key);
      lastEntry = entry;
      // _acquireSlot 已经预占槽位（原子），这里不再重复增加 inFlight
      entry.stats.requests += 1;
      // v1 记账在 await 之后才调 activeProxyId()，此时 ALS 上下文已结束：
      // 记录"最后实际尝试的出口"，成功/失败都要记（并发下是最近使用的出口）。
      this._lastProxyId = entry.id === null || entry.id === undefined ? null : entry.id;
      const context = requestContext();
      if (context) { context.proxyId = this._lastProxyId; context.upstreamAcquired = true; }
      const startedAt = Date.now();
      try {
        const client = this._clientFor(entry);
        const result = await this._withActiveProxy(entry, () => invoke(client, wrapped));
        this._onRequestSuccess(entry, result, Date.now() - startedAt);
        return result;
      } catch (error) {
        lastError = error;
        const retryable = isRetryableUpstream(error);
        if (retryable) {
          this._onRequestFailure(entry, error, Date.now() - startedAt);
        }
        if (state.flushed) {
          // 已经 flush 给客户端的流式响应禁止重试（需求 §2.4）
          error.flushed = true;
          this.stats.failures += 1;
          throw error;
        }
        if (signal && signal.aborted) {
          this.stats.failures += 1;
          throw error;
        }
        if (!retryable || attempt >= maxRetries) break;
        attempt += 1;
        this.stats.retries += 1;
        const delay = backoffMs(attempt, this.settings.retryBaseMs, this.settings.retryMaxMs);
        this._log('warn', '[proxy] rotating exit after upstream failure', {
          lane,
          node: entry.key,
          attempt,
          delayMs: delay,
          error: errorString(error),
        });
        // Backoff must not retain an otherwise idle upstream lease.
        handle.release();
        await sleep(delay, signal);
      } finally {
        handle.release();
      }
    }

    this._refreshMode();
    this.stats.failures += 1;
    if (lastError?.code === 'ERR_POOL_BUSY' || lastError?.code === 'ERR_QUEUE_TIMEOUT') throw this._queueError(lastError);
    // 池已空（或本次失败是出口/网络/上游暂时故障）→ 回退 croxy，避免整体 502
    const nodeLevel = lastError ? isRetryableUpstream(lastError) : true;
    if (!state.flushed && nodeLevel && this._fallbackSafe()) {
      this._log('warn', '[proxy] socks exits unavailable; falling back to croxy for this request', {
        lane,
        mode: this.mode,
        lastNode: lastEntry && lastEntry.key,
        error: errorString(lastError),
      });
      return this._callFallback(lane, (runner) => invoke(runner, wrapped), { signal, state, max: 0 });
    }
    if (!lastError) {
      throw new DuckAIError('没有可用的上游会话（socks 池为空且无 croxy 回退）', {
        code: 'ERR_UPSTREAM',
        status: 502,
      });
    }
    throw lastError;
  }

  async _callFallback(lane, fallback, options = {}) {
    const runner = this._fallback();
    const context = requestContext();
    if (context) context.proxyId = null;
    this.stats.fallbacks += 1;
    this._lastProxyId = null;
    if (context?.firstLease?.mode === 'socks') {
      context.firstLease.release();
      context.firstLease = null;
    }
    return withRetry(async () => {
      let handle;
      try {
        if (context?.firstLease?.mode === 'croxy') {
          handle = context.firstLease;
          context.firstLease = null;
        } else if (this.capacity) {
          handle = await this.capacity.acquire({ candidates: ['__fallback__'], signal: options.signal || context?.signal, timeoutMs: this._remainingQueueMs() });
        }
        if (context) context.upstreamAcquired = true;
        return await fallback(runner);
      } catch (error) {
        if (error.code === 'ERR_POOL_BUSY' || error.code === 'ERR_QUEUE_TIMEOUT') throw this._queueError(error);
        if (options.state?.flushed) error.flushed = true;
        throw error;
      } finally { handle?.release(); }
    }, {
      max: options.max ?? this.settings.retryMax, baseMs: this.settings.retryBaseMs, maxMs: this.settings.retryMaxMs,
      signal: options.signal || context?.signal, label: 'croxy',
      shouldRetry: (error) => !options.state?.flushed && !error.flushed && error.code !== 'ERR_QUEUE_TIMEOUT' && isRetryableUpstream(error),
    });
  }

  _remainingQueueMs() {
    const context = requestContext();
    // The original admission budget covers the first upstream slot, not later
    // user-requested images or retries after a successful upstream acquisition.
    if (context?.remainingMs && !context.upstreamAcquired) return Math.max(1, context.remainingMs());
    return this.settings.queueTimeoutMs;
  }

  _queueError(error) {
    if (requestContext() && (error.code === 'ERR_POOL_BUSY' || error.code === 'ERR_QUEUE_TIMEOUT')) {
      error.code = 'ERR_QUEUE_TIMEOUT';
      error.status = 429;
      error.retryAfter = Math.max(1, error.retryAfter || 1);
    }
    return error;
  }

  async _leaseSlot(options) {
    const reservedContext = requestContext();
    if (!options._reserving && reservedContext?.firstLease?.mode === 'socks') {
      const handle = reservedContext.firstLease;
      reservedContext.firstLease = null;
      return handle;
    }
    if (!this.capacity) {
      const entry = await this._acquireSlot(options);
      let released = false;
      return { entry, release: () => {
        if (released) return;
        released = true;
        entry.inFlight = Math.max(0, entry.inFlight - 1);
        this._notifySlot();
      } };
    }
    const context = requestContext();
    if (context?.remainingMs && !context.upstreamAcquired && context.remainingMs() <= 0) {
      throw this._queueError(new DuckAIError('queue timeout before upstream acquisition', { code: 'ERR_POOL_BUSY', status: 429 }));
    }
    const candidates = [];
    for (const entry of this.entries.values()) {
      if (entryIsAlive(entry) && !options.exclude?.has(entry.key)) candidates.push(`socks:${entry.key}`);
    }
    const handle = await this.capacity.acquire({ ...options, candidates });
    const entry = this.entries.get(handle.key.slice('socks:'.length));
    if (!entry || entry.retired) {
      handle.release();
      throw new DuckAIError('proxy changed during acquisition', { code: 'ERR_POOL_EMPTY', status: 502 });
    }
    entry.inFlight += 1;
    let released = false;
    return { entry, release: () => {
      if (released) return;
      released = true;
      entry.inFlight = Math.max(0, entry.inFlight - 1);
      handle.release();
    } };
  }

  /* ------------------------------- 对外接口 ------------------------------- */

  /** Reserve the first real exit before the route commits HTTP/SSE headers. */
  async reserveFirst({ signal, timeoutMs }) {
    const context = requestContext();
    if (!context) return;
    if (!(timeoutMs > 0)) throw this._queueError(new DuckAIError('queue timeout', { code: 'ERR_POOL_BUSY', status: 429 }));
    try {
      if (this.mode === 'socks') {
        context.firstLease = { ...(await this._leaseSlot({ signal, timeoutMs, _reserving: true })), mode: 'socks' };
      } else if (this.capacity) {
        context.firstLease = { ...(await this.capacity.acquire({ candidates: ['__fallback__'], signal, timeoutMs })), mode: 'croxy' };
      }
    } catch (error) { throw this._queueError(error); }
  }

  chat(params = {}) {
    const options = params || {};
    return this._execute({
      lane: 'chat',
      params: options,
      invoke: (client, wrapped) => client.chat(wrapped),
      fallback: (runner) => runner.chat(options),
    });
  }

  generateImage(prompt, options = {}) {
    const opts = options || {};
    return this._execute({
      lane: 'image',
      params: opts,
      invoke: (client, wrapped) => client.generateImage(prompt, wrapped),
      fallback: (runner) => runner.generateImage(prompt, opts),
    });
  }

  editImage(image, prompt, options = {}) {
    const opts = options || {};
    return this._execute({
      lane: 'image',
      params: opts,
      invoke: (client, wrapped) => {
        if (typeof client.editImage !== 'function') {
          throw new DuckAIError('current upstream client does not support editImage', {
            code: 'ERR_BAD_REQUEST',
            status: 400,
          });
        }
        return client.editImage(image, prompt, wrapped);
      },
      fallback: (runner) => {
        if (typeof runner.editImage !== 'function') {
          throw new DuckAIError('fallback runner does not support editImage', {
            code: 'ERR_BAD_REQUEST',
            status: 400,
          });
        }
        return runner.editImage(image, prompt, opts);
      },
    });
  }

  /**
   * 拿一条上游会话（契约 §7）。socks 模式按每节点 poolSize 限流并等待；
   * 超时 → 429 ERR_POOL_BUSY（排队超时由 server.js 的 scheduler 统一映射）。
   */
  async acquire(options = {}) {
    const lane = options.lane || 'chat';
    const signal = options.signal;
    const timeoutMs =
      Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : this.settings.queueTimeoutMs;
    if (this.mode === 'croxy') {
      const runner = this._fallback();
      if (typeof runner.acquire === 'function') {
        const handle = await runner.acquire(options);
        return { mode: 'croxy', proxyId: null, ...handle, release: handle.release || (() => {}) };
      }
      if (typeof runner.next === 'function') {
        const entry = await runner.next();
        return {
          mode: 'croxy',
          proxyId: null,
          client: entry.client,
          session: entry,
          release: () => {
            entry.busy = false;
          },
        };
      }
      return { mode: 'croxy', proxyId: null, client: runner, session: null, release() {} };
    }
    const handle = await this._leaseSlot({ signal, timeoutMs, lane });
    const entry = handle.entry;
    let released = false;
    let client;
    try {
      client = this._clientFor(entry);
    } catch (error) {
      // _acquireSlot 已预占槽位；客户端创建失败时必须归还，否则该节点会被永久占满
      handle.release();
      throw error;
    }
    return {
      mode: 'socks',
      proxyId: entry.id === null || entry.id === undefined ? null : entry.id,
      key: entry.key,
      node: entry.node,
      client,
      get inFlight() {
        return entry.inFlight;
      },
      release: () => {
        if (released) return;
        released = true;
        handle.release();
      },
    };
  }

  async _acquireSlot({ signal, timeoutMs, exclude = null }) {
    const deadline = Date.now() + Math.max(1, Number(timeoutMs) || this.settings.queueTimeoutMs);
    for (;;) {
      if (signal && signal.aborted) throw abortError();
      const ready = this._selectableEntries({ allowCooling: false, exclude });
      const withCapacity = ready.filter((entry) => entry.inFlight < this.settings.maxInFlight);
      if (withCapacity.length > 0) {
        const entry = this.selector.select(withCapacity, { exclude });
        if (entry) {
          // 在返回前预占槽位，保证并发请求不会同时选到同一个空闲节点。
          entry.inFlight += 1;
          return entry;
        }
      }
      // 全部出口都在冷却：不直接失败，退而选择最早恢复的那个（需求：冷却只降优先级，
      // 不是永久禁用）；仍有非冷却出口只是满载时，继续等槽位。
      if (ready.length === 0) {
        const cooling = this._selectableEntries({ allowCooling: true, exclude });
        if (cooling.length > 0 && cooling[0].inFlight < this.settings.maxInFlight) {
          cooling[0].inFlight += 1;
          return cooling[0];
        }
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        const error = new DuckAIError('上游池繁忙：等待 socks 出口超时', {
          code: 'ERR_POOL_BUSY',
          status: 429,
        });
        error.retryAfter = Math.max(1, Math.ceil(remaining > 0 ? remaining / 1000 : 1));
        throw error;
      }
      await this._waitForSlot(Math.min(remaining, 1000), signal);
    }
  }

  _waitForSlot(ms, signal) {
    return new Promise((resolve, reject) => {
      let timer = null;
      const waiter = () => {
        cleanup();
        resolve();
      };
      const onAbort = () => {
        cleanup();
        reject(abortError());
      };
      const cleanup = () => {
        if (timer) clearTimeout(timer);
        const index = this._waiters.indexOf(waiter);
        if (index >= 0) this._waiters.splice(index, 1);
        if (signal) signal.removeEventListener('abort', onAbort);
      };
      if (signal && signal.aborted) {
        onAbort();
        return;
      }
      this._waiters.push(waiter);
      timer = setTimeout(() => {
        cleanup();
        resolve();
      }, ms);
      if (timer.unref) timer.unref();
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  _notifySlot() {
    if (this._waiters.length === 0) return;
    const waiters = this._waiters;
    this._waiters = [];
    for (const waiter of waiters) {
      try {
        waiter();
      } catch (error) {
        /* ignore */
      }
    }
  }

  /* -------------------------------- 探测 API ------------------------------- */

  /** 管理后台 POST /proxies/:id/check —— 返回 {ok, latency_ms, error, checked_at}。 */
  async check(id) {
    const numericId = Number(id);
    const entry = [...this.entries.values()].find((item) => Number(item.id) === numericId);
    let transient = null;
    let target = entry;
    if (!target) {
      const raw = this.repoAdapter.get(numericId);
      if (!raw) {
        return { id: numericId, ok: false, latency_ms: null, error: '代理节点不存在', checked_at: Date.now() };
      }
      try {
        transient = this._createEntry(normalizeNode(raw));
      } catch (error) {
        return { id: numericId, ok: false, latency_ms: null, error: error.message, checked_at: Date.now() };
      }
      target = transient;
    }
    const probe = this.monitor ? (entry) => this.monitor.defaultProbe(entry) : null;
    const result = probe
      ? await probe(target)
      : await require('./socks5').probeSocksNode(target.node, {
          target: parseProbeTarget(this.settings.probeTarget),
          timeoutMs: this.settings.probeTimeoutMs,
        });
    applyProbeResult(target, result, { failThreshold: this.settings.failThreshold });
    if (transient) this._disposeEntry(transient);
    else this._refreshMode();
    return {
      id: numericId,
      ok: !!result.ok,
      latency_ms:
        result.latencyMs === undefined || result.latencyMs === null ? null : Math.round(result.latencyMs),
      error: result.ok ? null : errorString(result.error),
      checked_at: result.checkedAt || Date.now(),
    };
  }

  /** POST /proxies/check-all —— 探测所有节点（含 disabled，便于后台展示）。 */
  async checkAll() {
    const targets = [...this.entries.values()];
    const transient = [];
    if (targets.length === 0) {
      const rows = this.repoAdapter.listRaw({ enabledOnly: false }) || [];
      for (const row of rows) {
        try {
          const entry = this._createEntry(normalizeNode(row));
          targets.push(entry);
          transient.push(entry);
        } catch (error) {
          /* skip invalid rows */
        }
      }
    }
    const results = [];
    const probeEntry = (entry) =>
      this.monitor
        ? this.monitor.defaultProbe(entry)
        : require('./socks5').probeSocksNode(entry.node, {
            target: parseProbeTarget(this.settings.probeTarget),
            timeoutMs: this.settings.probeTimeoutMs,
          });
    try {
      for (const entry of targets) {
        const result = await probeEntry(entry);
        applyProbeResult(entry, result, { failThreshold: this.settings.failThreshold });
        results.push({
          id: entry.id,
          ok: !!result.ok,
          latency_ms: result.latencyMs == null ? null : Math.round(result.latencyMs),
          error: result.ok ? null : errorString(result.error),
          checked_at: result.checkedAt || Date.now(),
        });
      }
    } finally {
      for (const entry of transient) this._disposeEntry(entry);
    }
    this._refreshMode();
    return results;
  }

  /* --------------------------------- 快照 --------------------------------- */

  snapshot() {
    const proxies = [...this.entries.values()].map((entry) => {
      const requests = entry.stats.requests || 0;
      const successes = entry.stats.successes || 0;
      return {
        id: entry.id,
        key: entry.key,
        label: entry.label,
        host: entry.node.host,
        port: entry.node.port,
        type: entry.node.type,
        username: entry.node.username ? entry.node.username : null,
        weight: entry.weight,
        enabled: entry.enabled,
        state: entryState(entry),
        alive: entryIsAlive(entry),
        inFlight: entry.inFlight,
        failStreak: entry.failStreak,
        removed: entry.removed,
        broken: entry.broken,
        health: {
          ok: entry.health.ok,
          latency_ms: entry.health.latency_ms,
          checked_at: entry.health.checked_at,
          error: entry.health.error,
        },
        stats: {
          requests,
          successes,
          failures: entry.stats.failures || 0,
          successRate: requests > 0 ? successes / requests : null,
          avgLatencyMs:
            successes > 0 ? Math.round((entry.stats.totalLatencyMs / successes) * 10) / 10 : null,
          todayBytes: entry.stats.dayKey === todayKey() ? entry.stats.todayBytes : 0,
          bytesEstimated: true,
          lastUsedAt: entry.stats.lastUsedAt || null,
          lastError: entry.stats.lastError || null,
        },
      };
    });
    return {
      mode: this.mode,
      enabled: this.settings.enabled,
      strategy: this.settings.strategy,
      source: this._nodeSource || 'none',
      proxies,
      sessions: this._sessions(),
      stats: {
        ...this.stats,
        aliveNodes: proxies.filter((item) => item.alive).length,
        totalNodes: proxies.length,
      },
      health: {
        failThreshold: this.settings.failThreshold,
        checkIntervalMs: this.settings.checkIntervalMs,
        probeTarget: this.settings.probeTarget,
        lastCheckAt: this.monitor ? this.monitor.lastRunAt || null : null,
      },
      degraded: this._degraded,
    };
  }

  _sessions() {
    if (this.mode === 'socks') {
      return this._aliveEntries().map((entry) => ({
        mode: 'socks',
        proxyId: entry.id,
        key: entry.key,
        inFlight: entry.inFlight,
        requests: entry.stats.requests,
        weight: entry.weight,
        state: entryState(entry),
      }));
    }
    const runner = this.fallbackRunner;
    const entries = runner && runner.info && Array.isArray(runner.info.entries) ? runner.info.entries : [];
    return entries.map((entry) => ({
      mode: 'croxy',
      backend: entry.backend || null,
      id: entry.id || null,
      warm: !!entry.warm,
      busy: !!entry.busy,
      standby: !!entry.standby,
    }));
  }

  /* ------------------------------ runner 兼容 ------------------------------ */

  get models() {
    return this.fallbackRunner && this.fallbackRunner.models
      ? this.fallbackRunner.models
      : require('../models').MODELS;
  }

  get freeModels() {
    return this.fallbackRunner && this.fallbackRunner.freeModels
      ? this.fallbackRunner.freeModels
      : require('../models').FREE_MODELS;
  }

  findModel(model) {
    if (this.fallbackRunner && typeof this.fallbackRunner.findModel === 'function') {
      return this.fallbackRunner.findModel(model);
    }
    return require('../models').findModel(model);
  }

  get info() {
    return {
      mode: this.mode,
      nodes: this.entries.size,
      alive: this._aliveEntries().length,
      strategy: this.settings.strategy,
    };
  }
}

function entryState(entry) {
  if (entry.broken) return 'broken';
  if (!entry.enabled) return 'disabled';
  if (entry.removed) return 'removed';
  if (entry.health.ok === null) return 'new';
  return entry.health.ok ? 'alive' : 'failing';
}

function sameNode(a, b) {
  return (
    a.host === b.host &&
    Number(a.port) === Number(b.port) &&
    String(a.type) === String(b.type) &&
    String(a.username || '') === String(b.username || '') &&
    String(a.password || '') === String(b.password || '')
  );
}

function abortError() {
  const error = new Error('request aborted');
  error.name = 'AbortError';
  error.code = 'ABORT_ERR';
  return error;
}

module.exports = {
  UpstreamManager,
  createRepoAdapter,
  isNodeError,
  isRetryableUpstream,
  backoffMs,
  estimateBytes,
  readConfig,
  abortError,
  SOCKS_ERROR_CODES,
};
