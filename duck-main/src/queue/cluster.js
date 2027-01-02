'use strict';

/** Cluster control plane: request bodies and SSE bytes never cross this channel. */
const { Scheduler, QueueRejectedError } = require('./scheduler');
const { runWithContext, requestContext } = require('./context');
const { metrics } = require('../observability/metrics');

const CHANNEL = 'duck:capacity:v1';
const quiet = { debug() {}, info() {}, warn() {}, error() {} };

function serializeError(error) {
  return {
    message: error.message,
    code: error.code,
    status: error.status,
    retryAfter: error.retryAfter,
    queueDepth: error.queueDepth,
  };
}

function fromError(error) {
  return Object.assign(new Error(error.message || 'cluster coordinator unavailable'), error);
}

function unavailable() {
  return new QueueRejectedError('cluster coordinator unavailable', {
    code: 'ERR_NOT_READY', status: 503, retryAfter: 1,
  });
}

class ClusterCoordinator {
  constructor({ config, logger = quiet, resources, heartbeatMs = 15000 } = {}) {
    this.config = config;
    this.logger = logger;
    this.scheduler = new Scheduler({ config, logger });
    this.resources = resources || new (require('./resource-broker').ResourceBroker)({ config });
    this.owners = new Map();
    this.jobs = new Map();
    this.leaseGrants = new Map();
    this.closed = false;
    this.dirty = true;
    this.heartbeatMs = heartbeatMs;
    this.timer = setInterval(() => this._tick(), 250);
    this.timer.unref?.();
  }

  attach(worker) {
    const owner = String(worker.id);
    const state = { worker, heartbeat: Date.now(), jobs: new Set(), listener: null };
    this.owners.set(owner, state);
    state.listener = (message) => this.handle(owner, message);
    worker.on('message', state.listener);
    // Reclaim only after confirmed exit, never just because a busy worker missed a ping.
    worker.once('exit', () => this.dropOwner(owner));
    worker.once('disconnect', () => {
      try { worker.process.kill('SIGTERM'); } catch (_) { /* already exited */ }
    });
    return owner;
  }

  _send(owner, payload) {
    const state = this.owners.get(String(owner));
    if (!state || state.worker.isConnected?.() === false) return false;
    try {
      state.worker.send({ channel: CHANNEL, ...payload }, (error) => {
        if (!error) return;
        // Do not fall back to independent local counters: stop this owner instead.
        try { state.worker.process.kill('SIGTERM'); } catch (_) { /* already exited */ }
      });
      return true;
    } catch (_) {
      try { state.worker.process.kill('SIGTERM'); } catch (_) { /* already exited */ }
      return false;
    }
  }

  _reply(owner, id, value, error) {
    this._send(owner, { type: 'reply', id, value, error: error && serializeError(error) });
  }

