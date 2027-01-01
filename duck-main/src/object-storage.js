'use strict';

/**
 * S3 兼容对象存储（AWS S3 / Cloudflare R2 / MinIO / 阿里云 OSS S3 兼容等）。
 *
 * 只用 Node 内置 crypto + undici 实现 SigV4 PUT，避免引入 AWS SDK 的庞大依赖。
 * 生成图会先落本地画廊，再按配置转存到对象存储；API 的 `url` 响应优先返回
 * 对象存储公网 URL，上传失败时可按 `fallbackLocal` 回退到网关本地 URL。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { fetch, Agent } = require('undici');

const UPLOAD_TIMEOUT_MS = 30000;
const PROBE_TIMEOUT_MS = 15000;
const MAX_ATTEMPTS = 2;
const CONCURRENCY = 4;
const TEST_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

function envFlag(name, fallback = false) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  const text = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(text)) return true;
  if (['0', 'false', 'no', 'off'].includes(text)) return false;
  return fallback;
}

function normalizePrefix(value) {
  let prefix = String(value || '').trim().replace(/\\/g, '/');
  prefix = prefix.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!prefix) return '';
  // 去掉 . / .. 片段，避免生成越界 key。
  prefix = prefix
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/');
  return prefix ? `${prefix}/` : '';
}

function normalizeConfig(raw, fromEnv = false) {
  const source = raw || {};
  const env = process.env;
  const pick = (dbKey, envKey, fallback) => {
    if (!fromEnv && source[dbKey] !== undefined && source[dbKey] !== null) return source[dbKey];
    if (fromEnv && env[envKey] !== undefined && env[envKey] !== '') return env[envKey];
    return fallback;
  };
  const enabled = fromEnv ? envFlag('OBJECT_STORAGE_ENABLED', false) : Boolean(source.enabled);
  return {
    enabled,
    endpoint: String(pick('endpoint', 'OBJECT_STORAGE_ENDPOINT', '')).trim().replace(/\/+$/, ''),
    region: String(pick('region', 'OBJECT_STORAGE_REGION', 'auto')).trim() || 'auto',
    bucket: String(pick('bucket', 'OBJECT_STORAGE_BUCKET', '')).trim(),
    accessKeyId: String(pick('access_key_id', 'OBJECT_STORAGE_ACCESS_KEY_ID', '')).trim(),
    secretAccessKey: String(pick('secret_access_key', 'OBJECT_STORAGE_SECRET_ACCESS_KEY', '')).trim(),
    publicBaseUrl: String(pick('public_base_url', 'OBJECT_STORAGE_PUBLIC_BASE_URL', '')).trim().replace(/\/+$/, ''),
    keyPrefix: normalizePrefix(pick('key_prefix', 'OBJECT_STORAGE_KEY_PREFIX', 'duckai/')),
    pathStyle: fromEnv ? envFlag('OBJECT_STORAGE_PATH_STYLE', false) : Boolean(source.path_style),
    cacheControl: String(
      pick('cache_control', 'OBJECT_STORAGE_CACHE_CONTROL', 'public, max-age=31536000, immutable'),
    ).trim(),
    fallbackLocal: fromEnv
      ? envFlag('OBJECT_STORAGE_FALLBACK_LOCAL', true)
      : source.fallback_local === undefined || source.fallback_local === null
        ? true
        : source.fallback_local !== 0 && source.fallback_local !== false,
  };
}

function missingFields(config) {
  const missing = [];
  if (!config.endpoint) missing.push('endpoint');
  if (!config.bucket) missing.push('bucket');
  if (!config.accessKeyId) missing.push('accessKeyId');
  if (!config.secretAccessKey) missing.push('secretAccessKey');
  return missing;
}

function encodeRfc3986(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, (ch) =>
    `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function encodeKey(key) {
  return String(key || '')
    .replace(/^\/+/, '')
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .map(encodeRfc3986)
    .join('/');
}

function hashHex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function amzDateString(date = new Date()) {
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

/**
 * 纯函数：计算 AWS SigV4 请求签名。导出用于单测（AWS 官方示例向量）。
 */
