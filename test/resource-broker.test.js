'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ResourceBroker } = require('../duck-main/src/queue/resource-broker');

function setup(t, overrides = {}, now) {
  const values = {
    'proxy.maxInFlight': 1,
    'pool.size': 4,
    'proxy.strategy': 'weighted',
    'queue.timeoutMs': 1000,
    ...overrides,
  };
  const broker = new ResourceBroker({ config: { value: (key) => values[key] }, now });
  t.after(() => broker.close());
  return { broker, values };
}

function node(key, extra = {}) {
  return { key, alive: true, weight: 1, priority: 100, cooldownUntil: 0, ...extra };
}

function acquire(broker, owner, id, candidates, extra = {}) {
  return broker.acquire({ owner, id, candidates, timeoutMs: 1000, ...extra });
}

function inFlight(broker, key) {
  return broker.snapshot().resources.find((resource) => resource.key === key)?.inFlight || 0;
}

test('two owners share hard per-resource and combined SOCKS/fallback caps', async (t) => {
  const { broker } = setup(t, { 'pool.size': 3 });
  const topology = [node('socks:a'), node('socks:b'), node('__fallback__')];
  broker.update('w1', topology);
  broker.update('w2', topology);
  const a = await acquire(broker, 'w1', 'a', ['socks:a']);
  const waitingA = acquire(broker, 'w2', 'a', ['socks:a']);
  assert.equal(broker.snapshot().active, 1, 'free capacity on b cannot overfill a');
  assert.equal(broker.snapshot().pending, 1);
  const fallback = await acquire(broker, 'w2', 'fallback', ['__fallback__']);
  const waitingB = acquire(broker, 'w1', 'b', ['socks:b']);
  assert.deepEqual(
    { active: broker.snapshot().active, total: broker.snapshot().totalCapacity, alive: broker.snapshot().aliveSocks },
    { active: 2, total: 2, alive: 2 },
  );
  assert.equal(broker.snapshot().pending, 2, 'fallback cannot increase the global SOCKS-derived capacity');
  a.release();
  const nextA = await waitingA;
  assert.equal(inFlight(broker, 'socks:a'), 1);
  assert.equal(broker.snapshot().pending, 1);
  fallback.release();
  const b = await waitingB;
  assert.equal(broker.snapshot().active, 2);
  nextA.release();
  b.release();
  assert.equal(broker.snapshot().active, 0);
});

test('without alive SOCKS, pool.size is the fallback and total cap', async (t) => {
  const { broker } = setup(t, { 'pool.size': 2 });
  broker.update('w1', [node('__fallback__'), node('socks:dead', { alive: false })]);
  broker.update('w2', [node('__fallback__')]);
  const first = await acquire(broker, 'w1', 1, ['__fallback__']);
  const second = await acquire(broker, 'w2', 1, ['__fallback__']);
  const waiting = acquire(broker, 'w2', 2, ['__fallback__']);
  assert.equal(broker.snapshot().aliveSocks, 0);
  assert.equal(broker.snapshot().totalCapacity, 2);
  assert.equal(broker.snapshot().active, 2);
  assert.equal(broker.snapshot().pending, 1);
  first.release();
  const third = await waiting;
  assert.equal(inFlight(broker, '__fallback__'), 2);
  second.release();
  third.release();
});

test('all-cooling selects earliest only and never bypasses either cap', async (t) => {
  const { broker } = setup(t, {}, () => 1000);
  broker.update('w1', [
    node('socks:late', { cooldownUntil: 3000 }),
    node('socks:early', { cooldownUntil: 2000 }),
    node('__fallback__'),
  ]);
  const first = await acquire(broker, 'w1', 1, ['socks:late', 'socks:early']);
  assert.equal(first.key, 'socks:early');
  const waiting = acquire(broker, 'w2', 1, ['socks:late', 'socks:early']);
  assert.equal(broker.snapshot().active, 1);
  assert.equal(broker.snapshot().pending, 1, 'do not overfill earliest or spill to a later cooling node');
  const late = await acquire(broker, 'w2', 2, ['socks:late']);
  const fallbackWait = acquire(broker, 'w2', 3, ['__fallback__']);
  assert.equal(broker.snapshot().active, 2);
  assert.equal(broker.snapshot().pending, 2, 'cooling leases still consume the combined cap');
  first.release();
  const next = await waiting;
  assert.equal(next.key, 'socks:early');
  assert.equal(inFlight(broker, 'socks:early'), 1);
  late.release();
  const fallback = await fallbackWait;
  next.release();
  fallback.release();
});

