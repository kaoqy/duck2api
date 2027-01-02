'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const config = require('../duck-main/src/config');
const { Scheduler } = require('../duck-main/src/queue/scheduler');
const { ResourceBroker } = require('../duck-main/src/queue/resource-broker');
const { requestContext } = require('../duck-main/src/queue/context');
const { UpstreamManager } = require('../duck-main/src/proxy/manager');
const { openDatabase, closeDatabase, getDb, db } = require('../duck-main/src/db');
const { SqliteDatabase } = require('../duck-main/src/db/driver');
const keys = require('../duck-main/src/db/repo/keys');
const proxies = require('../duck-main/src/db/repo/proxies');
const requestLog = require('../duck-main/src/db/repo/requestLog');
const { errorString } = require('../duck-main/src/proxy/health');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('performance settings are canonical, grouped, bounded and aliases migrate without duplicates', () => {
  config.replaceOverrides({});
  const items = config.describe();
  assert.equal(items.length, 71);
  assert.equal(new Set(items.map((item) => item.key)).size, items.length);
  for (const [key, value] of Object.entries({
    'queue.maxGlobal': 1000, 'queue.maxPerKey': 100, 'chat.maxConcurrency': 64, 'image.maxConcurrency': 8,
  })) assert.equal(items.find((item) => item.key === key).default, value);
  assert.equal(items.find((item) => item.key === 'image.maxConcurrency').group, 'queue');
  const tlsItem = items.find((item) => item.key === 'socks.tlsVerify');
  assert.equal(tlsItem.default, true, '默认校验上游 TLS 证书');
  assert.equal(tlsItem.group, 'proxy');
  assert.equal(config.groups().reduce((sum, group) => sum + group.count, 0), items.length);
  for (const item of items) {
    assert.equal(typeof item.common, 'boolean');
    assert.ok(item.label && item.env && item.group);
    if (item.type === 'int') assert.ok(item.default >= item.min && item.default <= item.max);
    if (item.live.startsWith('重启')) assert.equal(item.restart, true);
  }
  for (const key of ['proxy.queueWaitMs', 'proxy.clientPoolSize', 'proxy.reloadMs', 'image.retries', 'image.retryDelayMs']) {
    assert.equal(items.some((item) => item.key === key), false);
  }
  config.loadDbOverrides([
    { key: 'proxy.queueWaitMs', value: '4000' }, { key: 'queue.timeoutMs', value: '5000' },
    { key: 'image.retries', value: '1' }, { key: 'image.retryDelayMs', value: '750' },
  ]);
  assert.equal(config.value('queue.timeoutMs'), 5000);
  assert.equal(config.value('retry.max'), 1);
  assert.equal(config.value('retry.baseMs'), 750);
  assert.equal(config.set('proxy.queueWaitMs', 6000).ok, true);
  assert.equal(config.value('queue.timeoutMs'), 6000);
  config.replaceOverrides({});
});

test('direct fallback derives capacity from lane caps rather than a nonexistent Croxy pool', async () => {
  const values = { 'croxy.enabled': false, 'chat.maxConcurrency': 3, 'image.maxConcurrency': 2, 'pool.size': 1 };
  const broker = new ResourceBroker({ config: { value: (key) => values[key] } });
  broker.update('one', [{ key: '__fallback__', alive: true }]);
  assert.equal(broker.snapshot().totalCapacity, 5);
  const handles = await Promise.all(Array.from({ length: 5 }, (_, id) => broker.acquire({ owner: 'one', id, candidates: ['__fallback__'], timeoutMs: 0 })));
  await assert.rejects(broker.acquire({ owner: 'two', id: 1, candidates: ['__fallback__'], timeoutMs: 0 }), { code: 'ERR_POOL_BUSY' });
  for (const handle of handles) handle.release();
  broker.close();
});

