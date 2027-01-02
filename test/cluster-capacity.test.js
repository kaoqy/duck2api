'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { Scheduler, QueueRejectedError } = require('../duck-main/src/queue/scheduler');
const { requestContext } = require('../duck-main/src/queue/context');
const { resolveWorkers } = require('../duck-main/src/config');
const {
  createConfig, createHarness, flushIpc, quiet, within,
} = require('./fixtures/cluster-capacity-worker');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const outcome = (promise) => promise.then(
  (value) => ({ ok: true, value }),
  (error) => ({ ok: false, error }),
);

function rejection(result, code) {
  assert.equal(result.ok, false, 'request should be rejected');
  if (code) assert.equal(result.error.code, code);
  assert.equal(result.error.status, 429);
  assert.ok(result.error.retryAfter >= 1, '429 exposes a positive Retry-After');
  return result.error;
}

function reportProxy(harness) {
  const entries = [{ key: 'socks:1', alive: true, weight: 1, priority: 10 }];
  for (const client of harness.clients) client.resources(entries);
}

test('cluster capacity: shared admission, leases, IPC recovery, and settings', { timeout: 8000 }, async (t) => {
  await t.test('two workers share lane, cross-lane per-key, and total pending limits', async (t) => {
    const h = await createHarness(t, { 'queue.maxGlobal': 4, 'queue.maxPerKey': 2 });
    const chat = h.task(0, 'chat-active', { lane: 'chat' });
    const image = h.task(1, 'image-active', { lane: 'image' });
    await within(Promise.all([chat.started, image.started]), 'independent chat/image admission');
    assert.equal(h.coordinator.scheduler.lanes.chat.active, 1);
    assert.equal(h.coordinator.scheduler.lanes.image.active, 1);
    assert.equal(h.coordinator.scheduler.activeTotal(), 2, 'lane capacity is shared, not multiplied by worker count');

    h.task(0, 'shared-chat', { keyId: 'shared', lane: 'chat' });
    h.task(1, 'shared-image', { keyId: 'shared', lane: 'image' });
    await flushIpc();
    assert.equal(h.coordinator.scheduler.perKeyPending('shared'), 2);
    const perKey = h.task(1, 'shared-overflow', { keyId: 'shared', lane: 'chat' });
    rejection(await within(perKey.outcome, 'shared key rejection'), 'ERR_RATE_LIMITED');

    h.task(1, 'other-chat', { lane: 'chat' });
    h.task(0, 'other-image', { lane: 'image' });
    await flushIpc();
    assert.equal(h.coordinator.scheduler.pendingTotal(), 4);
    const overflow = h.task(1, 'global-overflow', { lane: 'image' });
    const error = rejection(await within(overflow.outcome, 'global queue rejection'), 'ERR_QUEUE_FULL');
    assert.equal(error.queueDepth, 4);
    h.coordinator._publish();
    await flushIpc();
    for (const scheduler of h.schedulers) {
      const snapshot = scheduler.snapshot();
      assert.equal(snapshot.scope, 'global');
      assert.equal(snapshot.global.active, 2);
      assert.equal(snapshot.global.pending, 4);
      assert.equal(snapshot.coordination.connected, true);
    }
  });

  await t.test('round-robin is per key across workers and FIFO inside each key', async (t) => {
    const h = await createHarness(t, { 'queue.maxGlobal': 10 });
    const blocker = h.task(0, 'blocker');
    await within(blocker.started, 'fairness blocker');
    const a1 = h.task(0, 'a1', { keyId: 'A' });
    const a2 = h.task(1, 'a2', { keyId: 'A' });
    const a3 = h.task(0, 'a3', { keyId: 'A' });
    const b1 = h.task(1, 'b1', { keyId: 'B' });
    const b2 = h.task(0, 'b2', { keyId: 'B' });
    await flushIpc();
    assert.equal(h.coordinator.scheduler.pendingTotal(), 5);
    blocker.release();
    for (const [label, job] of [['a1', a1], ['b1', b1], ['a2', a2], ['b2', b2], ['a3', a3]]) {
      await within(job.started, `fair admission ${label}`);
      assert.equal(h.coordinator.scheduler.activeTotal(), 1);
      job.release();
      assert.equal((await within(job.outcome, 'fair job completion')).ok, true);
    }
    await flushIpc();
    assert.deepEqual(h.events, ['blocker', 'a1', 'b1', 'a2', 'b2', 'a3']);
    assert.equal(h.coordinator.scheduler.pendingTotal(), 0);
    assert.equal(h.coordinator.scheduler.activeTotal(), 0);
  });

  await t.test('queue and inbound-transit timeouts are 429 with Retry-After and no leaked tickets', async (t) => {
    const h = await createHarness(t, { 'queue.timeoutMs': 30 });
    const blocker = h.task(0, 'timeout-blocker');
    await within(blocker.started, 'timeout blocker');
    const queued = h.task(1, 'timeout-queued');
    rejection(await within(queued.outcome, 'bounded queue timeout'), 'ERR_QUEUE_TIMEOUT');
    await flushIpc();
    assert.equal(h.coordinator.scheduler.pendingTotal(), 0);
    assert.equal(h.coordinator.scheduler.activeTotal(), 1);
    blocker.release();
    await within(blocker.outcome, 'timeout blocker completion');
    await flushIpc();
    const expired = h.clients[1].request('enqueue', {
      lane: 'chat', keyId: 'expired-in-transit', enqueuedAt: Date.now() - 1000,
    }, { timeoutMs: 200 });
    rejection(await within(outcome(expired.promise), 'transit budget rejection'), 'ERR_QUEUE_TIMEOUT');
    await flushIpc();
    assert.equal(h.coordinator.scheduler.activeTotal(), 0);
    assert.equal(h.coordinator.jobs.size, 0);
  });

  await t.test('confirmed worker exit releases both admission and shared proxy leases', async (t) => {
    const h = await createHarness(t);
    reportProxy(h);
    await flushIpc();
    const first = h.task(0, 'exit-owner');
    await within(first.started, 'first owner admission');
    const lease = await within(h.clients[0].acquire({ candidates: ['socks:1'], timeoutMs: 300 }), 'first owner lease');
    const survivor = h.task(1, 'exit-survivor');
    const waitingLease = h.clients[1].acquire({ candidates: ['socks:1'], timeoutMs: 300 });
    const waitingLeaseResult = outcome(waitingLease);
    await flushIpc();
    assert.equal(h.coordinator.scheduler.pendingTotal(), 1);
    assert.equal(h.coordinator.resources.snapshot().active, 1);
    assert.equal(h.coordinator.resources.snapshot().pending, 1);
    h.pairs[0].exit(1, 'SIGKILL');
    await within(survivor.started, 'survivor admission after exit');
    const acquired = await within(waitingLeaseResult, 'survivor lease after exit');
    assert.equal(acquired.ok, true);
    assert.equal(acquired.value.key, 'socks:1');
    assert.equal(h.coordinator.owners.has('1'), false);
    assert.equal(h.coordinator.scheduler.activeTotal(), 1);
    assert.equal(h.coordinator.resources.snapshot().active, 1);
    assert.equal(h.coordinator.resources.snapshot().pending, 0);
    lease.release(); // A late release from the old owner cannot release the survivor's lease.
    await flushIpc();
    assert.equal(h.coordinator.resources.snapshot().active, 1);
    acquired.value.release();
    survivor.release();
    await flushIpc();
    assert.equal(h.coordinator.resources.snapshot().active, 0);
    assert.equal(h.coordinator.scheduler.activeTotal(), 0);
  });

  await t.test('unacknowledged grants survive heartbeat reconciliation; late aborted grants are returned', async (t) => {
    const h = await createHarness(t);
    h.pairs[0].holdDown = (message) => message.type === 'grant';
    const abort = new AbortController();
    const request = h.clients[0].request('enqueue', {
      lane: 'chat', keyId: 'late-grant', enqueuedAt: Date.now(),
    }, { signal: abort.signal, timeoutMs: 300 });
    const result = outcome(request.promise);
    await flushIpc();
    assert.equal(h.pairs[0].heldDown.length, 1);
    assert.equal(h.coordinator.scheduler.activeTotal(), 1);
    h.clients[0].send({ type: 'heartbeat', jobs: [], leases: [] });
    await flushIpc();
    assert.equal(h.coordinator.scheduler.activeTotal(), 1, 'heartbeat must not reclaim a grant still in transit');
    abort.abort();
    const rejected = await within(result, 'aborted grant');
    assert.equal(rejected.error.status, 499);
    await flushIpc();
    assert.equal(h.coordinator.scheduler.activeTotal(), 0);
    h.pairs[0].deliverHeldDown();
    await flushIpc();
    assert.ok(h.pairs[0].up.filter((message) => message.type === 'cancel' && message.id === request.id).length >= 2);
    assert.equal(h.clients[0].jobs.size, 0);
    assert.equal(h.coordinator.jobs.size, 0);
    const next = h.task(1, 'after-late-grant');
    await within(next.started, 'admission after late grant');
  });

  await t.test('failed grant delivery terminates its owner and reclaims only on exit', async (t) => {
    const h = await createHarness(t);
    h.pairs[0].failDown = (message) => message.type === 'grant';
    const failed = h.task(0, 'send-failure');
    const result = await within(failed.outcome, 'failed delivery rejection');
    assert.equal(result.ok, false);
    assert.equal(result.error.status, 503);
    await flushIpc();
    assert.deepEqual(h.pairs[0].kills, ['SIGTERM']);
    assert.equal(h.pairs[0].exited, true);
    assert.equal(h.coordinator.scheduler.activeTotal(), 0);
    assert.equal(h.coordinator.jobs.size, 0);
    const next = h.task(1, 'after-send-failure');
    await within(next.started, 'admission after send failure');
  });

  await t.test('expired unacknowledged grants trigger worker termination before capacity is reclaimed', async (t) => {
    const h = await createHarness(t);
    h.pairs[0].dropDown = (message) => message.type === 'grant';
    const lost = h.task(0, 'unacknowledged');
    await flushIpc();
    const job = [...h.coordinator.jobs.values()][0];
    assert.equal(job.acknowledged, false);
    assert.equal(h.coordinator.scheduler.activeTotal(), 1);
    // Advance only this grant's age instead of sleeping through the 10s guard.
    job.grantedAt = Date.now() - 10001;
    h.coordinator._tick();
    assert.deepEqual(h.pairs[0].kills, ['SIGKILL']);
    assert.equal(h.coordinator.scheduler.activeTotal(), 1, 'a kill request is not a confirmed worker exit');
    const rejected = await within(lost.outcome, 'owner exit after expired grant');
    assert.equal(rejected.error.status, 503);
    await flushIpc();
    assert.equal(h.coordinator.scheduler.activeTotal(), 0);
    assert.equal(h.coordinator.jobs.size, 0);
  });

  await t.test('heartbeat reconciliation recovers lost admission and proxy-release messages', async (t) => {
    const h = await createHarness(t);
    reportProxy(h);
    await flushIpc();
    const task = h.task(0, 'lost-release');
    await within(task.started, 'lost-release task');
    const lease = await within(h.clients[0].acquire({ candidates: ['socks:1'], timeoutMs: 300 }), 'lost-release lease');
    await flushIpc();
    h.pairs[0].dropUp = (message) => message.type === 'release' || message.type === 'lease-release';
    task.release();
    await within(task.outcome, 'local task completion');
    lease.release();
    await flushIpc();
    assert.equal(h.clients[0].jobs.size, 0);
    assert.equal(h.clients[0].leases.size, 0);
    assert.equal(h.coordinator.scheduler.activeTotal(), 1, 'lost release remains held until reconciled');
    assert.equal(h.coordinator.resources.snapshot().active, 1);
    h.clients[0].send({ type: 'heartbeat', jobs: [], leases: [] });
    await flushIpc();
    assert.equal(h.coordinator.scheduler.activeTotal(), 0);
    assert.equal(h.coordinator.resources.snapshot().active, 0);
    assert.equal(h.coordinator.jobs.size, 0);
  });

  await t.test('a permanently lost unacknowledged proxy reply terminates the owner before reclaiming', async (t) => {
    const h = await createHarness(t);
    reportProxy(h);
    await flushIpc();
    h.pairs[0].dropDown = (message) => message.type === 'reply' && !!message.value?.key;
    const result = outcome(h.clients[0].acquire({ candidates: ['socks:1'], timeoutMs: 300 }));
    await flushIpc();
    const grant = [...h.coordinator.leaseGrants.values()][0];
    assert.equal(h.coordinator.resources.snapshot().active, 1);
    grant.grantedAt = Date.now() - 10001;
    h.coordinator._tick();
    assert.deepEqual(h.pairs[0].kills, ['SIGKILL']);
    assert.equal(h.coordinator.resources.snapshot().active, 1, 'cannot free a possibly live socket before confirmed exit');
    const rejected = await within(result, 'owner termination after lost proxy reply');
    assert.equal(rejected.error.status, 503);
    await flushIpc();
    assert.equal(h.coordinator.resources.snapshot().active, 0);
    assert.equal(h.coordinator.leaseGrants.size, 0);
  });

  await t.test('unacknowledged proxy grants survive reconciliation; late replies are cancelled', async (t) => {
    const h = await createHarness(t);
    reportProxy(h);
    await flushIpc();
    h.pairs[0].holdDown = (message) => message.type === 'reply' && !!message.value?.key;
    const abort = new AbortController();
    const request = h.clients[0].request('lease', { candidates: ['socks:1'], timeoutMs: 300 }, {
      signal: abort.signal, timeoutMs: 300,
    });
    const result = outcome(request.promise);
    await flushIpc();
    assert.equal(h.pairs[0].heldDown.length, 1);
    assert.equal(h.coordinator.resources.snapshot().active, 1);
    h.clients[0].send({ type: 'heartbeat', jobs: [], leases: [] });
    await flushIpc();
    assert.equal(h.coordinator.resources.snapshot().active, 1, 'unacknowledged lease is still in transit');
    abort.abort();
    assert.equal((await within(result, 'aborted proxy reply')).ok, false);
    await flushIpc();
    assert.equal(h.coordinator.resources.snapshot().active, 0);
    h.pairs[0].deliverHeldDown();
    await flushIpc();
    assert.ok(h.pairs[0].up.filter((message) => message.type === 'lease-cancel' && message.id === request.id).length >= 2);
    assert.equal(h.clients[0].leases.size, 0);
    const next = await within(h.clients[1].acquire({ candidates: ['socks:1'], timeoutMs: 100 }), 'lease after late reply');
    next.release();
  });

  await t.test('concurrent worker patches merge, broadcast without echo, and enlarge admission immediately', async (t) => {
    const h = await createHarness(t);
    const first = h.task(0, 'settings-first');
    await within(first.started, 'settings first task');
    const second = h.task(1, 'settings-second');
    await flushIpc();
    assert.equal(h.coordinator.scheduler.pendingTotal(), 1);
    h.configs[0].set('chat.maxConcurrency', 2);
    h.configs[1].set('image.maxConcurrency', 3);
    await within(second.started, 'live enlarged concurrency');
    await flushIpc();
    const expected = { 'chat.maxConcurrency': 2, 'image.maxConcurrency': 3 };
    assert.deepEqual(h.config.exportOverrides(), expected);
    for (let index = 0; index < 2; index += 1) {
      assert.deepEqual(h.configs[index].exportOverrides(), expected);
      assert.equal(h.pairs[index].up.filter((message) => message.type === 'settings').length, 1, 'remote settings must not echo');
    }
    assert.equal(h.coordinator.scheduler.activeTotal(), 2);
    h.configs[0].reset('chat.maxConcurrency');
    await flushIpc();
    assert.deepEqual(h.config.exportOverrides(), { 'image.maxConcurrency': 3 });
    for (const config of h.configs) {
      assert.equal(config.value('chat.maxConcurrency'), 1);
      assert.equal(config.value('image.maxConcurrency'), 3);
    }
    assert.equal(h.coordinator.scheduler.activeTotal(), 2, 'shrinking capacity does not kill already running work');
  });

  await t.test('first lease waits stay in request context and fail before task execution with 429', async (t) => {
    const h = await createHarness(t);
    reportProxy(h);
    await flushIpc();
    h.schedulers[0].beforeTask = async (ctx) => {
      assert.equal(requestContext(), ctx);
      await wait(20);
      ctx.firstLease = await h.clients[0].acquire({ candidates: ['socks:1'], timeoutMs: ctx.remainingMs() });
    };
    let captured;
    const successful = await within(h.schedulers[0].run({ lane: 'chat', keyId: 'first-slot' }, (ctx) => {
      captured = ctx;
      assert.equal(requestContext(), ctx);
      assert.ok(ctx.waited >= 15, 'queue wait includes first-proxy wait');
      assert.equal(ctx.firstLease.key, 'socks:1');
      return 'ready';
    }), 'first-slot completion');
    assert.equal(successful, 'ready');
    await flushIpc();
    assert.equal(captured.firstLease, null);
    assert.equal(h.coordinator.scheduler.activeTotal(), 0);
    assert.equal(h.coordinator.resources.snapshot().active, 0, 'unconsumed first lease is released in finally');

    const held = await within(h.clients[0].acquire({ candidates: ['socks:1'], timeoutMs: 100 }), 'occupied first slot');
    h.schedulers[1].beforeTask = async (ctx) => {
      assert.equal(requestContext(), ctx);
      ctx.firstLease = await h.clients[1].acquire({ candidates: ['socks:1'], timeoutMs: 30 });
    };
    let called = false;
    const rejected = await within(outcome(h.schedulers[1].run({ lane: 'chat', keyId: 'pre-task-timeout' }, () => {
      called = true;
    })), 'first-slot 429');
    rejection(rejected);
    assert.equal(called, false, 'no task/SSE work starts before first admission lease');
    await flushIpc();
    assert.equal(h.coordinator.scheduler.activeTotal(), 0);
    assert.equal(h.coordinator.resources.snapshot().active, 1, 'other request lease is not reclaimed');
    held.release();
  });

  await t.test('streaming HTTP route returns first-lease timeout as JSON 429 without committing SSE', async (t) => {
    const { createV1Router } = require('../duck-main/src/routes/v1');
    const h = await createHarness(t);
    const local = new Scheduler({ config: createConfig(), logger: quiet });
    t.after(() => local.close());
    for (const scheduler of [local, h.schedulers[0]]) {
      let upstreamCalls = 0;
      const logged = [];
      scheduler.beforeTask = async (ctx) => {
        assert.equal(requestContext(), ctx);
        throw new QueueRejectedError('first proxy wait timed out', {
          code: 'ERR_POOL_BUSY', status: 429, retryAfter: 1,
        });
      };
      const router = createV1Router({
        scheduler,
        breaker: { allow() {} },
        runner: { async chat() { upstreamCalls += 1; return { text: 'must not run' }; } },
        repo: { requestLog: { insert(row) { logged.push(row); } } },
      });
      const layer = router.stack.find((entry) => entry.route?.path === '/v1/chat/completions');
      assert.ok(layer);
      const req = {
        id: 'first-lease-http', apiKeyId: 'test-key',
        body: { model: 'gpt-6-luna', stream: true, messages: [{ role: 'user', content: 'test' }] },
      };
      const res = new EventEmitter();
      const headers = new Map();
      let committed = false;
      let writes = 0;
      res.headersSent = false;
      res.writableEnded = false;
      res.status = (status) => { res.statusCode = status; return res; };
      res.set = (name, value) => {
        for (const [key, entry] of typeof name === 'object' ? Object.entries(name) : [[name, value]]) {
          headers.set(key.toLowerCase(), String(entry));
        }
        return res;
      };
      res.flushHeaders = () => { committed = true; res.headersSent = true; };
      res.write = () => { writes += 1; res.headersSent = true; return true; };
      const response = new Promise((resolve, reject) => {
        res.json = (body) => {
          assert.equal(res.headersSent, false, '429 must be emitted before any SSE header/body');
          res.set('content-type', 'application/json');
          res.headersSent = true;
          res.writableEnded = true;
          resolve(body);
          return res;
        };
        layer.route.stack[0].handle(req, res, reject);
      });
      const body = await within(response, 'pre-SSE JSON response');
      assert.equal(res.statusCode, 429);
      assert.equal(headers.get('retry-after'), '1');
      assert.equal(headers.get('content-type'), 'application/json');
      assert.equal(headers.has('x-accel-buffering'), false);
      assert.equal(body.error.code, 'ERR_POOL_BUSY');
      assert.equal(body.error.type, 'rate_limit_error');
      assert.equal(committed, false);
      assert.equal(writes, 0);
      assert.equal(upstreamCalls, 0);
      assert.equal(logged.length, 1);
      assert.equal(logged[0].status, 429);
      await flushIpc();
      assert.equal(scheduler.activeTotal(), 0);
      assert.equal(scheduler.pendingTotal(), 0);
    }
  });
});