test('ready-but-full nodes do not trigger the cooling escape hatch', async (t) => {
  let now = 1000;
  const { broker } = setup(t, {}, () => now);
  broker.update('w1', [node('socks:ready'), node('socks:cool', { cooldownUntil: 2000 })]);
  const first = await acquire(broker, 'w1', 1, ['socks:ready']);
  const waiting = acquire(broker, 'w2', 1, ['socks:ready', 'socks:cool'], { timeoutMs: 2000 });
  assert.equal(broker.snapshot().pending, 1);
  now = 2000;
  broker.applyConfig();
  const next = await waiting;
  assert.equal(next.key, 'socks:cool');
  first.release();
  next.release();
});

test('a single cooldown-expiry timer grants without polling or another report', async (t) => {
  const { broker } = setup(t);
  const hold = setTimeout(() => {}, 1000);
  t.after(() => clearTimeout(hold));
  broker.update('w1', [node('socks:a', { cooldownUntil: Date.now() + 25 })]);
  const waiting = acquire(broker, 'w1', 1, ['socks:a'], { allowCooling: false });
  assert.equal(broker.snapshot().pending, 1);
  const lease = await waiting;
  assert.equal(lease.key, 'socks:a');
  lease.release();
});

test('worker death reclaims active, pending and topology before granting survivors', async (t) => {
  const { broker } = setup(t);
  broker.update('w2', [node('socks:a')]);
  broker.update('w1', [node('socks:a'), node('socks:private', { alive: false })]);
  const lostGrant = await acquire(broker, 'w1', 1, ['socks:a']);
  const abandoned = acquire(broker, 'w1', 2, ['socks:a']);
  const rejected = assert.rejects(abandoned, { code: 'ABORT_ERR' });
  const waiting = acquire(broker, 'w2', 1, ['socks:a']);
  assert.equal(broker.dropOwner('w1'), true);
  await rejected;
  const survivor = await waiting;
  assert.equal(broker.snapshot().active, 1);
  assert.equal(broker.snapshot().pending, 0);
  assert.deepEqual(broker.snapshot().resources.map((resource) => resource.key), ['socks:a']);
  assert.equal(lostGrant.release(), false);
  assert.equal(broker.dropOwner('w1'), false);
  survivor.release();
});

test('latest reports win, updateOne preserves topology, owner removal restores reports', (t) => {
  const { broker } = setup(t);
  broker.update('w1', [node('socks:a'), node('socks:b')]);
  broker.update('w2', [node('socks:a', { alive: false })]);
  assert.equal(broker.snapshot().aliveSocks, 1);
  broker.updateOne('w2', { key: 'socks:a', cooldownUntil: 2000 });
  assert.equal(broker.snapshot().aliveSocks, 1, 'partial reports retain the owner\'s liveness');
  broker.dropOwner('w2');
  assert.equal(broker.snapshot().aliveSocks, 2);
  broker.updateOne('w1', { key: 'socks:a', alive: false });
  assert.equal(broker.snapshot().aliveSocks, 1);
  assert.equal(broker.snapshot().resources.length, 2);
  broker.update('w1', [node('socks:a')]);
  assert.equal(broker.snapshot().resources.length, 1, 'full reports replace, not merge, topology');
});

test('release/cancel are idempotent, including a lost grant and reused request ID', async (t) => {
  const { broker } = setup(t);
  broker.update('w1', [node('socks:a')]);
  const promise = acquire(broker, 'w1', 'same', ['socks:a']);
  assert.equal(acquire(broker, 'w1', 'same', ['socks:a']), promise);
  const first = await promise;
  assert.equal(broker.cancel('w1', 'same'), true, 'a cancelled grant reply must reclaim capacity');
  assert.equal(broker.cancel('w1', 'same'), false);
  assert.equal(broker.release('w1', 'same'), false);
  const replacement = await acquire(broker, 'w1', 'same', ['socks:a']);
  assert.equal(first.release(), false, 'an old handle must not release a reused ID');
  assert.equal(broker.snapshot().active, 1);
  assert.equal(replacement.release(), true);
  assert.equal(replacement.release(), false);
  assert.equal(broker.snapshot().active, 0);
});

test('cancel and AbortSignal remove pending requests without leaking leases', async (t) => {
  const { broker } = setup(t);
  broker.update('w1', [node('socks:a')]);
  const first = await acquire(broker, 'w1', 1, ['socks:a']);
  const cancelled = acquire(broker, 'w2', 1, ['socks:a']);
  const cancelCheck = assert.rejects(cancelled, { code: 'ABORT_ERR', name: 'AbortError' });
  assert.equal(broker.cancel('w2', 1), true);
  await cancelCheck;
  const controller = new AbortController();
  const aborted = acquire(broker, 'w2', 2, ['socks:a'], { signal: controller.signal });
  const abortCheck = assert.rejects(aborted, { code: 'ABORT_ERR' });
  controller.abort();
  await abortCheck;
  await assert.rejects(acquire(broker, 'w2', 3, ['socks:a'], { signal: controller.signal }), { code: 'ABORT_ERR' });
  assert.equal(broker.snapshot().pending, 0);
  assert.equal(broker.snapshot().active, 1);
  first.release();
});

