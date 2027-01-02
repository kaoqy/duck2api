'use strict';

/**
 * Process-wide resource leases. The cluster coordinator owns one broker; workers
 * report only routing metadata and refer to leases by (owner, id).
 *
 * Reports are last-writer-wins across owners. Removing an owner restores the
 * latest surviving report, but never discards another owner's active lease.
 * Pending requests are FIFO where possible and work-conserving across resources.
 * Only state changes, request deadlines, or the next cooldown expiry pump them;
 * releasing one lease does not wake every worker or start a polling loop.
 */
const { Selector } = require('../proxy/selection');

const FALLBACK = '__fallback__';
const MAX_TIMER_MS = 2147483647;

function readConfig(config, key, fallback) {
  if (config && typeof config.value === 'function') {
    const value = config.value(key);
    if (value !== undefined && value !== null) return value;
  }
  let value = config && typeof config.get === 'function' ? config.get() : config;
  for (const part of key.split('.')) value = value && typeof value === 'object' ? value[part] : undefined;
  return value === undefined || value === null ? fallback : value;
}

function positiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 1 ? Math.floor(number) : fallback;
}

function identity(value, label) {
  if (value === undefined || value === null || String(value) === '') {
    throw new TypeError(`${label} is required`);
  }
  return String(value);
}

function resourceKey(value) {
  if (typeof value !== 'string') return null;
  return value === FALLBACK || (value.startsWith('socks:') && value.length > 6) ? value : null;
}

function abortError() {
  const error = new Error('resource acquisition aborted');
  error.name = 'AbortError';
  error.code = 'ABORT_ERR';
  return error;
}

function busyError() {
  const error = new Error('upstream pool busy: resource wait timed out');
  error.code = 'ERR_POOL_BUSY';
  error.status = 429;
  error.retryAfter = 1;
  return error;
}

function closedError() {
  const error = new Error('resource broker is shutting down');
  error.code = 'ERR_SHUTTING_DOWN';
  error.status = 503;
  error.retryAfter = 1;
  return error;
}

/** Copy only small, non-secret fields, including patch-style updateOne calls. */
function metadata(entry, previous = {}) {
  const number = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const previousHealth = previous.health || {};
  const health = entry.health || {};
  const latency = health.latency_ms === undefined
    ? previousHealth.latency_ms
    : health.latency_ms === null ? null : number(health.latency_ms, null);
  return {
    key: entry.key,
    alive: entry.alive === undefined ? previous.alive !== false : entry.alive === true,
    weight: Math.max(0, number(entry.weight === undefined ? previous.weight : entry.weight, 1)),
    priority: Math.max(0, Math.min(100, number(entry.priority === undefined ? previous.priority : entry.priority, 100))),
    cooldownUntil: Math.max(0, number(entry.cooldownUntil === undefined ? previous.cooldownUntil : entry.cooldownUntil, 0)),
    health: { latency_ms: latency === undefined ? null : latency },
  };
}

class ResourceBroker {
  constructor({ config, now = Date.now } = {}) {
    this.config = config || require('../config');
    this.now = typeof now === 'function' ? now : Date.now;
    this._owners = new Map();
    this._resources = new Map();
    this._pending = new Map();
    this._reportSequence = 0;
    this._requestSequence = 0;
    this._active = 0;
    this._aliveSocks = 0;
    this._closed = false;
    this._pumping = false;
    this._cooldownTimer = null;
    this._selector = new Selector();
    this._readSettings();
  }

  _readSettings() {
    // Canonical config snapshots change identity only on invalidation. Plain
    // mutable adapters used by embedders/tests must still be read every time.
    if (Array.isArray(this.config?.SETTINGS) && typeof this.config.get === 'function') {
      const snapshot = this.config.get();
      if (snapshot === this._configSnapshot) return;
      this._configSnapshot = snapshot;
    }
    this._maxInFlight = positiveInt(readConfig(this.config, 'proxy.maxInFlight', 1), 1);
    this._poolSize = positiveInt(readConfig(this.config, 'pool.size', 4), 4);
    this._fallbackLimit = readConfig(this.config, 'croxy.enabled', true) === false
      ? positiveInt(readConfig(this.config, 'chat.maxConcurrency', 64), 64) + positiveInt(readConfig(this.config, 'image.maxConcurrency', 8), 8)
      : this._poolSize;
    this._selector.setStrategy(readConfig(this.config, 'proxy.strategy', 'auto'));
    for (const resource of this._resources.values()) resource.maxInFlight = this._max(resource);
  }

