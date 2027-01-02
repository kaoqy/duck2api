'use strict';

/**
 * Asynchronous, structured-cloned cluster IPC fixture. Only admission metadata
 * crosses this link; tests can hold/drop messages without starting HTTP servers,
 * loading credentials, or waiting for real heartbeat deadlines.
 */
const { EventEmitter } = require('node:events');
const {
  ClusterCoordinator, ClusterClient, ClusterScheduler,
} = require('../../duck-main/src/queue/cluster');

const DEFAULTS = {
  'chat.maxConcurrency': 1,
  'image.maxConcurrency': 1,
  'queue.maxGlobal': 8,
  'queue.maxPerKey': 4,
  'queue.timeoutMs': 500,
  'proxy.maxInFlight': 1,
  'proxy.strategy': 'round_robin',
  'pool.size': 2,
};

const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const turn = () => new Promise((resolve) => setImmediate(resolve));

async function flushIpc() {
  // Each turn also drains promise continuations triggered by the previous IPC.
  await turn();
  await turn();
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function within(promise, label, ms = 700) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function createConfig(initial = {}) {
  let overrides = { ...initial };
  const listeners = new Set();
  const notify = () => { for (const listener of listeners) listener(); };
  return {
    value(key) { return Object.hasOwn(overrides, key) ? overrides[key] : DEFAULTS[key]; },
    exportOverrides() { return { ...overrides }; },
    replaceOverrides(values) {
      const next = { ...values };
      const keys = Object.keys(next);
      if (keys.length === Object.keys(overrides).length
          && keys.every((key) => Object.hasOwn(overrides, key) && overrides[key] === next[key])) return;
      overrides = next;
      notify();
    },
    set(key, value) {
      overrides[key] = value;
      notify();
      return { ok: true, value };
    },
    reset(key) { delete overrides[key]; notify(); return { ok: true }; },
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  };
}

function createWorkerPair(id) {
  const worker = new EventEmitter();
  const transport = new EventEmitter();
  const pair = {
    worker,
    transport,
    up: [],
    down: [],
    heldUp: [],
    heldDown: [],
    kills: [],
    dropUp: null,
    dropDown: null,
    holdUp: null,
    holdDown: null,
    failDown: null,
    exited: false,
  };
  worker.id = id;
  transport.connected = true;
  worker.isConnected = () => !pair.exited;
  pair.exit = (code = 0, signal = null) => {
    if (pair.exited) return;
    pair.exited = true;
    transport.connected = false;
    transport.emit('disconnect');
    worker.emit('exit', code, signal);
  };
  worker.process = {
    pid: 100000 + Number(id),
    kill(signal) {
      pair.kills.push(signal);
      // Capacity is reclaimed only on the subsequent confirmed exit event.
      queueMicrotask(() => pair.exit(0, signal));
    },
  };

  function send(direction, message, callback) {
    if (pair.exited) throw new Error('fixture worker disconnected');
    const payload = structuredClone(message);
    const down = direction === 'down';
    const endpoint = down ? transport : worker;
    pair[direction].push(payload);
    queueMicrotask(() => {
      if (down && pair.failDown?.(payload)) {
        callback?.(new Error('simulated IPC send failure'));
        return;
      }
      callback?.(null);
      if (pair.exited || pair[down ? 'dropDown' : 'dropUp']?.(payload)) return;
      if (pair[down ? 'holdDown' : 'holdUp']?.(payload)) {
        pair[down ? 'heldDown' : 'heldUp'].push(payload);
        return;
      }
      endpoint.emit('message', payload);
    });
    return true;
  }

  worker.send = (message, callback) => send('down', message, callback);
  transport.send = (message, callback) => send('up', message, callback);
  pair.deliverHeldDown = () => {
    for (const message of pair.heldDown.splice(0)) {
      queueMicrotask(() => { if (!pair.exited) transport.emit('message', message); });
    }
  };
  pair.deliverHeldUp = () => {
    for (const message of pair.heldUp.splice(0)) {
      queueMicrotask(() => { if (!pair.exited) worker.emit('message', message); });
    }
  };
  return pair;
}

async function createHarness(t, overrides = {}) {
  const config = createConfig(overrides);
  const coordinator = new ClusterCoordinator({ config, logger: quiet, heartbeatMs: 60000 });
  const pairs = [createWorkerPair(1), createWorkerPair(2)];
  const configs = pairs.map(() => createConfig(overrides));
  const clients = pairs.map((pair, index) => {
    coordinator.attach(pair.worker);
    return new ClusterClient({ config: configs[index], transport: pair.transport, heartbeatMs: 60000 });
  });
  const schedulers = clients.map((client, index) => new ClusterScheduler({ config: configs[index], client }));
  const tasks = [];
  const events = [];
  const harness = { config, coordinator, pairs, configs, clients, schedulers, events };

  harness.task = (workerIndex, label, options = {}) => {
    const gate = deferred();
    const started = deferred();
    const record = { gate, started: started.promise, context: null, release: () => gate.resolve(label) };
    record.promise = schedulers[workerIndex].run({ lane: 'chat', keyId: label, ...options }, async (ctx) => {
      events.push(label);
      record.context = ctx;
      started.resolve(ctx);
      return gate.promise;
    });
    // Attach rejection handling immediately, including for intentionally rejected jobs.
    record.outcome = record.promise.then(
      (value) => ({ ok: true, value }),
      (error) => ({ ok: false, error }),
    );
    tasks.push(record);
    return record;
  };

  t.after(async () => {
    for (const task of tasks) task.release();
    for (const client of clients) client.close();
    for (const pair of pairs) pair.exit();
    coordinator.close();
    for (const scheduler of schedulers) scheduler.close();
    await flushIpc();
    await Promise.all(tasks.map((task) => task.outcome));
  });
  await flushIpc();
  return harness;
}

module.exports = { createConfig, createHarness, createWorkerPair, deferred, flushIpc, quiet, within };