test('heartbeats reclaim only acknowledged omitted grants, not pending or new replies', async (t) => {
  const { broker } = setup(t, { 'proxy.maxInFlight': 3 });
  broker.update('w1', [node('socks:a')]);
  const first = await acquire(broker, 'w1', 1, ['socks:a']);
  const held = await acquire(broker, 'w1', 2, ['socks:a']);
  const inTransit = await acquire(broker, 'w1', 3, ['socks:a']);
  const waiting = acquire(broker, 'w1', 4, ['socks:a']);
  assert.equal(broker.ack('w1', 1), true);
  assert.equal(broker.ack('w1', 2), true);
  assert.equal(broker.ack('w1', 4), false, 'a pending request is not an active lease');
  assert.equal(broker.reconcile('w1', [2]), 1);
  const next = await waiting;
  assert.equal(broker.snapshot().active, 3);
  assert.equal(broker.snapshot().pending, 0);
  assert.equal(first.release(), false);
  assert.equal(broker.reconcile('w1', [2]), 0, 'unacknowledged replies remain protected');
  assert.equal(broker.ack('w1', 3), true);
  assert.equal(broker.reconcile('w1', new Set([2])), 1);
  assert.equal(inTransit.release(), false);
  assert.equal(broker.reconcile('unknown', []), 0);
  held.release();
  next.release();
});

test('lowering SOCKS limits retains existing leases and forbids over-cap grants', async (t) => {
  const { broker, values } = setup(t, { 'proxy.maxInFlight': 2 });
  broker.update('w1', [node('socks:a')]);
  const first = await acquire(broker, 'w1', 1, ['socks:a']);
  const second = await acquire(broker, 'w2', 1, ['socks:a']);
  values['proxy.maxInFlight'] = 1;
  broker.applyConfig();
  assert.equal(broker.snapshot().active, 2);
  assert.equal(broker.snapshot().totalCapacity, 1);
  assert.equal(broker.snapshot().resources[0].max, 1);
  const waiting = acquire(broker, 'w2', 2, ['socks:a']);
  first.release();
  assert.equal(broker.snapshot().active, 1);
  assert.equal(broker.snapshot().pending, 1, 'at the new cap is still full');
  second.release();
  const third = await waiting;
  assert.equal(broker.snapshot().active, 1);
  third.release();
});

test('lowering pool.size retains active fallback leases without admitting more', async (t) => {
  const { broker, values } = setup(t, { 'pool.size': 2 });
  broker.update('w1', [node('__fallback__')]);
  const first = await acquire(broker, 'w1', 1, ['__fallback__']);
  const second = await acquire(broker, 'w2', 1, ['__fallback__']);
  values['pool.size'] = 1;
  broker.applyConfig();
  const waiting = acquire(broker, 'w1', 2, ['__fallback__']);
  first.release();
  assert.equal(broker.snapshot().active, 1);
  assert.equal(broker.snapshot().pending, 1);
  second.release();
  const third = await waiting;
  assert.equal(inFlight(broker, '__fallback__'), 1);
  third.release();
});

test('raising limits and reporting recovery pump eligible pending work immediately', async (t) => {
  const { broker, values } = setup(t);
  broker.update('w1', [node('socks:a')]);
  const first = await acquire(broker, 'w1', 1, ['socks:a']);
  const waiting = acquire(broker, 'w2', 1, ['socks:a']);
  values['proxy.maxInFlight'] = 2;
  broker.applyConfig();
  assert.equal(broker.snapshot().pending, 0);
  const second = await waiting;
  broker.updateOne('w1', { key: 'socks:a', alive: false });
  first.release();
  second.release();
  const recovery = acquire(broker, 'w2', 2, ['socks:a']);
  assert.equal(broker.snapshot().pending, 1);
  broker.updateOne('w1', { key: 'socks:a', alive: true });
  assert.equal(broker.snapshot().pending, 0);
  const third = await recovery;
  third.release();
});

test('canonical snapshot caching avoids repeated reads but accepts a new snapshot', async (t) => {
  let values = { proxy: { maxInFlight: 1, strategy: 'weighted' }, pool: { size: 4 } };
  let reads = 0;
  const config = {
    SETTINGS: [],
    get: () => values,
    value(key) {
      reads += 1;
      return key.split('.').reduce((value, part) => value?.[part], values);
    },
  };
  const broker = new ResourceBroker({ config });
  t.after(() => broker.close());
  broker.update('w1', [node('socks:a')]);
  const first = await acquire(broker, 'w1', 1, ['socks:a']);
  const beforeRelease = reads;
  first.release();
  broker.updateOne('w1', { key: 'socks:a', priority: 90 });
  assert.equal(reads, beforeRelease, 'unchanged canonical snapshots should not reread settings per pump');
  values = { ...values, proxy: { ...values.proxy, maxInFlight: 2 } };
  broker.applyConfig();
  assert.ok(reads > beforeRelease);
  assert.equal(broker.snapshot().totalCapacity, 2);
});