test('finite cluster quota reserves atomically across SQLite connections; unlimited counters are additive', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duck-shared-quota-'));
  const file = path.join(dir, 'quota.db');
  let other;
  try {
    openDatabase({ file, sharedQuotas: true, busyTimeoutMs: 200, flushRows: 1000, flushMs: 10000 });
    const now = Date.UTC(2027, 0, 2, 1);
    const created = keys.create({ name: 'finite', quota_daily: 2, now });
    other = new SqliteDatabase(file, { busyTimeoutMs: 200 });
    const first = keys.consume(created.id, { now });
    assert.equal(first.ok, true);
    assert.equal(first.used, 1);
    assert.equal(other.get('SELECT quota_used_today AS used FROM api_key WHERE id = ?', [created.id]).used, 1, 'finite quota visible before batch flush');
    const reserveSql = `UPDATE api_key SET quota_used_today = quota_used_today + 1
      WHERE id = ? AND quota_used_today < quota_daily RETURNING quota_used_today AS used`;
    assert.equal(other.get(reserveSql, [created.id]).used, 2);
    assert.equal(keys.consume(created.id, { now }).ok, false);
    assert.equal(other.get(reserveSql, [created.id]), undefined);
    db.flush();
    assert.equal(other.get('SELECT quota_used_today AS used FROM api_key WHERE id = ?', [created.id]).used, 2, 'batch touch never overwrites reserved quota');
    keys.resetQuota(created.id, now);
    assert.equal(keys.consume(created.id, { now }).used, 1);
    assert.equal(keys.consume(created.id, { now: now + 86400000 }).used, 1);
    const unlimited = keys.create({ name: 'unlimited', now });
    keys.consume(unlimited.id, { now });
    keys.consume(unlimited.id, { now });
    other.run('UPDATE api_key SET quota_day = ?, quota_used_today = 3 WHERE id = ?', ['2027-01-02', unlimited.id]);
    db.flush();
    assert.equal(other.get('SELECT quota_used_today AS used FROM api_key WHERE id = ?', [unlimited.id]).used, 5);
    assert.equal(getDb().sharedQuotas, true);
  } finally {
    other?.close();
    closeDatabase();
    assert.equal(path.dirname(file), dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('proxy score persistence is batched, additive and timestamp-guarded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duck-score-'));
  const file = path.join(dir, 'score.db');
  try {
    openDatabase({ file, flushRows: 1000, flushMs: 10000 });
    const created = proxies.create({ label: 'score', host: '127.0.0.1', port: 1080 });
    assert.equal(proxies.updateScore(created.id, {
      priority: 90,
      fail_count: 0,
      success_count_delta: 1,
      last_success_at: 1000,
      cooldown_until: 0,
      event_at: 1000,
    }), true);
    let row = getDb().sqlite.get(
      'SELECT priority, fail_count, success_count, last_success_at FROM proxy_node WHERE id = ?',
      [created.id],
    );
    assert.equal(row.priority, 90);
    assert.equal(row.success_count, 1);
    assert.equal(row.last_success_at, 1000);

    // 旧事件（批量落库延迟 / 另一个 worker 的旧快照）不能覆盖更新的 priority、
    // fail_count、cooldown，但成功计数仍累加、时间戳只向前。
    proxies.updateScore(created.id, {
      priority: 10,
      fail_count: 5,
      success_count_delta: 1,
      last_success_at: 900,
      event_at: 900,
    });
    row = getDb().sqlite.get(
      'SELECT priority, fail_count, success_count, last_success_at FROM proxy_node WHERE id = ?',
      [created.id],
    );
    assert.equal(row.priority, 90);
    assert.equal(row.fail_count, 0);
    assert.equal(row.success_count, 2);
    assert.equal(row.last_success_at, 1000);

    proxies.updateScore(created.id, {
      priority: 40,
      fail_count: 2,
      last_failure_at: 2000,
      event_at: 2000,
    });
    row = getDb().sqlite.get(
      'SELECT priority, fail_count, last_failure_at FROM proxy_node WHERE id = ?',
      [created.id],
    );
    assert.equal(row.priority, 40);
    assert.equal(row.fail_count, 2);
    assert.equal(row.last_failure_at, 2000);

    // Manager 合并同一窗口内的多次成功：只落库一次，delta 累加。
    const calls = [];
    const manager = new UpstreamManager({
      config: { value: () => undefined, get: () => ({}) },
      logger: { info() {}, warn() {}, error() {}, debug() {} },
      repoAdapter: {
        available: true,
        listRaw: () => [],
        get: () => null,
        setHealth: () => false,
        updateScore: (id, patch) => {
          calls.push({ id, patch });
          return true;
        },
      },
    });
    manager._queueScore(created.id, { priority: 95, success_count_delta: 1, event_at: 3000 });
    manager._queueScore(created.id, { priority: 100, success_count_delta: 1, event_at: 3001 });
    assert.equal(calls.length, 0, '窗口内不立即写库');
    assert.equal(manager._flushScores(), 1);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].patch.success_count_delta, 2);
    assert.equal(calls[0].patch.priority, 100);
    assert.equal(calls[0].patch.event_at, 3001);
    assert.equal(manager._flushScores(), 0, '重复 flush 不重复写');
  } finally {
    closeDatabase();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('request log stores failure text, filters by text/error code and summarizes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'duck-reqlog-'));
  const file = path.join(dir, 'log.db');
  try {
    openDatabase({ file, flushRows: 1, flushMs: 10000 });
    requestLog.insert({
      ts: 1000,
      kind: 'image',
      path: '/v1/images/generations',
      status: 502,
      error_code: 'ERR_HTML_CHALLENGE',
      err_msg: 'duck.ai returned an HTML page (HTTP 400)',
      model: 'gpt-image-2',
      key_id: 1,
      total_ms: 100,
    });
    requestLog.insert({
      ts: 2000,
      kind: 'image',
      path: '/v1/images/generations',
      status: 503,
      error_code: 'ERR_CIRCUIT_OPEN',
      err_msg: 'upstream circuit is open',
      model: 'gpt-image-2',
      key_id: 1,
    });
    requestLog.insert({
      ts: 3000,
      kind: 'chat',
      path: '/v1/chat/completions',
      status: 200,
      model: 'gpt-6-luna',
      key_id: 1,
    });
    db.flush();

    const all = requestLog.list({ limit: 10 });
    assert.equal(all.total, 3);
    assert.equal(all.items[0].err_msg, null, '成功请求没有错误信息');
    assert.equal(all.items[1].err_msg, 'upstream circuit is open');

    const summary = requestLog.summary({});
    assert.equal(summary.total, 3);
    assert.equal(summary.ok, 1);
    assert.equal(summary.failed, 2);
    assert.equal(summary.errors.find((item) => item.code === 'ERR_HTML_CHALLENGE').count, 1);
    assert.equal(requestLog.list({ q: 'challenge' }).total, 1);
    assert.equal(requestLog.list({ error_code: 'ERR_CIRCUIT' }).total, 1);
    assert.equal(requestLog.list({ kind: 'chat' }).total, 1);
    assert.equal(requestLog.list({ status: 'error' }).total, 2);
    assert.equal(requestLog.summary({ kind: 'image' }).failed, 2);
  } finally {
    closeDatabase();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('fetch failures keep their underlying network cause in logs', () => {
  const error = new TypeError('fetch failed');
  error.cause = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
  assert.equal(errorString(error), 'fetch failed (ECONNRESET: read ECONNRESET)');
  const aggregate = new TypeError('fetch failed');
  aggregate.cause = new AggregateError(
    [Object.assign(new Error('connect timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' })],
    '',
  );
  assert.match(errorString(aggregate), /UND_ERR_CONNECT_TIMEOUT/);
  assert.equal(errorString('plain'), 'plain');
});

test('proxy manager schedules a bounded re-probe when every exit is removed', async () => {
  const manager = new UpstreamManager({
    config: { value: () => undefined, get: () => ({}) },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
    repoAdapter: {
      available: true,
      listRaw: () => [],
      get: () => null,
      setHealth: () => false,
      updateScore: () => false,
    },
  });
  let probes = 0;
  manager.monitor = { checkAll: async () => { probes += 1; } };
  manager.entries = new Map([['1', { ...entry(1), removed: true, health: { ok: false } }]]);
  manager._lastRecoverAt = Date.now() - 5000;
  manager._refreshMode();
  await delay(30);
  assert.equal(probes, 1, '池子被摘空后应立即重测，而不是等下一个 5 分钟周期');
  manager._closed = true;
  if (manager._recoverTimer) clearTimeout(manager._recoverTimer);
});

function entry(id) {
  return {
    key: String(id), id, node: { weight: 1 }, enabled: true, removed: false,
    weight: 1, priority: 100, inFlight: 0, cooldownUntil: 0, failCount: 0, successCount: 0,
    health: { ok: true, latency_ms: 1 }, clients: [],
    stats: { requests: 0, successes: 0, failures: 0, totalLatencyMs: 0, todayBytes: 0 },
  };
}

test('first proxy lease is consumed once and released before retry backoff', async () => {
  const values = { 'chat.maxConcurrency': 2, 'queue.maxGlobal': 20, 'queue.maxPerKey': 10, 'queue.timeoutMs': 500,
    'proxy.maxInFlight': 1, 'retry.max': 1, 'retry.baseMs': 200, 'retry.maxMs': 200, 'proxy.strategy': 'weighted' };
  const cfg = { value: (key) => values[key] };
  const broker = new ResourceBroker({ config: cfg });
  let acquires = 0;
  const capacity = {
    resources: (entries) => broker.update('one', entries), updateResource: (item) => broker.updateOne('one', item),
    acquire: (options) => broker.acquire({ ...options, owner: 'one', id: String(++acquires) }),
  };
  const manager = new UpstreamManager({ config: cfg, capacity, logger: { warn() {}, info() {} } });
  manager.entries = new Map([['1', entry(1)], ['2', entry(2)]]);
  manager.mode = 'socks';
  manager._publishResources();
  let calls = 0;
  manager._clientFor = (selected) => ({ chat: async () => {
    calls += 1;
    if (selected.id === 1) throw Object.assign(new Error('temporary'), { code: 'ERR_UPSTREAM', status: 502 });
    assert.equal(requestContext().proxyId, 2);
    return { text: 'ok' };
  } });
  const scheduler = new Scheduler({ config: cfg });
  scheduler.beforeTask = (ctx) => manager.reserveFirst({ signal: ctx.signal, timeoutMs: ctx.remainingMs() });
  const result = scheduler.run({ keyId: 'one' }, () => manager.chat({}));
  await delay(30);
  assert.equal(broker.snapshot().active, 0, 'backoff does not retain the failed proxy lease');
  assert.deepEqual(await result, { text: 'ok' });
  assert.equal(calls, 2);
  assert.equal(acquires, 2, 'reservation reused by first attempt; exactly one new lease for retry');
  assert.equal(broker.snapshot().active, 0);
  scheduler.close();
  broker.close();
});