  _owner(owner) {
    let state = this._owners.get(owner);
    if (!state) {
      state = { reports: new Map(), requests: new Map() };
      this._owners.set(owner, state);
    }
    return state;
  }

  _setCurrent(resource, report) {
    const wasAlive = resource.key !== FALLBACK && resource.current?.metadata.alive === true;
    resource.current = report;
    const alive = resource.key !== FALLBACK && report?.metadata.alive === true;
    this._aliveSocks += Number(alive) - Number(wasAlive);
    const entry = report?.metadata;
    resource.alive = entry?.alive === true;
    resource.weight = entry?.weight ?? 1;
    resource.priority = entry?.priority ?? 100;
    resource.health.latencyMs = entry?.health.latency_ms ?? undefined;
  }

  _upsertReport(owner, state, entry) {
    let resource = this._resources.get(entry.key);
    if (!resource) {
      // Resource records double as Selector entries; update hot-path counters
      // and metadata in place instead of rebuilding O(candidates) wrappers.
      resource = {
        key: entry.key, reports: new Map(), current: null, inFlight: 0,
        maxInFlight: entry.key === FALLBACK ? this._fallbackLimit : this._maxInFlight,
        stats: { requests: 0 }, health: { latencyMs: undefined },
      };
      this._resources.set(entry.key, resource);
      this._selector.reset();
    }
    const report = { sequence: ++this._reportSequence, metadata: entry };
    resource.reports.set(owner, report);
    state.reports.set(entry.key, report);
    this._setCurrent(resource, report);
  }

  _prune(resource) {
    if (resource.inFlight === 0 && resource.reports.size === 0) {
      this._resources.delete(resource.key);
      this._selector.reset();
    }
  }

  _removeReport(owner, state, key) {
    const report = state.reports.get(key);
    state.reports.delete(key);
    const resource = this._resources.get(key);
    if (!resource) return;
    resource.reports.delete(owner);
    if (resource.current === report) {
      let latest = null;
      for (const candidate of resource.reports.values()) {
        if (!latest || candidate.sequence > latest.sequence) latest = candidate;
      }
      this._setCurrent(resource, latest);
    }
    this._prune(resource);
  }