test('cluster capacity: explicit auto/0/1 worker resolution preserves the local scheduler fast path', { timeout: 1000 }, async (t) => {
  t.mock.method(os, 'availableParallelism', () => 6);
  assert.equal(resolveWorkers('auto'), 6);
  assert.equal(resolveWorkers('AUTO'), 6);
  for (const raw of [undefined, '', 0, '0', 1, '1', -1, 'invalid']) assert.equal(resolveWorkers(raw), 1);
  assert.equal(resolveWorkers(2), 2);
  assert.equal(resolveWorkers(2.9), 2);
  assert.equal(resolveWorkers(1000), 256);

  const scheduler = new Scheduler({ config: createConfig(), logger: quiet });
  t.after(() => scheduler.close());
  let invoked = false;
  scheduler.beforeTask = async (ctx) => {
    assert.equal(requestContext(), ctx);
    throw new QueueRejectedError('first lease unavailable', { code: 'ERR_POOL_BUSY', status: 429, retryAfter: 1 });
  };
  rejection(await outcome(scheduler.run({ lane: 'chat', keyId: 'local' }, () => { invoked = true; })), 'ERR_POOL_BUSY');
  assert.equal(invoked, false);
  assert.equal(scheduler.activeTotal(), 0);
  assert.equal(scheduler.pendingTotal(), 0);
  assert.equal(scheduler.client, undefined, 'single-process Scheduler does not allocate an IPC client');
});
