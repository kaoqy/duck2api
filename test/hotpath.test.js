'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BatchWriter } = require('../duck-main/src/db/writer');
const { metrics, Counter, Histogram, Gauge } = require('../duck-main/src/observability/metrics');
const config = require('../duck-main/src/config');

// Keep the logger fixture small without changing the process environment for other code.
const previousBufferSize = process.env.LOG_BUFFER_SIZE;
process.env.LOG_BUFFER_SIZE = '100';
const logger = require('../duck-main/src/observability/logger');
if (previousBufferSize === undefined) delete process.env.LOG_BUFFER_SIZE;
else process.env.LOG_BUFFER_SIZE = previousBufferSize;

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeWriter(t, options = {}) {
  const rows = [];
  const sqlite = {
    transaction(fn) { fn(); },
    run(sql, params) { rows.push({ sql, params }); },
  };
  const writer = new BatchWriter({ sqlite, flushMs: 60000, ...options });
  t.after(() => writer.close());
  return { writer, rows };
}

function quietLogger(t) {
  const previousLevel = config.value('log.level');
  const previousFormat = config.value('log.format');
  assert.equal(config.set('log.level', 'error').ok, true);
  assert.equal(config.set('log.format', 'text').ok, true);
  const stdout = [];
  const stderr = [];
  t.mock.method(console, 'log', (line) => stdout.push(line));
  t.mock.method(console, 'error', (line) => stderr.push(line));
  t.after(() => {
    config.set('log.level', previousLevel);
    config.set('log.format', previousFormat);
  });
  return { stdout, stderr };
}

test('hotpath writer: default threshold remains synchronous for library compatibility', (t) => {
  const { writer, rows } = makeWriter(t, { flushRows: 2 });
  writer.write('first');
  assert.equal(rows.length, 0);
  writer.write('second', [2]);
  assert.deepEqual(rows, [{ sql: 'first', params: [] }, { sql: 'second', params: [2] }]);
  assert.equal(writer.pending, 0);
  assert.equal(writer.stats().flushes, 1);
});

test('hotpath writer: deferred threshold coalesces writes outside the caller stack', async (t) => {
  const { writer, rows } = makeWriter(t, { flushRows: 2, deferThresholdFlush: true });
  for (let index = 0; index < 5; index += 1) assert.equal(writer.write(`row${index}`), true);
  assert.equal(rows.length, 0);
  assert.equal(writer.pending, 5);
  await nextTurn();
  assert.deepEqual(rows.map((row) => row.sql), ['row0', 'row1', 'row2', 'row3', 'row4']);
  assert.equal(writer.pending, 0);
  assert.equal(writer.stats().written, 5);
  assert.equal(writer.stats().flushes, 1);
});

test('hotpath writer: deferred overflow remains bounded and accounts for dropped oldest rows', async (t) => {
  const { writer, rows } = makeWriter(t, { capacity: 3, flushRows: 2, deferThresholdFlush: true });
  for (let index = 0; index < 5; index += 1) writer.write(`row${index}`);
  assert.equal(writer.pending, 3);
  assert.equal(writer.stats().dropped, 2);
  assert.equal(rows.length, 0);
  await nextTurn();
  assert.deepEqual(rows.map((row) => row.sql), ['row2', 'row3', 'row4']);
  const stats = writer.stats();
  assert.equal(stats.written + stats.failed + stats.dropped + stats.pending, 5);
  assert.equal(stats.flushes, 1);
});

test('hotpath writer: explicit flush cancels the deferred callback and is synchronous', async (t) => {
  const { writer, rows } = makeWriter(t, { flushRows: 1, deferThresholdFlush: true });
  writer.write('explicit');
  const result = writer.flush();
  assert.equal(result.ok, true);
  assert.equal(result.written, 1);
  assert.equal(rows.length, 1);
  const flushedAt = writer.stats().lastFlushAt;
  await nextTurn();
  assert.equal(writer.stats().flushes, 1);
  assert.equal(writer.stats().lastFlushAt, flushedAt);
});

test('hotpath writer: close drains synchronously and rejects later writes', async (t) => {
  const { writer, rows } = makeWriter(t, { flushRows: 1, deferThresholdFlush: true });
  writer.write('closing');
  assert.equal(writer.close().written, 1);
  assert.equal(rows.length, 1);
  assert.equal(writer.write('too-late'), false);
  await nextTurn();
  assert.equal(writer.stats().flushes, 1);
  assert.equal(writer.pending, 0);
});

test('hotpath writer: deferred mode retains the timer below threshold', async (t) => {
  const { writer, rows } = makeWriter(t, { flushMs: 10, flushRows: 50, deferThresholdFlush: true });
  writer.write('timer');
  assert.equal(rows.length, 0);
  await wait(30);
  assert.equal(rows.length, 1);
  assert.equal(writer.pending, 0);
});