  /** Replace this owner's complete topology. No clients or credentials stored. */
  update(owner, entries) {
    if (this._closed) return this;
    owner = identity(owner, 'owner');
    const next = new Map();
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (entry && resourceKey(entry.key)) next.set(entry.key, metadata(entry));
    }
    const state = this._owner(owner);
    for (const key of state.reports.keys()) {
      if (!next.has(key)) this._removeReport(owner, state, key);
    }
    for (const entry of next.values()) this._upsertReport(owner, state, entry);
    this._pump();
    return this;
  }

  /** Update one report without serializing/replacing the owner's other nodes. */
  updateOne(owner, entry) {
    if (this._closed || !entry || !resourceKey(entry.key)) return this;
    owner = identity(owner, 'owner');
    const state = this._owner(owner);
    const previous = state.reports.get(entry.key)?.metadata;
    this._upsertReport(owner, state, metadata(entry, previous));
    this._pump();
    return this;
  }

  _capacity() {
    return this._aliveSocks > 0 ? this._aliveSocks * this._maxInFlight : this._fallbackLimit;
  }

  _max(resource) {
    return resource.key === FALLBACK ? this._fallbackLimit : this._maxInFlight;
  }

  /**
   * Request IDs are owner-local and must identify one operation at a time.
   * Duplicate in-flight acquire messages return the same promise/lease. Signals
   * cancel pending waits; after grant the caller must release or explicitly
   * cancel(owner, id), including when a coordinator grant reply was lost.
   */
  acquire({ owner, id, candidates, timeoutMs, signal, allowCooling = true } = {}) {
    if (this._closed) return Promise.reject(closedError());
    try {
      owner = identity(owner, 'owner');
      id = identity(id, 'id');
    } catch (error) {
      return Promise.reject(error);
    }
    const state = this._owner(owner);
    const previous = state.requests.get(id);
    if (previous) return previous.promise;
    if (signal?.aborted) return Promise.reject(abortError());

    const keys = [...new Set((Array.isArray(candidates) ? candidates : []).map(resourceKey).filter(Boolean))];
    const fallbackTimeout = positiveInt(readConfig(this.config, 'queue.timeoutMs', 30000), 30000);
    const numericTimeout = timeoutMs === undefined ? fallbackTimeout : Number(timeoutMs);
    const waitMs = numericTimeout === Infinity ? Infinity
      : Number.isFinite(numericTimeout) ? Math.max(0, numericTimeout) : fallbackTimeout;
    let resolve;
    let reject;
    const promise = new Promise((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    const ticket = {
      owner, id, candidates: keys, allowCooling: allowCooling === true,
      sequence: ++this._requestSequence, state: 'pending',
      deadline: waitMs === Infinity ? Infinity : this.now() + waitMs,
      immediate: waitMs === 0, signal, onAbort: null, timer: null,
      promise, resolve, reject, resource: null, acknowledged: false,
    };
    state.requests.set(id, ticket);
    this._pending.set(ticket.sequence, ticket);
    if (signal) {
      ticket.onAbort = () => {
        if (ticket.state !== 'pending') return;
        this._reject(ticket, abortError());
        this._pump();
      };
      signal.addEventListener('abort', ticket.onAbort, { once: true });
      if (signal.aborted) ticket.onAbort();
    }
    this._pump();
    if (ticket.state === 'pending') this._armTimeout(ticket);
    return promise;
  }

  _armTimeout(ticket) {
    if (ticket.deadline === Infinity) return;
    const remaining = Math.max(0, ticket.deadline - this.now());
    ticket.timer = setTimeout(() => {
      ticket.timer = null;
      if (ticket.state !== 'pending') return;
      if (ticket.deadline > this.now()) {
        this._armTimeout(ticket);
        return;
      }
      this._reject(ticket, busyError());
      this._pump();
    }, Math.min(MAX_TIMER_MS, remaining));
    ticket.timer.unref?.();
  }

  _cleanupWait(ticket) {
    if (ticket.timer) clearTimeout(ticket.timer);
    ticket.timer = null;
    if (ticket.onAbort) ticket.signal.removeEventListener('abort', ticket.onAbort);
    ticket.onAbort = null;
    ticket.signal = null;
    this._pending.delete(ticket.sequence);
  }

  _reject(ticket, error) {
    if (ticket.state !== 'pending') return false;
    this._cleanupWait(ticket);
    ticket.state = 'rejected';
    this._owners.get(ticket.owner)?.requests.delete(ticket.id);
    ticket.reject(error);
    return true;
  }

  _choose(ticket, now) {
    if (this._active >= this._capacity()) return null;
    const selectable = [];
    let hasReady = false;
    let earliest = null;
    for (const key of ticket.candidates) {
      const resource = this._resources.get(key);
      if (!resource?.alive) continue;
      const cooldownUntil = resource.current.metadata.cooldownUntil;
      if (cooldownUntil <= now) {
        hasReady = true;
        if (resource.inFlight < resource.maxInFlight) selectable.push(resource);
      } else if (!earliest || cooldownUntil < earliest.current.metadata.cooldownUntil) {
        earliest = resource;
      }
    }
    if (!hasReady && ticket.allowCooling && earliest) {
      // Preserve the existing earliest-cooling escape hatch, never its old cap
      // bypass: a busy earliest node waits instead of spilling to later nodes.
      if (earliest.inFlight < earliest.maxInFlight) selectable.push(earliest);
    }
    return this._selector.select(selectable);
  }

  _grant(ticket, resource) {
    this._cleanupWait(ticket);
    ticket.state = 'active';
    ticket.resource = resource;
    resource.inFlight += 1;
    resource.stats.requests += 1;
    this._active += 1;
    ticket.resolve({ key: resource.key, release: () => {
      const released = this._release(ticket);
      if (released) this._pump();
      return released;
    } });
  }

  _release(ticket) {
    if (ticket.state !== 'active') return false;
    ticket.state = 'released';
    this._owners.get(ticket.owner)?.requests.delete(ticket.id);
    this._active -= 1;
    ticket.resource.inFlight -= 1;
    this._prune(ticket.resource);
    return true;
  }

  /** Releasing an unknown/already-released ID is harmless. */
  release(owner, id) {
    const ticket = this._owners.get(String(owner))?.requests.get(String(id));
    const released = ticket ? this._release(ticket) : false;
    if (released) this._pump();
    return released;
  }

  /** Cancel a pending request, or reclaim its lease if the grant reply was lost. */
  cancel(owner, id) {
    const ticket = this._owners.get(String(owner))?.requests.get(String(id));
    if (!ticket) return false;
    const cancelled = ticket.state === 'pending'
      ? this._reject(ticket, abortError()) : this._release(ticket);
    if (cancelled) this._pump();
    return cancelled;
  }

  /** Workers acknowledge receipt before heartbeat reconciliation may reclaim. */
  ack(owner, id) {
    const ticket = this._owners.get(String(owner))?.requests.get(String(id));
    if (!ticket || ticket.state !== 'active') return false;
    ticket.acknowledged = true;
    return true;
  }

  /**
   * Recover lost releases. Pending requests and grants still in transit must not
   * be reclaimed just because a heartbeat lists only leases the worker holds.
   */
  reconcile(owner, activeIds) {
    const state = this._owners.get(String(owner));
    if (!state || !activeIds || typeof activeIds[Symbol.iterator] !== 'function') return 0;
    const held = new Set([...activeIds].map(String));
    let reclaimed = 0;
    for (const ticket of state.requests.values()) {
      if (ticket.state === 'active' && ticket.acknowledged && !held.has(ticket.id)) {
        if (this._release(ticket)) reclaimed += 1;
      }
    }
    if (reclaimed) this._pump();
    return reclaimed;
  }

  /** Worker EXIT: reclaim its entire state before permitting another grant. */
  dropOwner(owner) {
    owner = String(owner);
    const state = this._owners.get(owner);
    if (!state) return false;
    for (const ticket of state.requests.values()) {
      if (ticket.state === 'pending') this._reject(ticket, abortError());
      else this._release(ticket);
    }
    for (const key of state.reports.keys()) this._removeReport(owner, state, key);
    this._owners.delete(owner);
    this._pump();
    return true;
  }

  _clearCooldownTimer() {
    if (this._cooldownTimer) clearTimeout(this._cooldownTimer);
    this._cooldownTimer = null;
  }

  _scheduleCooldown(now) {
    if (this._active >= this._capacity()) return;
    let next = Infinity;
    for (const ticket of this._pending.values()) {
      for (const key of ticket.candidates) {
        const resource = this._resources.get(key);
        const entry = resource?.current?.metadata;
        if (entry?.alive && resource.inFlight < this._max(resource) && entry.cooldownUntil > now) {
          next = Math.min(next, entry.cooldownUntil);
        }
      }
    }
    if (next === Infinity) return;
    this._cooldownTimer = setTimeout(() => {
      this._cooldownTimer = null;
      this._pump();
    }, Math.min(MAX_TIMER_MS, Math.max(1, next - now)));
    this._cooldownTimer.unref?.();
  }

  _pump() {
    if (this._closed || this._pumping) return;
    this._pumping = true;
    this._clearCooldownTimer();
    try {
      this._readSettings();
      const now = this.now();
      for (const ticket of this._pending.values()) {
        if (!ticket.immediate && ticket.deadline <= now) {
          this._reject(ticket, busyError());
          continue;
        }
        // Once the combined cap is full only O(pending) deadline bookkeeping is
        // needed; do not scan every candidate set until a lease/state changes.
        const resource = this._active < this._capacity() ? this._choose(ticket, now) : null;
        if (resource) this._grant(ticket, resource);
        else if (ticket.immediate) this._reject(ticket, busyError());
      }
      this._scheduleCooldown(now);
    } finally {
      this._pumping = false;
    }
  }

  applyConfig() {
    this._readSettings();
    this._pump();
    return this.snapshot();
  }

  snapshot() {
    return {
      scope: 'global',
      active: this._active,
      totalCapacity: this._capacity(),
      aliveSocks: this._aliveSocks,
      pending: this._pending.size,
      closed: this._closed,
      resources: [...this._resources.values()]
        .map((resource) => ({ key: resource.key, inFlight: resource.inFlight, max: this._max(resource) }))
        .sort((a, b) => a.key.localeCompare(b.key)),
    };
  }

  /** Stop admission; active leases remain valid until release/dropOwner. */
  close() {
    if (this._closed) return;
    this._closed = true;
    this._clearCooldownTimer();
    for (const ticket of this._pending.values()) this._reject(ticket, closedError());
  }
}

module.exports = { ResourceBroker };