function signAwsV4(options = {}) {
  const method = String(options.method || 'GET').toUpperCase();
  const host = String(options.host || '');
  const canonicalUri = options.canonicalUri || '/';
  const canonicalQuery = options.canonicalQuery || '';
  const payloadHash = options.payloadHash || hashHex('');
  const region = options.region || 'us-east-1';
  const service = options.service || 's3';
  const accessKeyId = options.accessKeyId || '';
  const secretAccessKey = options.secretAccessKey || '';
  const sessionToken = options.sessionToken || '';
  const date = options.date || new Date();
  const amzDate = options.amzDate || amzDateString(date);
  const dateStamp = amzDate.slice(0, 8);
  const includePayloadHash = options.includePayloadHash !== false;

  const headers = {};
  for (const [name, value] of Object.entries(options.headers || {})) {
    headers[String(name).toLowerCase()] = String(value).trim();
  }
  headers.host = host;
  headers['x-amz-date'] = amzDate;
  if (includePayloadHash) headers['x-amz-content-sha256'] = payloadHash;
  if (sessionToken) headers['x-amz-security-token'] = sessionToken;
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((name) => `${name}:${headers[name]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [
    method,
    canonicalUri || '/',
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    hashHex(canonicalRequest),
  ].join('\n');
  const kDate = hmac(Buffer.from(`AWS4${secretAccessKey}`), dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { authorization, amzDate, payloadHash, signedHeaders, canonicalRequest, stringToSign, signature };
}

function mimeExtension(mimeType) {
  const mime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpg';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  return 'bin';
}

function utcDatePath(now = new Date()) {
  return `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${String(
    now.getUTCDate(),
  ).padStart(2, '0')}/`;
}

function endpointInfo(config) {
  let endpoint;
  try {
    endpoint = new URL(config.endpoint);
  } catch (error) {
    throw new Error('对象存储 Endpoint 不是有效 URL');
  }
  if (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') {
    throw new Error('对象存储 Endpoint 只支持 http/https');
  }
  const hostname = endpoint.hostname.replace(/^\[|\]$/g, '');
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':');
  const forcePath = hostname === 'localhost' || isIp;
  return {
    endpoint,
    hostname,
    basePath: endpoint.pathname.replace(/\/+$/, ''),
    pathStyle: Boolean(config.pathStyle) || forcePath,
  };
}

function stripedErrorText(text) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  return value.length > 500 ? `${value.slice(0, 500)}…` : value;
}

class ObjectStorage {
  constructor(options = {}) {
    this.repo = options.repo || require('./db/repo');
    this.logger = options.logger || null;
    this._agent = null;
    this._closed = false;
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
    if (level === 'warn' || level === 'error') {
      // eslint-disable-next-line no-console
      if (fields) console.error(message, fields);
      else console.error(message);
    }
  }

  _dispatcher() {
    if (!this._agent) {
      this._agent = new Agent({
        keepAliveTimeout: 30000,
        keepAliveMaxTimeout: 60000,
        connections: 32,
      });
    }
    return this._agent;
  }

  async close() {
    this._closed = true;
    try {
      await this._agent?.close?.();
    } catch (error) {
      /* ignore */
    }
    this._agent = null;
  }

  config() {
    let raw = null;
    try {
      raw = this.repo && this.repo.storage && typeof this.repo.storage.raw === 'function'
        ? this.repo.storage.raw()
        : null;
    } catch (error) {
      raw = null;
    }
    return normalizeConfig(raw, !raw);
  }

  status() {
    const config = this.config();
    const missing = missingFields(config);
    return {
      config: this.publicConfig(config),
      enabled: config.enabled,
      configured: missing.length === 0,
      missing,
    };
  }

  publicConfig(config = this.config()) {
    return {
      enabled: config.enabled,
      endpoint: config.endpoint,
      region: config.region,
      bucket: config.bucket,
      accessKeyId: config.accessKeyId,
      hasSecret: Boolean(config.secretAccessKey),
      publicBaseUrl: config.publicBaseUrl,
      keyPrefix: config.keyPrefix,
      pathStyle: config.pathStyle,
      cacheControl: config.cacheControl,
      fallbackLocal: config.fallbackLocal,
    };
  }

  enabled() {
    const config = this.config();
    return config.enabled && missingFields(config).length === 0;
  }

  fallbackLocal() {
    return this.config().fallbackLocal;
  }

  keyFor(itemName, mimeType, config = this.config()) {
    const prefix = normalizePrefix(config.keyPrefix);
    const extension = mimeExtension(mimeType);
    const name = itemName || `${crypto.randomUUID()}.${extension}`;
    return `${prefix}${utcDatePath()}${name}`;
  }

  publicUrl(key, config = this.config()) {
    const info = endpointInfo(config);
    const encodedKey = encodeKey(key);
    if (config.publicBaseUrl) {
      return `${config.publicBaseUrl.replace(/\/+$/, '')}/${encodedKey}`;
    }
    if (info.pathStyle) {
      return `${info.endpoint.protocol}//${info.endpoint.host}${info.basePath}/${encodeRfc3986(
        config.bucket,
      )}/${encodedKey}`;
    }
    return `${info.endpoint.protocol}//${config.bucket}.${info.endpoint.host}${info.basePath}/${encodedKey}`;
  }

  buildRequest(config, method, key, body, extraHeaders = {}) {
    const info = endpointInfo(config);
    const encodedKey = encodeKey(key);
    const basePath = info.basePath || '';
    let host;
    let canonicalUri;
    if (info.pathStyle) {
      host = info.endpoint.host;
      canonicalUri = `${basePath}/${encodeRfc3986(config.bucket)}/${encodedKey}`;
    } else {
      host = `${config.bucket}.${info.endpoint.host}`;
      canonicalUri = `${basePath}/${encodedKey}`;
    }
    const url = `${info.endpoint.protocol}//${host}${canonicalUri}`;
    const payload = body == null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(body);
    const payloadHash = hashHex(payload);
    const signed = signAwsV4({
      method,
      host,
      canonicalUri,
      payloadHash,
      region: config.region || 'auto',
      service: 's3',
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      includePayloadHash: true,
    });
    const headers = {
      ...extraHeaders,
      Authorization: signed.authorization,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': signed.amzDate,
    };
    return { url, headers, payload, host, canonicalUri };
  }

  async requestS3(config, method, key, body, extraHeaders = {}) {
    const request = this.buildRequest(config, method, key, body, extraHeaders);
    let lastError = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      try {
        const response = await fetch(request.url, {
          method,
          headers: request.headers,
          ...(method === 'PUT' || method === 'POST' ? { body: request.payload } : {}),
          dispatcher: this._dispatcher(),
          signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
          redirect: 'manual',
        });
        if (!response.ok) {
          let detail = '';
          try {
            detail = stripedErrorText(await response.text());
          } catch (error) {
            /* ignore */
          }
          const failure = new Error(
            `对象存储返回 HTTP ${response.status}${detail ? `：${detail}` : ''}`,
          );
          failure.status = response.status;
          lastError = failure;
          if (response.status >= 500 && attempt + 1 < MAX_ATTEMPTS) {
            await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
            continue;
          }
          throw failure;
        }
        try {
          await response.body?.cancel?.();
        } catch (error) {
          /* ignore */
        }
        return { status: response.status, url: this.publicUrl(key, config) };
      } catch (error) {
        lastError = error;
        if (attempt + 1 < MAX_ATTEMPTS && !error.status) {
          await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
          continue;
        }
        throw error;
      }
    }
    throw lastError || new Error('对象存储上传失败');
  }

  async putObject(key, body, options = {}) {
    const config = this.config();
    const missing = missingFields(config);
    if (missing.length > 0) {
      throw new Error(`对象存储未配置完整：缺少 ${missing.join('、')}`);
    }
    const headers = {};
    if (options.contentType) headers['Content-Type'] = String(options.contentType);
    if (options.cacheControl) headers['Cache-Control'] = String(options.cacheControl);
    return this.requestS3(config, 'PUT', key, body, headers);
  }

  async uploadImages(items, meta = {}) {
    if (!Array.isArray(items) || items.length === 0) return items;
    const config = this.config();
    if (!config.enabled) return items;
    const missing = missingFields(config);
    if (missing.length > 0) {
      this._log('warn', '[storage] object storage enabled but incomplete; keeping local URLs', {
        missing,
      });
      for (const item of items) item.objectError = `对象存储未配置完整：缺少 ${missing.join('、')}`;
      return items;
    }
    let next = 0;
    const worker = async () => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        const item = items[index];
        try {
          let buffer = item.buffer;
          if (!buffer) {
            const configModule = require('./config');
            const outputDir = configModule.get().outputDir;
            buffer = await fs.promises.readFile(path.join(outputDir, item.name));
          }
          const key = this.keyFor(item.name, item.mimeType, config);
          const result = await this.putObject(key, buffer, {
            contentType: item.mimeType,
            cacheControl: config.cacheControl,
          });
          item.objectKey = key;
          item.objectUrl = result.url;
          if (this.repo && this.repo.images && typeof this.repo.images.setObjectUrl === 'function') {
            try {
              this.repo.images.setObjectUrl(item.name, result.url);
            } catch (error) {
              this._log('warn', '[storage] failed to record object_url', { file: item.name, error: error.message });
            }
          }
        } catch (error) {
          item.objectError = error.message || String(error);
          this._log('warn', '[storage] image upload failed; keeping local URL', {
            file: item.name,
            model: meta.model || null,
            error: item.objectError,
          });
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, items.length) }, () => worker()),
    );
    return items;
  }

  async probePublic(url) {
    if (!url) return { status: 0, ok: false };
    try {
      let response = await fetch(url, {
        method: 'HEAD',
        dispatcher: this._dispatcher(),
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        redirect: 'follow',
      });
      let status = response.status;
      try {
        await response.body?.cancel?.();
      } catch (error) {
        /* ignore */
      }
      if (status === 405 || status === 501) {
        response = await fetch(url, {
          method: 'GET',
          headers: { Range: 'bytes=0-0' },
          dispatcher: this._dispatcher(),
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
          redirect: 'follow',
        });
        status = response.status;
        try {
          await response.body?.cancel?.();
        } catch (error) {
          /* ignore */
        }
      }
      return { status, ok: status >= 200 && status < 300 };
    } catch (error) {
      return { status: 0, ok: false, error: error.message || String(error) };
    }
  }

  async test() {
    const config = this.config();
    const missing = missingFields(config);
    if (missing.length > 0) {
      return { ok: false, error: `对象存储未配置完整：缺少 ${missing.join('、')}`, missing };
    }
    const key = `${normalizePrefix(config.keyPrefix)}_healthcheck/duckai-${Date.now()}-${crypto
      .randomBytes(4)
      .toString('hex')}.png`;
    const uploaded = await this.putObject(key, TEST_PNG, {
      contentType: 'image/png',
      cacheControl: 'no-cache',
    });
    const publicUrl = uploaded.url;
    const probe = await this.probePublic(publicUrl);
    return {
      ok: true,
      key,
      url: publicUrl,
      uploadStatus: uploaded.status,
      publicStatus: probe.status,
      publicReachable: probe.ok,
      publicError: probe.error || null,
    };
  }
}

module.exports = {
  ObjectStorage,
  signAwsV4,
  normalizeConfig,
  normalizePrefix,
  missingFields,
  encodeKey,
  TEST_PNG,
};