test('hotpath writer: deferred transaction salvage preserves failures and recovery', async (t) => {
  const rows = [];
  const errors = [];
  const sqlite = {
    transaction() { throw new Error('batch rejected'); },
    run(sql) {
      if (sql === 'bad') throw new Error('bad row');
      rows.push(sql);
    },
  };
  const { writer } = makeWriter(t, {
    sqlite,
    flushRows: 2,
    deferThresholdFlush: true,
    logger: { error(message, fields) { errors.push({ message, fields }); } },
  });
  writer.write('good');
  writer.write('bad');
  await nextTurn();
  assert.deepEqual(rows, ['good']);
  assert.equal(writer.stats().written, 1);
  assert.equal(writer.stats().failed, 1);
  assert.equal(writer.healthy(), false);
  assert.equal(errors.length, 1);
  writer.write('recovered');
  assert.equal(writer.flush().ok, true);
  assert.equal(writer.healthy(), true);
  assert.equal(writer.stats().lastError, null);
  assert.equal(writer.stats().written, 2);
  assert.equal(writer.stats().failed, 1);
  assert.equal(writer.pending, 0);
});

test('hotpath writer: configure reschedules threshold and timer without inline I/O in deferred mode', async (t) => {
  const { writer, rows } = makeWriter(t, { flushRows: 50, deferThresholdFlush: true });
  writer.write('one');
  writer.write('two');
  const configured = writer.configure({ flushRows: 2, flushMs: 10 });
  assert.equal(configured.flushRows, 2);
  assert.equal(configured.flushMs, 10);
  assert.equal(rows.length, 0);
  await nextTurn();
  assert.equal(rows.length, 2);
  writer.write('three');
  await wait(30);
  assert.equal(rows.length, 3);
  assert.equal(writer.stats().flushes, 2);
});

test('hotpath writer: raising the threshold cancels an already queued immediate', async (t) => {
  const { writer, rows } = makeWriter(t, { flushRows: 1, deferThresholdFlush: true });
  writer.write('waiting');
  writer.configure({ flushRows: 50 });
  await nextTurn();
  assert.equal(rows.length, 0);
  assert.equal(writer.pending, 1);
  assert.equal(writer.close().written, 1);
});

test('hotpath logger: ring is bounded, unfiltered, chronological, and filters before limiting', (t) => {
  const { stdout, stderr } = quietLogger(t);
  let now = 1000;
  t.mock.method(Date, 'now', () => ++now);
  for (let index = 0; index < 125; index += 1) {
    logger[index % 3 === 0 ? 'warn' : 'debug'](`ring-${index}`);
  }
  const items = logger.query({ limit: 2000 });
  assert.equal(logger.bufferSize(), 100);
  assert.equal(items.length, 100);
  assert.equal(items[0].msg, 'ring-25');
  assert.equal(items.at(-1).msg, 'ring-124');
  assert.ok(items.every((item, index) => index === 0 || item.id === items[index - 1].id + 1));
  assert.deepEqual(logger.query({ level: 'warn', limit: 4 }).map((item) => item.msg), [
    'ring-114', 'ring-117', 'ring-120', 'ring-123',
  ]);
  const since = items.at(-8).ts;
  assert.deepEqual(logger.query({ level: 'warn', since, limit: 2 }),
    items.filter((item) => item.level === 'warn' && item.ts >= since).slice(-2));
  assert.equal(logger.query({ limit: 1.9 }).length, 1);
  assert.equal(logger.query({ level: 'unknown', limit: 2000 }).length, 100);
  items.pop();
  assert.equal(logger.bufferSize(), 100);
  assert.deepEqual(stdout, []);
  assert.deepEqual(stderr, []);
});

test('hotpath logger: field snapshots retain JSON normalization and truncation semantics', (t) => {
  quietLogger(t);
  const nested = { value: 1, omitted: undefined, nonfinite: NaN, date: new Date(0) };
  const cyclic = {};
  cyclic.self = cyclic;
  const large = { text: 'x'.repeat(700) };
  logger.debug('fields', {
    nested,
    array: [undefined, Infinity],
    absent: undefined,
    long: 'a'.repeat(601),
    large,
    error: new Error('sample'),
    cyclic,
    bigint: 1n,
    nonfinite: NaN,
  });
  nested.value = 2;
  const fields = logger.query({ limit: 1 })[0].fields;
  assert.deepEqual(fields.nested, { value: 1, nonfinite: null, date: new Date(0).toJSON() });
  assert.deepEqual(fields.array, [null, null]);
  assert.equal(Object.hasOwn(fields, 'absent'), false);
  assert.equal(fields.long, `${'a'.repeat(600)}...`);
  assert.equal(fields.large, `${JSON.stringify(large).slice(0, 600)}...`);
  assert.equal(fields.error, 'sample');
  assert.equal(fields.cyclic, '[object Object]');
  assert.equal(fields.bigint, '1');
  assert.equal(Number.isNaN(fields.nonfinite), true);
});

