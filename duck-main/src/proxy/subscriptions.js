'use strict';

/**
 * SOCKS 代理订阅：拉取、解析、写入代理池、按订阅间隔自动更新。
 *
 * 支持常见订阅格式：
 *   - 明文 / base64 的 `socks5://user:pass@host:port#name` 列表
 *   - `host:port`、`host:port:user:pass`、`user:pass@host:port`
 *   - Clash `proxies:` YAML（只取 socks5 / socks4 条目）
 *   - JSON（数组或 `{ proxies: [...] }`）
 *
 * 订阅同步是后台任务：HTTP 请求走 undici，不占用代理池；同步完成后再通知
 * UpstreamManager 重新加载代理节点。
 */

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PROXIES = 5000;
const DEFAULT_USER_AGENT = 'DuckAI-Gateway/0.2 (subscription sync)';
const FETCH_TIMEOUT_MS = 30000;
const DEFAULT_TICK_MS = 15000;

function unquote(text) {
  let value = String(text == null ? '' : text).trim();
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      value = value.slice(1, -1);
    }
  }
  return value.replace(/\\"/g, '"').replace(/\\'/g, "'").trim();
}

function unquoteYamlValue(text) {
  let value = String(text == null ? '' : text).trim();
  if (!value) return '';
  if (!/^['"]/.test(value)) {
    const hash = value.indexOf(' #');
    if (hash >= 0) value = value.slice(0, hash).trim();
  }
  return unquote(value);
}

function parsePort(value, fallback = 0) {
  const port = Math.trunc(Number(value));
  if (!Number.isFinite(port) || port < 1 || port > 65535) return fallback;
  return port;
}

function safeDecodeURI(text) {
  try {
    return decodeURIComponent(String(text || ''));
  } catch (error) {
    return String(text || '');
  }
}

function normalizeProxyType(value) {
  const type = String(value || '').trim().toLowerCase();
  if (!type) return 'socks5';
  if (type === 'socks' || type === 'socks5' || type === 'socks5h') return 'socks5';
  if (type === 'socks4' || type === 'socks4a') return 'socks4';
  return null;
}

function externalKey(proxy) {
  return `${proxy.type}|${String(proxy.host).toLowerCase()}|${proxy.port}|${String(proxy.username || '')}`;
}

function makeProxy(input) {
  const type = normalizeProxyType(input.type);
  if (!type) return { skipped: true, reason: `unsupported type ${input.type}` };
  const host = String(input.host || input.server || input.address || '').trim().replace(/^\[|\]$/g, '');
  const port = parsePort(input.port, 0);
  if (!host || !port) return { skipped: true, reason: 'missing host or port' };
  if (host.length > 255 || /[\s/?#@]/.test(host)) return { skipped: true, reason: 'invalid host' };
  const username = input.username == null || input.username === '' ? null : String(input.username);
  const password = input.password == null || input.password === '' ? null : String(input.password);
  const label = String(input.label || input.name || `${host}:${port}`).trim().slice(0, 64) || `${host}:${port}`;
  const proxy = { type, host, port, username, password, label };
  proxy.external_key = externalKey(proxy);
  return { proxy };
}

function parseUri(text) {
  const match = /^(socks5h?|socks4a?|socks):\/\/(.*)$/i.exec(text);
  if (!match) return null;
  try {
    const url = new URL(text);
    const type = /^socks4/i.test(url.protocol) ? 'socks4' : 'socks5';
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const port = parsePort(url.port, type === 'socks4' ? 1080 : 1080);
    if (!host || !port) return null;
    return {
      type,
      host,
      port,
      username: url.username ? safeDecodeURI(url.username) : null,
      password: url.password ? safeDecodeURI(url.password) : null,
      label: url.hash ? safeDecodeURI(url.hash.slice(1)) : undefined,
    };
  } catch (error) {
    return null;
  }
}

function parseLine(raw) {
  let text = String(raw || '').trim();
  if (!text) return null;
  if (text.startsWith('#') || text.startsWith('//') || text.startsWith(';')) return null;
  const uri = parseUri(text);
  if (uri) return uri;

  // 去掉行尾 #label
  let label;
  const hash = text.lastIndexOf('#');
  if (hash > 0) {
    label = text.slice(hash + 1).trim() || undefined;
    text = text.slice(0, hash).trim();
  }

  // [ipv6]:port[:user[:pass]][@tag]
  let match = /^\[([0-9a-fA-F:]+)\]:(\d{1,5})(?::([^:]*))?(?::(.*))?(?:@(.+))?$/.exec(text);
  if (match) {
    return {
      type: 'socks5',
      host: match[1],
      port: Number(match[2]),
      username: match[3] || null,
      password: match[4] || null,
      label: label || match[5],
    };
  }

  const at = text.lastIndexOf('@');
  if (at > 0) {
    const left = text.slice(0, at);
    const right = text.slice(at + 1);
    const leftParts = left.split(':');
    const rightParts = right.split(':');
    // user:pass@host:port
    if (leftParts.length === 2 && rightParts.length === 2) {
      const port = parsePort(rightParts[1], 0);
      if (port) {
        return {
          type: 'socks5',
          host: rightParts[0],
          port,
          username: leftParts[0] || null,
          password: leftParts[1] || null,
          label,
        };
      }
    }
    // host:port:user:pass@tag
    if (leftParts.length >= 2) {
      const port = parsePort(leftParts[1], 0);
      if (port) {
        return {
          type: 'socks5',
          host: leftParts[0],
          port,
          username: leftParts[2] || null,
          password: leftParts.length > 3 ? leftParts.slice(3).join(':') : null,
          label: label || right || undefined,
        };
      }
    }
  }

  const parts = text.split(':');
  if (parts.length === 2) {
    const port = parsePort(parts[1], 0);
    if (!port) return null;
    return { type: 'socks5', host: parts[0], port, label };
  }
  if (parts.length >= 4) {
    const port = parsePort(parts[1], 0);
    if (!port) return null;
    return {
      type: 'socks5',
      host: parts[0],
      port,
      username: parts[2] || null,
      password: parts.slice(3).join(':') || null,
      label,
    };
  }
  return null;
}

function parseKeyValue(text, target) {
  const index = text.indexOf(':');
  if (index <= 0) return;
  const key = text.slice(0, index).trim();
  if (!key) return;
  target[key] = unquoteYamlValue(text.slice(index + 1));
}

function parseFlowMap(text) {
  const object = {};
  const body = text.trim().replace(/^\{/, '').replace(/\}$/, '');
  let current = '';
  let quote = '';
  const parts = [];
  for (const char of body) {
    if (quote) {
      current += char;
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === ',') {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current);
  for (const part of parts) parseKeyValue(part, object);
  return object;
}

function parseClashProxies(text) {
  const lines = String(text || '').split(/\r?\n/);
  let inProxies = false;
  let baseIndent = 0;
  const items = [];
  let current = null;
  for (const rawLine of lines) {
    const line = rawLine.replace(/\t/g, '  ');
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;
    if (!inProxies) {
      if (/^proxies\s*:\s*$/.test(trimmed)) {
        inProxies = true;
        baseIndent = indent;
        continue;
      }
      const inline = /^proxies\s*:\s*(\[.*\])\s*$/.exec(trimmed);
      if (inline) {
        const json = tryJson(inline[1]);
        if (json) return { items: Array.isArray(json) ? json : json.proxies || [], format: 'clash-inline' };
      }
      continue;
    }
    if (indent <= baseIndent && !trimmed.startsWith('-')) break;
    if (trimmed.startsWith('-')) {
      if (current) items.push(current);
      current = {};
      const rest = trimmed.slice(1).trim();
      if (rest.startsWith('{')) {
        current = parseFlowMap(rest);
      } else if (rest) {
        parseKeyValue(rest, current);
      }
      continue;
    }
    if (current) parseKeyValue(trimmed, current);
  }
  if (current) items.push(current);
  return { items, format: 'clash' };
}

function tryJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

function jsonItems(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    if (Array.isArray(value.proxies)) return value.proxies;
    if (Array.isArray(value.data)) return value.data;
    if (Array.isArray(value.items)) return value.items;
  }
  return [];
}

function maybeBase64(text) {
  const compact = String(text || '').replace(/\s+/g, '');
  if (compact.length < 16 || compact.length % 4 === 1) return null;
  if (!/^[A-Za-z0-9+/=_-]+$/.test(compact)) return null;
  try {
    const normalized = compact.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(normalized, 'base64').toString('utf8');
    if (!decoded || decoded.includes('\uFFFD')) return null;
    if (decoded.includes('://') || /(^|\n)\s*proxies\s*:/.test(decoded) || /^[\s]*[\[{]/.test(decoded)) return decoded;
    if (decoded.split(/\r?\n/).some((line) => /^\s*(?:\[[^\]]+\]|[^\s:#]+):\d{1,5}(?::|$|\s|#)/.test(line))) return decoded;
  } catch (error) {
    return null;
  }
  return null;
}

function looksLikePlainLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .some((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return false;
      return /^(socks5h?|socks4a?|socks):\/\//i.test(trimmed) ||
        /^(?:\[[^\]]+\]|[^\s:#]+):\d{1,5}(?::|$|\s|#)/.test(trimmed) ||
        /^[^@\s]+@[^@\s]+$/.test(trimmed);
    });
}

function normalizeItems(items, options = {}) {
  const proxies = [];
  const seen = new Set();
  let skipped = 0;
  const max = Math.min(MAX_PROXIES, Math.max(1, Number(options.maxProxies) || MAX_PROXIES));
  for (const item of items || []) {
    if (proxies.length >= max) {
      skipped += 1;
      continue;
    }
    let candidate = null;
    if (typeof item === 'string') {
      candidate = parseLine(item);
    } else if (item && typeof item === 'object') {
      candidate = {
        type: item.type || item.scheme || 'socks5',
        host: item.server || item.host || item.address,
        port: item.port,
        username: item.username !== undefined ? item.username : item.user,
        password: item.password !== undefined ? item.password : item.pass,
        label: item.name || item.label || item.remark,
      };
    }
    if (!candidate) {
      skipped += 1;
      continue;
    }
    const made = makeProxy(candidate);
    if (made.skipped) {
      skipped += 1;
      continue;
    }
    if (seen.has(made.proxy.external_key)) continue;
    seen.add(made.proxy.external_key);
    proxies.push(made.proxy);
  }
  return { proxies, skipped };
}

function parseSubscription(body, options = {}) {
  const original = String(body == null ? '' : body).replace(/^\uFEFF/, '').trim();
  if (!original) return { proxies: [], skipped: 0, format: 'empty' };
  let text = original;
  if (!looksLikePlainLines(text) && !/(^|\n)\s*proxies\s*:/.test(text) && !/^[\[{]/.test(text)) {
    const decoded = maybeBase64(text);
    if (decoded) text = decoded.trim();
  }

  let format = 'lines';
  let items = [];
  let skipped = 0;

  if (/^[\[{]/.test(text)) {
    const json = tryJson(text);
    if (json) {
      format = 'json';
      items = jsonItems(json);
    }
  }
  if (!items.length && /(^|\n)\s*proxies\s*:/.test(text)) {
    const clash = parseClashProxies(text);
    format = clash.format;
    items = clash.items;
  }
  if (!items.length) {
    format = 'lines';
    items = text.split(/\r?\n/).map(parseLine).filter(Boolean);
  }

  const normalized = normalizeItems(items, options);
  return { proxies: normalized.proxies, skipped: skipped + normalized.skipped, format };
}

function errorMessage(error) {
  if (!error) return 'unknown error';
  if (typeof error === 'string') return error;
  return error.message || String(error);
}

async function readTextResponse(response, maxBytes = MAX_BYTES) {
  const declared = Number(response.headers && response.headers.get ? response.headers.get('content-length') || 0 : 0);
  if (Number.isFinite(declared) && declared > maxBytes) throw new Error(`响应超过 ${Math.round(maxBytes / 1024 / 1024)} MiB 上限`);
  const body = response.body;
  if (!body || typeof body.getReader !== 'function') {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) throw new Error(`响应超过 ${Math.round(maxBytes / 1024 / 1024)} MiB 上限`);
    return text;
  }
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`响应超过 ${Math.round(maxBytes / 1024 / 1024)} MiB 上限`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    try { reader.releaseLock(); } catch (error) { /* ignore */ }
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchSubscriptionText(fetchImpl, url, userAgent) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch (error) {
    throw new Error('订阅 URL 无效');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('订阅 URL 只支持 http/https');
  }
  const response = await fetchImpl(parsed.href, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': userAgent || DEFAULT_USER_AGENT,
      Accept: 'text/plain, application/json, application/yaml, text/yaml, */*',
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    const status = response.status;
    try { await response.body?.cancel?.(); } catch (error) { /* ignore */ }
    throw new Error(`订阅返回 HTTP ${status}`);
  }
  return readTextResponse(response);
}

class SubscriptionService {
  constructor(options = {}) {
    this.repo = options.repo || require('../db/repo');
    this.logger = options.logger || null;
    this.proxyManager = options.proxyManager || null;
    this.fetch = options.fetch || require('undici').fetch;
    this.tickMs = Math.max(5000, Number(options.tickMs) || DEFAULT_TICK_MS);
    this.timer = null;
    this.closed = false;
    this.syncing = new Map();
    this._ticking = false;
  }

  _log(level, message, fields) {
    const logger = this.logger;
    if (logger && typeof logger[level] === 'function') {
      try { logger[level](message, fields); return; } catch (error) { /* ignore */ }
    }
    if (level === 'warn' || level === 'error') {
      // eslint-disable-next-line no-console
      if (fields) console.error(message, fields); else console.error(message);
    }
  }

  start() {
    if (this.timer || this.closed) return this;
    this._tick().catch(() => {});
    this.timer = setInterval(() => { this._tick().catch(() => {}); }, this.tickMs);
    if (this.timer.unref) this.timer.unref();
    return this;
  }

  stop() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    return this;
  }

  async _tick() {
    if (this.closed || this._ticking) return;
    this._ticking = true;
    try {
      const due = this.repo.subscriptions.due(Date.now());
      for (const sub of due) {
        if (this.closed) break;
        await this.sync(sub.id);
      }
    } finally {
      this._ticking = false;
    }
  }

  async sync(id) {
    const key = String(id);
    if (this.syncing.has(key)) return this.syncing.get(key);
    const promise = this._sync(id).finally(() => this.syncing.delete(key));
    this.syncing.set(key, promise);
    return promise;
  }

  async _sync(id) {
    const subscription = this.repo.subscriptions.get(id);
    if (!subscription) return { ok: false, error: '订阅不存在' };
    const fetchedAt = Date.now();
    try {
      const text = await fetchSubscriptionText(this.fetch, subscription.url, subscription.user_agent);
      const parsed = parseSubscription(text);
      // 同步期间订阅可能被删除：不要在删除后把节点重新写回池里。
      if (!this.repo.subscriptions.get(subscription.id)) {
        return { ok: false, error: '订阅已删除' };
      }
      // 空结果保护：订阅站点临时维护 / 返回了登录页时，解析会得到 0 个节点。
      // 这时不要把已有节点全部删掉，按同步失败处理并保留旧节点。
      if (parsed.proxies.length === 0) {
        const existing =
          typeof this.repo.proxies.listBySubscription === 'function'
            ? this.repo.proxies.listBySubscription(subscription.id)
            : [];
        if (existing.length > 0) {
          throw new Error(
            `订阅内容中没有可用 SOCKS 节点（跳过 ${parsed.skipped} 项），已保留现有 ${existing.length} 个节点`,
          );
        }
      }
      const result = this.repo.proxies.syncSubscriptionProxies(subscription.id, parsed.proxies, Date.now());
      const updated = this.repo.subscriptions.markSync(
        subscription.id,
        { ok: true, count: result.count, fetched_at: fetchedAt, success_at: Date.now() },
        Date.now(),
      );
      try { this.proxyManager?.applyConfig?.(); } catch (error) { this._log('warn', '[subscription] proxy reload failed', { error: errorMessage(error) }); }
      this._log('info', '[subscription] synced', {
        id: subscription.id,
        name: subscription.name,
        count: result.count,
        removed: result.removed,
        format: parsed.format,
        skipped: parsed.skipped,
      });
      return { ok: true, count: result.count, removed: result.removed, format: parsed.format, skipped: parsed.skipped, subscription: updated };
    } catch (error) {
      const message = errorMessage(error);
      const updated = this.repo.subscriptions.markSync(
        subscription.id,
        { ok: false, error: message, fetched_at: fetchedAt, count: 0 },
        Date.now(),
      );
      this._log('warn', '[subscription] sync failed', { id: subscription.id, name: subscription.name, error: message });
      return { ok: false, error: message, subscription: updated };
    }
  }

  async syncAll() {
    const subscriptions = this.repo.subscriptions.enabled();
    const results = [];
    for (const subscription of subscriptions) {
      results.push(await this.sync(subscription.id));
    }
    return results;
  }

  status() {
    return {
      subscriptions: this.repo.subscriptions.list(),
      syncing: [...this.syncing.keys()].map((id) => Number(id)).filter(Number.isFinite),
    };
  }
}

module.exports = {
  DEFAULT_USER_AGENT,
  MAX_BYTES,
  MAX_PROXIES,
  makeProxy,
  externalKey,
  parseSubscription,
  parseLine,
  parseClashProxies,
  parseUri,
  fetchSubscriptionText,
  SubscriptionService,
};