  handle(owner, message) {
    if (!message || message.channel !== CHANNEL) return;
    owner = String(owner);
    const state = this.owners.get(owner);
    if (!state) return;
    const id = String(message.id || '');
    const key = `${owner}:${id}`;
    switch (message.type) {
      case 'hello':
        state.heartbeat = Date.now();
        this._send(owner, { type: 'settings', values: this.config.exportOverrides() });
        this._publish(owner);
        break;
      case 'heartbeat':
        state.heartbeat = Date.now();
        // Reconcile completed leases if a release reply/message was lost.
        if (Array.isArray(message.jobs)) {
          const held = new Set(message.jobs);
          for (const jobKey of state.jobs) {
            const job = this.jobs.get(jobKey);
            if (job?.acknowledged && !held.has(job.id)) this._finishJob(jobKey);
          }
        }
        if (Array.isArray(message.leases) && typeof this.resources.reconcile === 'function') {
          this.resources.reconcile(owner, message.leases);
        }
        this._send(owner, { type: 'heartbeat' });
        break;
      case 'enqueue': {
        if (this.closed) return this._reply(owner, id, null, unavailable());
        if (this.jobs.has(key)) return;
        const controller = new AbortController();
        const job = { owner, id, controller, finish: null, acknowledged: false };
        this.jobs.set(key, job);
        state.jobs.add(key);
        const enqueuedAt = Number(message.enqueuedAt) || Date.now();
        this.scheduler.run({ lane: message.lane, keyId: message.keyId, signal: controller.signal }, (ctx) => {
          // Include inbound IPC transit in the original queue-time budget.
          const timeoutMs = this.scheduler.queueTimeoutMs();
          const deadline = Math.min(ctx.deadline, enqueuedAt + timeoutMs);
          if (Date.now() >= deadline) throw new QueueRejectedError('queue timeout', {
            code: 'ERR_QUEUE_TIMEOUT', status: 429, retryAfter: 1, queueDepth: this.scheduler.pendingTotal(),
          });
          return new Promise((resolve) => {
            job.finish = resolve;
            job.grantedAt = Date.now();
            const value = { queuedAt: enqueuedAt, startedAt: Date.now(), deadline };
            if (!this._send(owner, { type: 'grant', id, value })) resolve();
            this.dirty = true;
          });
        }).catch((error) => this._reply(owner, id, null, error)).finally(() => {
          this.jobs.delete(key);
          state.jobs.delete(key);
          this.dirty = true;
        });
        this.dirty = true;
        break;
      }
      case 'ack': {
        const job = this.jobs.get(key);
        if (job) job.acknowledged = true;
        break;
      }
      case 'cancel':
      case 'release':
        this._finishJob(key);
        break;
      case 'resources':
        this.resources.update(owner, message.entries || []);
        this.dirty = true;
        break;
      case 'resource-update':
        this.resources.updateOne(owner, message.entry);
        this.dirty = true;
        break;
      case 'lease':
        this.resources.acquire({ owner, id, candidates: message.candidates || [], timeoutMs: message.timeoutMs, allowCooling: true })
          .then((handle) => {
            this.leaseGrants.set(key, { owner, id, grantedAt: Date.now() });
            if (!this._send(owner, { type: 'reply', id, value: { key: handle.key } })) handle.release();
          }, (error) => this._reply(owner, id, null, error));
        this.dirty = true;
        break;
      case 'lease-ack':
        this.leaseGrants.delete(key);
        this.resources.ack?.(owner, id);
        break;
      case 'lease-release':
      case 'lease-cancel':
        this.leaseGrants.delete(key);
        this.resources.cancel(owner, id);
        this.dirty = true;
        break;
      case 'settings':
        for (const entry of message.patch || []) {
          if (entry.reset) this.config.reset(entry.key);
          else this.config.set(entry.key, entry.value);
        }
        this.scheduler.applyConfig();
        this.resources.applyConfig();
        for (const other of this.owners.keys()) this._send(other, { type: 'settings', values: this.config.exportOverrides() });
        this.dirty = true;
        break;
      case 'drain':
        for (const jobKey of state.jobs) {
          const job = this.jobs.get(jobKey);
          if (job && !job.finish) job.controller.abort();
        }
        break;
      default:
        break;
    }
  }

  _finishJob(key) {
    const job = this.jobs.get(key);
    if (!job) return;
    if (job.finish) { const finish = job.finish; job.finish = null; finish(); }
    else job.controller.abort();
    this.dirty = true;
  }

  dropOwner(owner) {
    owner = String(owner);
    const state = this.owners.get(owner);
    if (!state) return;
    this.owners.delete(owner);
    state.worker.removeListener?.('message', state.listener);
    for (const key of state.jobs) this._finishJob(key);
    this.resources.dropOwner(owner);
    for (const [key, grant] of this.leaseGrants) if (grant.owner === owner) this.leaseGrants.delete(key);
    this.dirty = true;
  }

  _publish(owner) {
    const payload = { type: 'snapshot', scheduler: { ...this.scheduler.snapshot(), scope: 'global' }, resources: this.resources.snapshot() };
    if (owner) this._send(owner, payload);
    else for (const id of this.owners.keys()) this._send(id, payload);
  }

  _tick() {
    const now = Date.now();
    for (const state of this.owners.values()) {
      if (now - state.heartbeat <= this.heartbeatMs) continue;
      // A stalled owner may still have real sockets open: terminate, then reclaim on exit.
      try { state.worker.process.kill('SIGKILL'); } catch (_) { /* already exited */ }
    }
    for (const [key, job] of this.jobs) {
      if (job.grantedAt && !job.acknowledged && now - job.grantedAt > 10000) {
        const worker = this.owners.get(job.owner)?.worker;
        try { worker?.process.kill('SIGKILL'); } catch (_) { /* reclaim only on exit */ }
      }
    }
    for (const grant of this.leaseGrants.values()) {
      if (now - grant.grantedAt <= 10000) continue;
      try { this.owners.get(grant.owner)?.worker.process.kill('SIGKILL'); } catch (_) { /* reclaim on confirmed exit */ }
    }
    if (!this.dirty) return;
    this.dirty = false;
    this._publish();
  }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    this.scheduler.drain(0).catch(() => {});
    this.resources.close();
  }
}

