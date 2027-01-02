'use strict';

// Benchmark-only seam: retain the production server, cluster, client, scheduler,
// auth, SSE writer and SQLite. Only redirect DuckAIClient to a local HTTP mock.
const path = require('node:path');
const fs = require('node:fs');
const cluster = require('node:cluster');
const root = process.env.CAPACITY_ROOT;
const upstream = process.env.CAPACITY_UPSTREAM;
if (!root || !upstream) throw new Error('capacity preload requires CAPACITY_ROOT and CAPACITY_UPSTREAM');
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(upstream)) {
  throw new Error('capacity preload only permits loopback HTTP upstreams');
}

const clientModule = require(path.join(root, 'duck-main/src/client'));
const ProductionClient = clientModule.DuckAIClient;
clientModule.DuckAIClient = class LocalBenchmarkClient extends ProductionClient {
  constructor(options = {}) {
    super({ ...options, baseUrl: upstream, croxy: false, proxy: null, dispatcher: null });
  }
};

let scheduler = null;
const queueModule = require(path.join(root, 'duck-main/src/queue/scheduler'));
const ProductionScheduler = queueModule.Scheduler;
queueModule.Scheduler = class ObservedScheduler extends ProductionScheduler {
  constructor(options) {
    super(options);
    scheduler = this;
  }
};
// Globally coordinated revisions use a worker-local facade. Its snapshot's
// global fields must NOT be summed across workers; observe only local methods.
const clusterFile = path.join(root, 'duck-main/src/queue/cluster.js');
if (fs.existsSync(clusterFile)) {
  const clusterModule = require(clusterFile);
  if (typeof clusterModule.ClusterScheduler === 'function') {
    const ProductionClusterScheduler = clusterModule.ClusterScheduler;
    clusterModule.ClusterScheduler = class ObservedClusterScheduler extends ProductionClusterScheduler {
      constructor(options) {
        super(options);
        scheduler = this; // override the closed Scheduler helper made by super
      }
    };
  }
}
const { metrics } = require(path.join(root, 'duck-main/src/observability/metrics'));

function send(message) {
  if (!process.connected || typeof process.send !== 'function') return;
  try { process.send(message, () => {}); } catch { /* parent is cleaning up */ }
}

if (cluster.isPrimary) {
  cluster.on('message', (_worker, message) => {
    if (message && message.capacityTelemetry) send(message);
  });
}

const timer = setInterval(() => {
  const memory = process.memoryUsage();
  const primary = cluster.isPrimary && Number(process.env.WORKERS) > 1;
  const local = primary ? null : scheduler;
  send({
    capacityTelemetry: true,
    at: Date.now(),
    pid: process.pid,
    workerId: cluster.worker?.id || (Number(process.env.WORKERS) > 1 ? null : 1),
    role: primary ? 'primary' : 'worker',
    cpu: process.cpuUsage(),
    rssBytes: memory.rss,
    heapUsedBytes: memory.heapUsed,
    active: local ? local.activeTotal() : 0,
    pending: local ? local.pendingTotal() : 0,
    chatActive: local?.lanes?.chat?.active || 0,
    imageActive: local?.lanes?.image?.active || 0,
    admitted: local?.admitted || 0,
    completed: local?.completed || 0,
    dropped: local?.dropped || 0,
    schedulerClass: local?.constructor?.name || null,
    upstreamErrors: metrics.counter('upstream_errors_total'),
    clientAborts: metrics.counter('client_abort_total'),
  });
}, Number(process.env.CAPACITY_SAMPLE_MS || 250));
timer.unref();
