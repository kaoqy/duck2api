'use strict';

/**
 * 对象存储配置接口（/admin/api/storage）。
 *
 *   GET   /       当前配置（secret 永不返回，只返回 hasSecret）
 *   PATCH /       保存配置；secret 留空表示保持原值，clearSecret=true 清空
 *   POST  /test   上传一张 1x1 测试图并探测公网 URL 是否可访问
 */

const { sendError, badRequest, wrap, bodyOf, toBoolOrNull } = require('./helpers');

const DEFAULTS = {
  enabled: 0,
  endpoint: null,
  region: 'auto',
  bucket: null,
  access_key_id: null,
  secret_access_key: null,
  public_base_url: null,
  key_prefix: 'duckai/',
  path_style: 0,
  cache_control: 'public, max-age=31536000, immutable',
  fallback_local: 1,
};

function text(value, max) {
  if (value === undefined || value === null) return '';
  const result = String(value).trim();
  if (result.length > max) return null;
  return result;
}

function validateUrl(value, label, max = 512) {
  const textValue = text(value, max);
  if (textValue === null) return { ok: false, error: `${label} 过长` };
  if (!textValue) return { ok: true, value: '' };
  let parsed;
  try {
    parsed = new URL(textValue);
  } catch (error) {
    return { ok: false, error: `${label} 不是有效 URL` };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: `${label} 只支持 http/https` };
  }
  return { ok: true, value: textValue.replace(/\/+$/, '') };
}

function validateStorage(body, currentRaw) {
  const current = { ...DEFAULTS, ...(currentRaw || {}) };
  const next = { ...current };
  const has = (key) => body[key] !== undefined;

  if (has('enabled')) {
    const enabled = toBoolOrNull(body.enabled);
    if (enabled === null) return { ok: false, error: 'enabled 需为布尔值' };
    next.enabled = enabled ? 1 : 0;
  }
  if (has('endpoint')) {
    const endpoint = validateUrl(body.endpoint, 'Endpoint');
    if (!endpoint.ok) return endpoint;
    next.endpoint = endpoint.value || null;
  }
  if (has('region')) {
    const region = text(body.region, 64);
    if (region === null) return { ok: false, error: 'Region 过长' };
    next.region = region || 'auto';
  }
  if (has('bucket')) {
    const bucket = text(body.bucket, 255);
    if (bucket === null) return { ok: false, error: 'Bucket 过长' };
    if (bucket && (/[\s/\\]/.test(bucket) || /[\u0000-\u001f\u007f]/.test(bucket))) {
      return { ok: false, error: 'Bucket 名称不能包含空白、斜杠或控制字符' };
    }
    next.bucket = bucket || null;
  }
  if (has('accessKeyId')) {
    const accessKeyId = text(body.accessKeyId, 256);
    if (accessKeyId === null) return { ok: false, error: 'Access Key ID 过长' };
    next.access_key_id = accessKeyId || null;
  }
  if (body.clearSecret === true) {
    next.secret_access_key = null;
  } else if (has('secretAccessKey')) {
    const secret = text(body.secretAccessKey, 1024);
    if (secret === null) return { ok: false, error: 'Secret Access Key 过长' };
    // 管理员接口不回传 secret；留空表示"保持原值"，避免误清空。
    if (secret !== '') next.secret_access_key = secret;
  }
  if (has('publicBaseUrl')) {
    const publicBaseUrl = validateUrl(body.publicBaseUrl, 'Public Base URL');
    if (!publicBaseUrl.ok) return publicBaseUrl;
    next.public_base_url = publicBaseUrl.value || null;
  }
  if (has('keyPrefix')) {
    const keyPrefix = text(body.keyPrefix, 256);
    if (keyPrefix === null) return { ok: false, error: 'Key Prefix 过长' };
    next.key_prefix = keyPrefix;
  }
  if (has('pathStyle')) {
    const pathStyle = toBoolOrNull(body.pathStyle);
    if (pathStyle === null) return { ok: false, error: 'pathStyle 需为布尔值' };
    next.path_style = pathStyle ? 1 : 0;
  }
  if (has('cacheControl')) {
    const cacheControl = text(body.cacheControl, 256);
    if (cacheControl === null) return { ok: false, error: 'Cache-Control 过长' };
    next.cache_control = cacheControl || DEFAULTS.cache_control;
  }
  if (has('fallbackLocal')) {
    const fallbackLocal = toBoolOrNull(body.fallbackLocal);
    if (fallbackLocal === null) return { ok: false, error: 'fallbackLocal 需为布尔值' };
    next.fallback_local = fallbackLocal ? 1 : 0;
  }
  return { ok: true, value: next };
}

function createStorageRoutes(ctx) {
  const express = require('express');
  const router = express.Router();
  const { repo, services } = ctx;

  function storage() {
    return services && services.objectStorage ? services.objectStorage : null;
  }

  function view() {
    const runner = storage();
    if (runner && typeof runner.status === 'function') return runner.status();
    return {
      config: repo.storage.publicView(),
      enabled: false,
      configured: false,
      missing: ['objectStorage'],
    };
  }

  router.get(
    '/storage',
    wrap((req, res) => {
      const status = view();
      res.json({ item: status.config, status: { enabled: status.enabled, configured: status.configured, missing: status.missing } });
    }),
  );

  router.patch(
    '/storage',
    wrap((req, res) => {
      const checked = validateStorage(bodyOf(req), repo.storage.raw());
      if (!checked.ok) return badRequest(res, checked.error);
      repo.storage.save(checked.value);
      const runner = storage();
      if (runner && typeof runner.reload === 'function') runner.reload();
      const status = view();
      return res.json({
        item: status.config,
        status: { enabled: status.enabled, configured: status.configured, missing: status.missing },
      });
    }),
  );

  router.post(
    '/storage/test',
    wrap(async (req, res) => {
      const runner = storage();
      if (!runner || typeof runner.test !== 'function') {
        return sendError(res, 503, 'ERR_NOT_READY', '对象存储服务未就绪');
      }
      let result;
      try {
        result = await runner.test();
      } catch (error) {
        return sendError(res, 502, 'ERR_OBJECT_STORAGE', error.message || '对象存储测试上传失败');
      }
      if (!result.ok && result.missing) {
        return sendError(res, 400, 'ERR_BAD_REQUEST', result.error || '对象存储未配置完整', { result });
      }
      return res.json({ result });
    }),
  );

  return router;
}

module.exports = { createStorageRoutes, validateStorage };