class ClusterClient {
  constructor({ config, transport = process, heartbeatMs = 5000 } = {}) {
    this.config = config;
    this.transport = transport;
    this.pending = new Map();
    this.jobs = new Map();
    this.leases = new Set();
    this.seq = 0;
    this.connected = true;
    this.lastHeartbeat = Date.now();
    this.schedulerSnapshot = null;
    this.resourceSnapshot = null;
    this.applyingSettings = false;
    this.lastOverrides = config.exportOverrides();
    this.onMessage = (message) => this._message(message);
    this.onDisconnect = () => this._disconnect();
    transport.on('message', this.onMessage);
    transport.on('disconnect', this.onDisconnect);
    this.unsubscribe = config.onChange?.(() => {
      const values = config.exportOverrides();
      if (!this.applyingSettings) {
        const patch = [];
        for (const key of new Set([...Object.keys(values), ...Object.keys(this.lastOverrides)])) {
          if (values[key] === this.lastOverrides[key]) continue;
          patch.push(Object.hasOwn(values, key) ? { key, value: values[key] } : { key, reset: true });
        }
        if (patch.length) this.send({ type: 'settings', patch });
      }
      this.lastOverrides = values;
    });
    this.timer = setInterval(() => {
      if (Date.now() - this.lastHeartbeat > 15000) return this._disconnect();
      this.send({ type: 'heartbeat', jobs: [...this.jobs.keys()], leases: [...this.leases] });
    }, heartbeatMs);
    this.timer.unref?.();
    this.send({ type: 'hello' });
  }

  nextId() { this.seq += 1; return this.seq.toString(36); }

  send(payload) {
    if (!this.connected || this.transport.connected === false) return false;
    try {
      this.transport.send({ channel: CHANNEL, ...payload }, (error) => { if (error) this._disconnect(); });
      return true;
    } catch (_) { this._disconnect(); return false; }
  }

  _message(message) {
    if (!message || message.channel !== CHANNEL) return;
    if (message.type === 'heartbeat') { this.lastHeartbeat = Date.now(); return; }
    if (message.type === 'snapshot') {
      this.schedulerSnapshot = message.scheduler;
      this.resourceSnapshot = message.resources;
      metrics.gauge('inflight', null, message.scheduler.global.active);
      metrics.gauge('queue_depth', null, message.scheduler.queueDepth);
      return;
    }
    if (message.type === 'settings') {
      this.applyingSettings = true;
      try { this.config.replaceOverrides(message.values || {}); } finally { this.applyingSettings = false; }
      return;
    }
    if (message.type !== 'reply' && message.type !== 'grant') return;
    const pending = this.pending.get(message.id);
    if (!pending) {
      // Late grant after timeout/abort: return it instead of leaking capacity.
      if (message.type === 'grant') this.send({ type: 'cancel', id: message.id });
      else if (message.value?.key) this.send({ type: 'lease-cancel', id: message.id });
      return;
    }
    pending.cleanup();
    this.pending.delete(message.id);
    if (message.error) return pending.reject(fromError(message.error));
    if (message.type === 'grant') {
      this.jobs.set(message.id, pending);
      this.send({ type: 'ack', id: message.id });
    } else if (message.value?.key) {
      this.leases.add(message.id);
      this.send({ type: 'lease-ack', id: message.id });
    }
    pending.resolve(message.value);
  }

  request(type, fields, { signal, timeoutMs = 30000 } = {}) {
    const id = this.nextId();
    const promise = new Promise((resolve, reject) => {
      if (!this.connected) return reject(unavailable());
      if (signal?.aborted) return reject(Object.assign(new Error('request aborted'), { code: 'ABORT_ERR', status: 499 }));
      let timer;
      const cancel = (error) => {
        const item = this.pending.get(id);
        if (!item) return;
        this.pending.delete(id);
        item.cleanup();
        this.send({ type: type === 'lease' ? 'lease-cancel' : 'cancel', id });
        reject(error);
      };
      const onAbort = () => cancel(Object.assign(new Error('client closed while queued'), { code: 'ERR_CLIENT_CLOSED', status: 499 }));
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
      this.pending.set(id, { resolve, reject, cleanup, type });
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => cancel(new QueueRejectedError('queue timeout', {
        code: 'ERR_QUEUE_TIMEOUT', status: 429, retryAfter: 1,
      })), Math.max(1, timeoutMs));
      timer.unref?.();
      if (!this.send({ type, id, ...fields })) cancel(unavailable());
    });
    return { id, promise };
  }

  resources(entries) { this.send({ type: 'resources', entries }); }
  updateResource(entry) { this.send({ type: 'resource-update', entry }); }

  async acquire({ candidates, signal, timeoutMs }) {
    const { id, promise } = this.request('lease', { candidates, timeoutMs }, { signal, timeoutMs });
    const value = await promise;
    let released = false;
    return { key: value.key, release: () => {
      if (released) return;
      released = true;
      this.leases.delete(id);
      this.send({ type: 'lease-release', id });
    } };
  }

  releaseJob(id) { this.jobs.delete(id); this.send({ type: 'release', id }); }

  cancelQueued() {
    for (const [id, item] of this.pending) {
      this.pending.delete(id);
      item.cleanup();
      item.reject(new QueueRejectedError('server is shutting down', { code: 'ERR_SHUTTING_DOWN', status: 503, retryAfter: 5 }));
      this.send({ type: item.type === 'lease' ? 'lease-cancel' : 'cancel', id });
    }
  }

  _disconnect() {
    if (!this.connected) return;
    this.connected = false;
    clearInterval(this.timer);
    for (const item of this.pending.values()) { item.cleanup(); item.reject(unavailable()); }
    this.pending.clear();
    this.onUnavailable?.();
  }

  close() {
    clearInterval(this.timer);
    this.unsubscribe?.();
    this.transport.removeListener('message', this.onMessage);
    this.transport.removeListener('disconnect', this.onDisconnect);
    this._disconnect();
  }
}