test('topology removal retains active leases and their charge against the total', async (t) => {
  const { broker } = setup(t, { 'pool.size': 1 });
  broker.update('w1', [node('socks:a')]);
  broker.update('w2', [node('__fallback__')]);
  const first = await acquire(broker, 'w1', 1, ['socks:a']);
  broker.update('w1', []);
  assert.equal(broker.snapshot().active, 1);
  assert.equal(broker.snapshot().aliveSocks, 0);
  const waiting = acquire(broker, 'w2', 1, ['__fallback__']);
  assert.equal(broker.snapshot().pending, 1);
  first.release();
  const fallback = await waiting;
  assert.deepEqual(broker.snapshot().resources.map((resource) => resource.key), ['__fallback__']);
  fallback.release();
});

test('the global selector honors weighted, leastconn and auto latency metadata', async (t) => {
  const { broker, values } = setup(t, { 'proxy.maxInFlight': 2 });
  broker.update('w1', [node('socks:a', { weight: 3 }), node('socks:b')]);
  const counts = { 'socks:a': 0, 'socks:b': 0 };
  for (let index = 0; index < 40; index += 1) {
    const lease = await acquire(broker, index % 2 ? 'w1' : 'w2', index, ['socks:a', 'socks:b']);
    counts[lease.key] += 1;
    lease.release();
  }
  assert.deepEqual(counts, { 'socks:a': 30, 'socks:b': 10 });
  values['proxy.strategy'] = 'leastconn';
  broker.applyConfig();
  const first = await acquire(broker, 'w1', 100, ['socks:a']);
  const second = await acquire(broker, 'w2', 100, ['socks:a', 'socks:b']);
  assert.equal(second.key, 'socks:b');
  first.release();
  second.release();
  values['proxy.strategy'] = 'auto';
  broker.updateOne('w1', node('socks:a', { health: { latency_ms: 100 } }));
  broker.updateOne('w1', node('socks:b', { health: { latency_ms: 5 } }));
  const fast = await acquire(broker, 'w2', 101, ['socks:a', 'socks:b']);
  assert.equal(fast.key, 'socks:b', 'snake_case report latency must reach the selector');
  fast.release();
});

test('unblocked resources progress past a waiter with different candidates', async (t) => {
  const { broker } = setup(t);
  broker.update('w1', [node('socks:a'), node('socks:b')]);
  const first = await acquire(broker, 'w1', 1, ['socks:a']);
  const waiting = acquire(broker, 'w1', 2, ['socks:a']);
  const independent = await acquire(broker, 'w2', 1, ['socks:b']);
  assert.equal(broker.snapshot().pending, 1);
  independent.release();
  first.release();
  const next = await waiting;
  next.release();
});

test('timeouts are 429 ERR_POOL_BUSY with Retry-After and immediate attempts do not wait', async (t) => {
  const { broker } = setup(t);
  const hold = setTimeout(() => {}, 1000);
  t.after(() => clearTimeout(hold));
  broker.update('w1', [node('socks:a')]);
  const first = await acquire(broker, 'w1', 1, ['socks:a'], { timeoutMs: 0 });
  await assert.rejects(acquire(broker, 'w2', 1, ['socks:a'], { timeoutMs: 0 }), { code: 'ERR_POOL_BUSY', status: 429 });
  await assert.rejects(acquire(broker, 'w2', 2, ['socks:a'], { timeoutMs: 20 }), (error) => {
    assert.equal(error.code, 'ERR_POOL_BUSY');
    assert.equal(error.status, 429);
    assert.ok(error.retryAfter >= 1);
    return true;
  });
  assert.equal(broker.snapshot().pending, 0);
  first.release();
});

test('close rejects pending work, refuses new leases, and retains active work', async (t) => {
  const { broker } = setup(t);
  broker.update('w1', [node('socks:a')]);
  const first = await acquire(broker, 'w1', 1, ['socks:a']);
  const waiting = acquire(broker, 'w2', 1, ['socks:a']);
  const rejected = assert.rejects(waiting, { code: 'ERR_SHUTTING_DOWN', status: 503 });
  broker.close();
  await rejected;
  assert.equal(broker.snapshot().active, 1);
  assert.equal(broker.snapshot().pending, 0);
  assert.equal(broker.snapshot().closed, true);
  assert.equal(broker.snapshot().scope, 'global');
  await assert.rejects(acquire(broker, 'w2', 2, ['socks:a']), { code: 'ERR_SHUTTING_DOWN' });
  first.release();
  assert.equal(broker.snapshot().active, 0);
});