test('hotpath logger: live level and format changes keep console routing and ring semantics', (t) => {
  const { stdout, stderr } = quietLogger(t);
  config.set('log.level', 'debug');
  logger.info('human', { count: 1 });
  assert.match(stdout[0], /\] INFO human count=1$/);
  config.set('log.level', 'warn');
  logger.info('hidden');
  assert.equal(stdout.length, 1);
  assert.equal(logger.query({ limit: 1 })[0].msg, 'hidden');
  config.set('log.format', 'json');
  logger.error('json', { count: 2 });
  const json = JSON.parse(stdout[1]);
  assert.equal(json.level, 'error');
  assert.equal(json.msg, 'json');
  assert.equal(json.count, 2);
  assert.equal(stderr.length, 0);
  config.set('log.format', 'text');
  logger.warn('warning');
  assert.match(stderr[0], /\] WARN warning$/);
});

test('hotpath metrics: label identity is order-independent without stale object caching', () => {
  const counter = new Counter('test', 'test');
  counter.inc();
  counter.inc({});
  assert.equal(counter.get(), 2);
  counter.inc({ lane: 'chat' }, 3);
  assert.equal(counter.get({ lane: 'chat' }), 3);
  counter.inc({ status: 200, lane: 'chat' }, 4);
  assert.equal(counter.get({ lane: 'chat', status: 200 }), 4);
  counter.inc({ z: 3, a: 1, m: 2 }, 5);
  assert.equal(counter.get({ m: 2, z: 3, a: 1 }), 5);
  const labels = { lane: 'image', status: 200 };
  counter.inc(labels);
  labels.status = 500;
  counter.inc(labels, 2);
  assert.equal(counter.get({ status: 200, lane: 'image' }), 1);
  assert.equal(counter.get({ status: 500, lane: 'image' }), 2);
});

test('hotpath metrics: gauge updates reuse a series while retaining the latest labels', () => {
  const gauge = new Gauge('test', 'test');
  gauge.set({ lane: 'chat', status: 200 }, 1);
  const latestLabels = { status: 200, lane: 'chat' };
  gauge.set(latestLabels, 2);
  assert.equal(gauge.get({ lane: 'chat', status: 200 }), 2);
  assert.equal(gauge.snapshot().length, 1);
  assert.equal(gauge.snapshot()[0].labels, latestLabels);
});

test('hotpath metrics: aggregate percentile uses the requested percentile across labels', (t) => {
  metrics.reset();
  t.after(() => metrics.reset());
  assert.equal(metrics.percentile('total_ms', 50), null);
  metrics.observe('total_ms', 10, { lane: 'chat' });
  metrics.observe('total_ms', 20, { lane: 'image' });
  metrics.observe('total_ms', 50, { lane: 'chat' });
  metrics.observe('total_ms', 100, { lane: 'image' });
  assert.equal(metrics.percentile('total_ms', 25), 10);
  assert.equal(metrics.percentile('total_ms', 50), 25);
  assert.equal(metrics.percentile('total_ms', 75), 50);
  assert.equal(metrics.percentile('total_ms', 95), 100);
  assert.equal(metrics.percentile('total_ms', 99), 100);
  assert.equal(metrics.percentile('total_ms', 50, { lane: 'chat' }), 10);
  assert.equal(metrics.percentile('unknown', 50), null);
  assert.deepEqual(metrics.aggregate('total_ms'), {
    count: 4, avg: 45, p50: 25, p95: 100, p99: 100, max: 100,
  });
});

test('hotpath metrics: histogram overflow and empty aggregate shapes remain compatible', () => {
  const histogram = new Histogram('test', 'test', [10, 20]);
  assert.equal(histogram.aggregatePercentile(50), null);
  assert.deepEqual(histogram.aggregate(), { count: 0, avg: null, p50: null, p95: null, p99: null, max: null });
  histogram.observe({ lane: 'chat' }, 5);
  histogram.observe({ lane: 'image' }, 30);
  histogram.observe({ lane: 'chat' }, Infinity);
  histogram.observe({ lane: 'chat' }, -1);
  // Existing histogram semantics estimate the rank within the selected bucket,
  // so a single sample in the first bucket estimates its upper bound (10).
  assert.equal(histogram.percentile({ lane: 'chat' }, 50), 10);
  assert.equal(histogram.aggregatePercentile(50), 10);
  assert.equal(histogram.aggregatePercentile(95), 30);
  assert.deepEqual(histogram.aggregate(), { count: 2, avg: 18, p50: 10, p95: 30, p99: 30, max: 30 });
});
