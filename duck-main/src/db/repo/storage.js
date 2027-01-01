'use strict';

/**
 * 对象存储配置仓储（单行表 storage_config，id 固定为 1）。
 *
 * 管理接口只返回公开字段与 `hasSecret`；secret_access_key 永远不离开仓储，
 * 只有 `raw()` 供 ObjectStorage 服务签名使用。
 */

const { getDb, nowMs } = require('../index');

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

function row() {
  return getDb().sqlite.get('SELECT * FROM storage_config WHERE id = 1') || null;
}

function raw() {
  const current = row();
  if (!current) return null;
  return { ...DEFAULTS, ...current };
}

function publicView() {
  const current = raw();
  if (!current) {
    return {
      enabled: false,
      endpoint: '',
      region: 'auto',
      bucket: '',
      accessKeyId: '',
      hasSecret: false,
      publicBaseUrl: '',
      keyPrefix: 'duckai/',
      pathStyle: false,
      cacheControl: DEFAULTS.cache_control,
      fallbackLocal: true,
      updatedAt: null,
    };
  }
  return {
    enabled: Boolean(current.enabled),
    endpoint: current.endpoint || '',
    region: current.region || 'auto',
    bucket: current.bucket || '',
    accessKeyId: current.access_key_id || '',
    hasSecret: Boolean(current.secret_access_key),
    publicBaseUrl: current.public_base_url || '',
    keyPrefix: current.key_prefix || DEFAULTS.key_prefix,
    pathStyle: Boolean(current.path_style),
    cacheControl: current.cache_control || DEFAULTS.cache_control,
    fallbackLocal: current.fallback_local !== 0,
    updatedAt: current.updated_at || null,
  };
}

/**
 * 保存完整配置。调用方负责保留未提供的 secret（patch.secret_access_key 为
 * undefined 时沿用旧值；显式 null/'' 才清空）。
 */
function save(next = {}, now = nowMs()) {
  const state = getDb();
  const value = {
    enabled: next.enabled ? 1 : 0,
    endpoint: next.endpoint || null,
    region: next.region || 'auto',
    bucket: next.bucket || null,
    access_key_id: next.access_key_id || null,
    secret_access_key: next.secret_access_key || null,
    public_base_url: next.public_base_url || null,
    key_prefix: next.key_prefix || DEFAULTS.key_prefix,
    path_style: next.path_style ? 1 : 0,
    cache_control: next.cache_control || DEFAULTS.cache_control,
    fallback_local: next.fallback_local === false ? 0 : 1,
    updated_at: now,
  };
  state.sqlite.run(
    `INSERT INTO storage_config
       (id, enabled, endpoint, region, bucket, access_key_id, secret_access_key,
        public_base_url, key_prefix, path_style, cache_control, fallback_local, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       enabled = excluded.enabled,
       endpoint = excluded.endpoint,
       region = excluded.region,
       bucket = excluded.bucket,
       access_key_id = excluded.access_key_id,
       secret_access_key = excluded.secret_access_key,
       public_base_url = excluded.public_base_url,
       key_prefix = excluded.key_prefix,
       path_style = excluded.path_style,
       cache_control = excluded.cache_control,
       fallback_local = excluded.fallback_local,
       updated_at = excluded.updated_at`,
    [
      value.enabled,
      value.endpoint,
      value.region,
      value.bucket,
      value.access_key_id,
      value.secret_access_key,
      value.public_base_url,
      value.key_prefix,
      value.path_style,
      value.cache_control,
      value.fallback_local,
      value.updated_at,
    ],
  );
  return publicView();
}

function clear() {
  getDb().sqlite.run('DELETE FROM storage_config WHERE id = 1');
  return publicView();
}

module.exports = { DEFAULTS, row, raw, publicView, save, clear };