/** Same public scheduler contract, only the small admission ticket is remote. */
class ClusterScheduler {
  constructor({ config, client }) {
    this.config = config;
    this.client = client;
    this.local = new Scheduler({ config });
    this.local.closed = true; // snapshot/counters only; never dispatch a second queue.
    this.closed = false;
    this.active = new Set();
    this.waiting = 0;
    this.lanes = { chat: { active: 0, pending: 0 }, image: { active: 0, pending: 0 } };
  }

  async run(options = {}, task) {
    if (this.closed) throw new QueueRejectedError('server is shutting down', { code: 'ERR_SHUTTING_DOWN', status: 503, retryAfter: 5 });
    const queuedAt = Date.now();
    const lane = options.lane === 'image' ? 'image' : 'chat';
    const { id, promise } = this.client.request('enqueue', { lane, keyId: options.keyId, enqueuedAt: queuedAt }, {
      signal: options.signal, timeoutMs: this.local.queueTimeoutMs(),
    });
    this.waiting += 1;
    this.lanes[lane].pending += 1;
    let value;
    try { value = await promise; } finally { this.waiting -= 1; this.lanes[lane].pending -= 1; }
    if (this.closed || options.signal?.aborted) {
      this.client.releaseJob(id);
      throw new QueueRejectedError('client closed or worker draining', { code: this.closed ? 'ERR_SHUTTING_DOWN' : 'ERR_CLIENT_CLOSED', status: this.closed ? 503 : 499 });
    }
    const ctx = Object.assign(requestContext() || {}, {
      ...value, lane, keyId: options.keyId, waited: Date.now() - queuedAt, signal: options.signal,
      proxyId: null, upstreamAcquired: false,
      remainingMs() { return Math.max(0, value.deadline - Date.now()); },
    });
    Object.defineProperty(ctx, 'aborted', { configurable: true, get: () => !!options.signal?.aborted });
    const completion = { id };
    this.active.add(completion);
    this.lanes[lane].active += 1;
    try { return await runWithContext(ctx, async () => {
      if (this.beforeTask) await this.beforeTask(ctx);
      ctx.startedAt = Date.now();
      ctx.waited = ctx.startedAt - queuedAt;
      metrics.observe('queue_wait_ms', ctx.waited, { lane });
      return task(ctx);
    }); }
    finally {
      ctx.firstLease?.release();
      ctx.firstLease = null;
      this.active.delete(completion);
      this.lanes[lane].active -= 1;
      completion.resolve?.();
      this.client.releaseJob(id);
    }
  }

  activeTotal() { return this.active.size; }
  pendingTotal() { return this.waiting; }
  snapshot() {
    return { ...(this.client.schedulerSnapshot || this.local.snapshot()), scope: 'global',
      coordination: { connected: this.client.connected, workerActive: this.active.size, workerPending: this.waiting, sampled: true } };
  }
  applyConfig() {}
  async drain(ms = 30000) {
    this.closed = true;
    this.client.cancelQueued();
    this.client.send({ type: 'drain' });
    const started = Date.now();
    const promises = [...this.active].map((item) => new Promise((resolve) => {
      // One drain timer only; job completions do not require polling the control plane.
      item.resolve = resolve;
    }));
    // Task-finally resolves drain observers below via a lightweight completion hook.
    if (promises.length) {
      let timer;
      await Promise.race([Promise.all(promises), new Promise((resolve) => { timer = setTimeout(resolve, ms); timer.unref?.(); })]);
      clearTimeout(timer);
    }
    return { drained: this.active.size === 0, waitedMs: Date.now() - started };
  }
  close() { this.closed = true; }
}

module.exports = { ClusterCoordinator, ClusterClient, ClusterScheduler, CHANNEL, serializeError };
