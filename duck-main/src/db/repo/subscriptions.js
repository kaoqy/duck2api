'use strict';

/**
 * SOCKS 代理订阅仓储。
 *
 * 订阅只保存 URL / 自动更新间隔 / 最近同步状态；真正的代理节点写入
 * `proxy_node`（带 subscription_id + external_key），由代理池统一调度。
 */

const { getDb, nowMs } = require('../index');

const INTERVAL_MIN = 60;
const INTERVAL_MAX = 7 * 24 * 3600;

function clampInterval(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 1800;
  return Math.max(INTERVAL_MIN, Math.min(INTERVAL_MAX, Math.round(numeric)));
}

function toPublic(row) {
  if (!row) return null;
  const interval = clampInterval(row.interval_sec);
  const lastFetch = row.last_fetch_at ? Number(row.last_fetch_at) : null;
  return {
    id: Number(row.id),
    name: row.name,
    url: row.url,
    enabled: Boolean(row.enabled),
    interval_sec: interval,
    user_agent: row.user_agent || null,
    last_fetch_at: lastFetch,
    last_success_at: row.last_success_at ? Number(row.last_success_at) : null,
    last_error: row.last_error || null,
    last_count: Number(row.last_count || 0),
    next_fetch_at: row.enabled && lastFetch ? lastFetch + interval * 1000 : null,
    created_at: row.created_at,
    updated_at: row.updated_at || null,
  };
}

function list() {
  return getDb()
    .sqlite.all('SELECT * FROM proxy_subscription ORDER BY id ASC')
    .map(toPublic);
}

function get(id) {
  return getDb().sqlite.get('SELECT * FROM proxy_subscription WHERE id = ?', [Number(id)]);
}

function getPublic(id) {
  return toPublic(get(id));
}

function create(data = {}, now = nowMs()) {
  const state = getDb();
  const result = state.sqlite.run(
    `INSERT INTO proxy_subscription
       (name, url, enabled, interval_sec, user_agent, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      String(data.name),
      String(data.url),
      data.enabled === false ? 0 : 1,
      clampInterval(data.interval_sec),
      data.user_agent == null || data.user_agent === '' ? null : String(data.user_agent),
      now,
      now,
    ],
  );
  return getPublic(Number(result.lastInsertRowid));
}

const PATCHABLE = new Set(['name', 'url', 'enabled', 'interval_sec', 'user_agent']);

function update(id, patch = {}, now = nowMs()) {
  const state = getDb();
  const sets = [];
  const params = [];
  for (const key of PATCHABLE) {
    if (patch[key] === undefined) continue;
    if (key === 'enabled') {
      sets.push('enabled = ?');
      params.push(patch[key] ? 1 : 0);
    } else if (key === 'interval_sec') {
      sets.push('interval_sec = ?');
      params.push(clampInterval(patch[key]));
    } else if (key === 'user_agent') {
      sets.push('user_agent = ?');
      params.push(patch[key] == null || patch[key] === '' ? null : String(patch[key]));
    } else {
      sets.push(`${key} = ?`);
      params.push(String(patch[key]));
    }
  }
  if (!sets.length) return getPublic(id);
  sets.push('updated_at = ?');
  params.push(now);
  state.sqlite.run(`UPDATE proxy_subscription SET ${sets.join(', ')} WHERE id = ?`, [...params, Number(id)]);
  return getPublic(id);
}

function remove(id) {
  const result = getDb().sqlite.run('DELETE FROM proxy_subscription WHERE id = ?', [Number(id)]);
  return result.changes > 0;
}

function markSync(id, result = {}, now = nowMs()) {
  const state = getDb();
  const ok = result.ok !== false;
  state.sqlite.run(
    `UPDATE proxy_subscription
        SET last_fetch_at = ?,
            last_success_at = CASE WHEN ? = 1 THEN ? ELSE last_success_at END,
            last_error = ?,
            last_count = ?,
            updated_at = ?
      WHERE id = ?`,
    [
      Number(result.fetched_at || now),
      ok ? 1 : 0,
      Number(result.success_at || now),
      result.error ? String(result.error).slice(0, 500) : null,
      Math.max(0, Number(result.count) || 0),
      now,
      Number(id),
    ],
  );
  return getPublic(id);
}

function due(now = nowMs()) {
  return getDb()
    .sqlite.all('SELECT * FROM proxy_subscription WHERE enabled = 1 ORDER BY id ASC')
    .filter((row) => {
      const interval = clampInterval(row.interval_sec) * 1000;
      const last = row.last_fetch_at ? Number(row.last_fetch_at) : 0;
      return !last || now - last >= interval;
    });
}

function enabled() {
  return getDb().sqlite.all('SELECT * FROM proxy_subscription WHERE enabled = 1 ORDER BY id ASC');
}

module.exports = {
  INTERVAL_MIN,
  INTERVAL_MAX,
  clampInterval,
  toPublic,
  list,
  get,
  getPublic,
  create,
  update,
  remove,
  markSync,
  due,
  enabled,
};
