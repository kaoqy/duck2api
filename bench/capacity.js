#!/usr/bin/env node
'use strict';

// Orchestrate, do not replace, the repository's formal streaming load driver.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');

const argv = process.argv.slice(2);
function option(name, fallback) {
  const index = argv.indexOf(`--${name}`);
  return index < 0 ? fallback : argv[index + 1];
}
function number(name, fallback, minimum = 0) {
  const value = Number(option(name, fallback));
  if (!Number.isFinite(value) || value < minimum) throw new Error(`invalid --${name}`);
  return value;
}
function numbers(name, fallback) {
  const values = String(option(name, fallback)).split(',').map(Number);
  if (!values.length || values.some((value) => !Number.isInteger(value) || value < 1)) throw new Error(`invalid --${name}`);
  return [...new Set(values)];
}
if (argv.includes('--help')) {
  console.log(`Usage: node bench/capacity.js --root /tmp/duck2api-baseline [options]
  --revision <label>              Source commit/label recorded verbatim
  --workers 1,4                   Production WORKERS values
  --profiles default,tuned        default=source defaults; tuned=chat256/queue1000/key1000
  --concurrency 8,16,32,64         Explicit ramp (otherwise profile-aware)
  --duration 15 --warmup 3         Seconds per stage and per worker/profile
  --latency 30 --tokens 16 --slow 10   Existing stub workload (~190ms)
  --fail-rate 0                  Stub failure injection (content probe must fail)
  --chat 256 --queue 1000 --per-key 1000  Tuned profile overrides
  --p95-ms 450 --max-error-pct 1 --max-429-pct 1   Explicit SLO
  --timeout-ms 10000 --drain-ms 3000 --max-seconds 1800
  --pin auto|off                 auto: gateway W=1 -> first CPU, W=4 -> first 4 CPUs
  --out /tmp/capacity-<time>      New directory for raw JSON/logs/telemetry
  --stop-after-failures 2         Consecutive failing stages before ending a ramp
  --control-only                 Measure stub without gateway (driver check)
The app source is never modified. Only the selected output directory is written.
The source root must be isolated, not this live gateway checkout.`);
  process.exit(0);
}
const root = fs.realpathSync(option('root', '/tmp/duck2api-baseline'));
const live = fs.realpathSync(path.join(__dirname, '..'));
if (root === live) throw new Error('refusing the live tree; archive/copy the requested commit into /tmp first');
const profiles = String(option('profiles', 'default,tuned')).split(',');
if (profiles.some((profile) => !['default', 'tuned'].includes(profile))) throw new Error('unknown profile');
const cfg = {
  root,
  revision: option('revision', 'unspecified-isolated-source'),
  workers: numbers('workers', '1,4'),
  profiles,
  concurrency: option('concurrency', null) ? numbers('concurrency', '') : null,
  duration: number('duration', 15, 1),
  warmup: number('warmup', 3),
  latency: number('latency', 30),
  tokens: number('tokens', 16, 1),
  slow: number('slow', 10),
  failRate: number('fail-rate', 0),
  chat: number('chat', 256, 1),
  queue: number('queue', 1000, 1),
  perKey: number('per-key', 1000, 1),
  p95Ms: number('p95-ms', 450, 1),
  maxErrorPct: number('max-error-pct', 1),
  max429Pct: number('max-429-pct', 1),
  timeoutMs: number('timeout-ms', 10000, 1000),
  drainMs: number('drain-ms', 3000),
  maxSeconds: number('max-seconds', 1800, 5),
  stopAfterFailures: number('stop-after-failures', 2, 1),
  pin: option('pin', 'auto'),
  controlOnly: argv.includes('--control-only'),
};
if (!['auto', 'off'].includes(cfg.pin)) throw new Error('--pin must be auto or off');
if (cfg.failRate > 1) throw new Error('--fail-rate must be <=1');
const out = path.resolve(option('out', `/tmp/duck2api-capacity-${Date.now()}`));
const permittedBench = path.resolve(__dirname) + path.sep;
if (!(out.startsWith('/tmp/') || out.startsWith(permittedBench))) throw new Error('--out must be under /tmp or bench');
if (fs.existsSync(out)) throw new Error(`output already exists: ${out} (choose a fresh directory)`);
fs.mkdirSync(out, { recursive: true });

const children = new Set();
const telemetry = [];
const telemetryLog = fs.createWriteStream(path.join(out, 'telemetry.jsonl'));
const apiKey = 'sk-capacity-local-only';
let finishing = false;
const report = { config: cfg, command: [process.execPath, ...process.argv.slice(1)], output: out,
  startedAt: new Date().toISOString(), machine: machine(), source: sourceManifest(), stages: [] };
function save() { fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2)); }
function note(text) { process.stdout.write(`[capacity] ${text}\n`); }
function delay(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function pct(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p / 100) - 1)];
}
function average(values) { return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null; }
function round(value, digits = 2) { return value == null ? null : Number(value.toFixed(digits)); }
function readOptional(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } }
function machine() {
  return {
    node: process.version, platform: process.platform, arch: process.arch,
    cpus: os.cpus().map(({ model, speed }) => ({ model, speed })),
    availableParallelism: os.availableParallelism(), totalMemoryBytes: os.totalmem(),
    freeMemoryBytes: os.freemem(), loadAverage: os.loadavg(),
    cpuMax: readOptional('/sys/fs/cgroup/cpu.max'),
    memoryMax: readOptional('/sys/fs/cgroup/memory.max'),
    meminfo: readOptional('/proc/meminfo'),
    affinity: execFileSync('taskset', ['-pc', String(process.pid)], { encoding: 'utf8' }).trim(),
    kernel: os.release(),
  };
}
function sourceManifest() {
  const files = [];
  function walk(directory) {
    for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
      if (['node_modules', 'output'].includes(entry.name)) continue;
      const relative = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(relative);
      else if (entry.isFile()) files.push(relative);
    }
  }
  walk('duck-main');
  files.push('scripts/loadtest.js', 'scripts/stub-upstream.js', 'package.json', 'package-lock.json');
  files.sort();
  const hashes = Object.fromEntries(files.map((file) => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]));
  return { label: cfg.revision, fileCount: files.length, sha256: crypto.createHash('sha256').update(JSON.stringify(hashes)).digest('hex'), files: hashes };
}
function sourceSettings(overrides = {}) {
  const script = `const config=require(${JSON.stringify(path.join(root, 'duck-main/src/config'))});config.init({envFile:'/nonexistent/capacity.env'});console.log(JSON.stringify(config.get().values));`;
  const environment = {};
  for (const name of ['PATH', 'HOME', 'TMPDIR', 'LD_LIBRARY_PATH']) if (process.env[name]) environment[name] = process.env[name];
  return JSON.parse(execFileSync(process.execPath, ['-e', script], { env: { ...environment, ...overrides }, encoding: 'utf8' }));
}
function initializeDatabase(file) {
  // Serial test-fixture setup avoids HEAD's first-boot migration race between
  // serving workers. Their actual workload still shares this same WAL database.
  const script = `const d=require(${JSON.stringify(path.join(root, 'duck-main/src/db'))});const db=d.openDatabase({file:${JSON.stringify(file)}});console.log(JSON.stringify(db.info()));d.closeDatabase();`;
  return JSON.parse(execFileSync(process.execPath, ['-e', script], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME }, timeout: 20000 }));
}
function cpuList() {
  const match = readOptional('/proc/self/status')?.match(/^Cpus_allowed_list:\s*(.+)$/m);
  const values = [];
  for (const group of (match?.[1] || '0').split(',')) {
    const [start, finish = start] = group.split('-').map(Number);
    for (let cpu = start; cpu <= finish; cpu += 1) values.push(cpu);
  }
  return values;
}
const cpus = cpuList();
function launch(label, args, env = {}, pin = null, ipc = false) {
  const command = pin && cfg.pin !== 'off' ? 'taskset' : process.execPath;
  const commandArgs = pin && cfg.pin !== 'off' ? ['-c', pin.join(','), process.execPath, ...args] : args;
  const log = fs.createWriteStream(path.join(out, `${label}.log`));
  // Whitelist host plumbing, not app settings: an inherited TIMEOUT_*, log,
  // quota or proxy variable must not silently change the recorded source config.
  const cleanEnv = {};
  for (const name of ['PATH', 'HOME', 'TMPDIR', 'LD_LIBRARY_PATH', 'LANG', 'TZ']) {
    if (process.env[name]) cleanEnv[name] = process.env[name];
  }
  const child = spawn(command, commandArgs, { cwd: root, env: { ...cleanEnv, ...env, CAPACITY_RUN_ID: out },
    detached: true, stdio: ['ignore', 'pipe', 'pipe', ...(ipc ? ['ipc'] : [])] });
  child.label = label;
  child.started = Date.now();
  child.output = '';
  child.error = null;
  child.stdout.on('data', (chunk) => { log.write(chunk); child.output = (child.output + chunk).slice(-20000); });
  child.stderr.on('data', (chunk) => { log.write(chunk); child.output = (child.output + chunk).slice(-20000); });
  child.on('error', (error) => { child.error = error; });
  child.done = new Promise((resolve) => child.on('close', (code, signal) => {
    child.exit = { code, signal, wallMs: Date.now() - child.started };
    children.delete(child);
    log.end();
    resolve(child.exit);
  }));
  child.on('message', (message) => {
    if (!message?.capacityTelemetry) return;
    const row = { ...message, receivedAt: Date.now(), group: label };
    telemetry.push(row);
    telemetryLog.write(JSON.stringify(row) + '\n');
  });
  children.add(child);
  return child;
}
function signalTree(child, signal) {
  if (child.exit || !child.pid) return;
  try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
}
async function stop(child) {
  if (!child || child.exit) return;
  signalTree(child, 'SIGTERM');
  await Promise.race([child.done, delay(4000)]);
  if (!child.exit) { signalTree(child, 'SIGKILL'); await child.done; }
}
async function cleanup() { await Promise.all([...children].map(stop)); }
async function finishFailure(reason, code) {
  if (finishing) return;
  finishing = true;
  report.failure = reason;
  report.finishedAt = new Date().toISOString();
  save();
  await cleanup();
  telemetryLog.end();
  console.error(`[capacity] ${reason}; partial results: ${out}`);
  process.exit(code);
}
process.on('SIGINT', () => finishFailure('interrupted by SIGINT', 130));
process.on('SIGTERM', () => finishFailure('interrupted by SIGTERM', 143));
const watchdog = setTimeout(() => finishFailure(`safety wall-clock limit ${cfg.maxSeconds}s`, 3), cfg.maxSeconds * 1000);

async function waitFor(fn, child, timeout = 20000) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    if (child?.exit || child?.error) throw new Error(`${child.label} exited during startup: ${JSON.stringify(child.exit || child.error)}\n${child.output}`);
    try { const value = await fn(); if (value) return value; } catch (error) { lastError = error; }
    await delay(100);
  }
  throw new Error(`startup timeout ${child?.label || ''}: ${lastError?.message || ''}\n${child?.output || ''}`);
}
async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function healthy(url, auth = false) {
  const response = await fetch(url, { signal: AbortSignal.timeout(1000), headers: auth ? { authorization: `Bearer ${apiKey}` } : {} });
  await response.arrayBuffer();
  return response.ok;
}
function processSnapshot(pid) {
  try {
    const fields = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
    return { at: Date.now(), ticks: Number(fields[11]) + Number(fields[12]), rssBytes: Number(fields[21]) * 4096 };
  } catch { return null; }
}
function processSummary(samples) {
  const valid = samples.filter(Boolean);
  const first = valid[0]; const last = valid[valid.length - 1];
  return { samples: valid.length, cpuPct: first && last && last.at > first.at ? round((last.ticks - first.ticks) * 1000 / (last.at - first.at)) : null,
    rssPeakMiB: valid.length ? round(Math.max(...valid.map((sample) => sample.rssBytes)) / 1048576) : null };
}
function gatewaySummary(group, start, end, workers) {
  const rows = telemetry.filter((row) => row.group === group && row.at >= start && row.at <= end).sort((a, b) => a.at - b.at);
  const perProcess = [];
  for (const pid of new Set(rows.map((row) => row.pid))) {
    const samples = rows.filter((row) => row.pid === pid);
    const first = samples[0]; const last = samples[samples.length - 1];
    const cpuUs = last.cpu.user + last.cpu.system - first.cpu.user - first.cpu.system;
    perProcess.push({ pid, workerId: first.workerId, role: first.role, samples: samples.length,
      cpuPct: last.at > first.at ? round(cpuUs / ((last.at - first.at) * 10)) : null,
      rssPeakMiB: round(Math.max(...samples.map((row) => row.rssBytes)) / 1048576),
      activeMean: round(average(samples.map((row) => row.active))), activePeak: Math.max(...samples.map((row) => row.active)),
      pendingMean: round(average(samples.map((row) => row.pending))), pendingPeak: Math.max(...samples.map((row) => row.pending)),
      completed: last.completed - first.completed, dropped: last.dropped - first.dropped,
      upstreamErrors: last.upstreamErrors - first.upstreamErrors, clientAborts: last.clientAborts - first.clientAborts });
  }
  // Reconstruct aggregate worker state at 250ms intervals. Never multiply one
  // load-balanced /metrics response by WORKERS (it is process-local).
  const current = new Map(); const aggregates = [];
  let next = start + 500;
  for (const row of rows) {
    current.set(row.pid, row);
    if (row.at < next) continue;
    const values = [...current.values()].filter((value) => row.at - value.at < 1500);
    if (values.filter((value) => value.role === 'worker').length === workers) {
      aggregates.push({ at: row.at, active: values.reduce((sum, value) => sum + value.active, 0),
        pending: values.reduce((sum, value) => sum + value.pending, 0),
        rssBytes: values.reduce((sum, value) => sum + value.rssBytes, 0) });
    }
    next += 250;
  }
  return { perProcess, sampleCount: aggregates.length,
    activeMean: round(average(aggregates.map((row) => row.active))), activeP95: pct(aggregates.map((row) => row.active), 95),
    activePeak: aggregates.length ? Math.max(...aggregates.map((row) => row.active)) : null,
    pendingMean: round(average(aggregates.map((row) => row.pending))), pendingPeak: aggregates.length ? Math.max(...aggregates.map((row) => row.pending)) : null,
    rssPeakMiB: aggregates.length ? round(Math.max(...aggregates.map((row) => row.rssBytes)) / 1048576) : null,
    workerCpuPct: round(perProcess.filter((row) => row.role === 'worker').reduce((sum, row) => sum + (row.cpuPct || 0), 0)),
    totalCpuPct: round(perProcess.reduce((sum, row) => sum + (row.cpuPct || 0), 0)),
    upstreamErrors: perProcess.reduce((sum, row) => sum + row.upstreamErrors, 0),
    clientAborts: perProcess.reduce((sum, row) => sum + row.clientAborts, 0) };
}
function hostCpu() {
  const line = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0].trim().split(/\s+/).slice(1).map(Number);
  return { total: line.slice(0, 8).reduce((a, b) => a + b, 0), idle: line[3] + line[4] };
}
function auditDatabase(file, stages) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const statement = db.prepare(`SELECT status, COALESCE(error_code, '') AS errorCode, COUNT(*) AS count
      FROM request_log WHERE ts >= ? AND ts <= ? GROUP BY status, error_code ORDER BY status, error_code`);
    for (const stage of stages) {
      // The probe preceding a driver can finish in the exact same millisecond
      // as child spawn. Use the driver's own wall-clock start, before it sends
      // requests, rather than the parent's slightly earlier spawn timestamp.
      const auditStart = stage.raw.startedAt || stage.start;
      const rows = statement.all(auditStart, stage.end);
      const failures = rows.filter((row) => row.status !== 429 && (row.status >= 400 || row.errorCode));
      stage.databaseAudit = { start: auditStart, end: stage.end, rows, loggedRequests: rows.reduce((sum, row) => sum + Number(row.count), 0),
        non429Failures: failures.reduce((sum, row) => sum + Number(row.count), 0),
        loggedSuccesses: rows.filter((row) => row.status === 200 && !row.errorCode).reduce((sum, row) => sum + Number(row.count), 0) };
      stage.databaseAudit.allHttpRequestsLogged = stage.databaseAudit.loggedRequests >= stage.raw.requests;
      stage.databaseAudit.http200WithSemanticError = Math.max(0, stage.raw.normal.ok - stage.databaseAudit.loggedSuccesses);
      if (stage.databaseAudit.non429Failures || !stage.databaseAudit.allHttpRequestsLogged) stage.pass = false;
      stage.validatedSuccessRps = round(Math.min(stage.raw.normal.ok, stage.databaseAudit.loggedSuccesses) / stage.raw.wallS);
      const attempts = stage.raw.requests + stage.raw.normal.clientTimeouts;
      stage.validatedErrorPct = round(100 * Math.max(stage.databaseAudit.non429Failures, attempts - stage.raw.normal.ok - stage.raw.normal.fail429) / Math.max(1, attempts), 3);
    }
  } finally { db.close(); }
}
function ramp(profile, workers) {
  if (cfg.concurrency) return cfg.concurrency;
  if (profile === 'default') return [...new Set([4, 8, 12, 16, 24, 32, 48, 64, 96, 128].filter((value) => value <= workers * 32))];
  return [32, 64, 128, 256, 384, 512, 768, 1024, 1536];
}
async function drive(label, url, concurrency, duration, pin) {
  const file = path.join(out, `${label}.json`);
  const args = [path.join(root, 'scripts/loadtest.js'), '--url', `${url}/v1/chat/completions`,
    '--api-key', apiKey, '--concurrency', String(concurrency), '--duration', String(duration),
    '--timeout-ms', String(cfg.timeoutMs), '--drain-ms', String(cfg.drainMs), '--progress-ms', '0', '--json', file];
  const child = launch(label, args, {}, pin);
  const start = Date.now();
  const hostStart = hostCpu();
  const samples = { driver: [], stub: [], adapter: [] };
  const sampler = setInterval(() => {
    samples.driver.push(processSnapshot(child.pid));
    samples.stub.push(processSnapshot(stub.pid));
    samples.adapter.push(processSnapshot(adapter.pid));
  }, 250);
  const hardStop = setTimeout(() => signalTree(child, 'SIGKILL'), (duration * 1000) + cfg.drainMs + 15000);
  const exit = await child.done;
  clearTimeout(hardStop); clearInterval(sampler);
  const end = Date.now(); const hostEnd = hostCpu();
  if (exit.code !== 0 || !fs.existsSync(file)) throw new Error(`driver ${label} failed: ${JSON.stringify(exit)}\n${child.output}`);
  return { raw: JSON.parse(fs.readFileSync(file, 'utf8')), args, start, end, process: Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, processSummary(values)])),
    hostBusyPct: round(100 * (1 - (hostEnd.idle - hostStart.idle) / (hostEnd.total - hostStart.total))), loadAverage: os.loadavg(), exit };
}
let stub; let adapter;
async function probeContent(url) {
  const response = await fetch(`${url}/v1/chat/completions`, {
    method: 'POST', signal: AbortSignal.timeout(cfg.timeoutMs),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: 'gpt-6-luna', stream: true, messages: [{ role: 'user', content: 'capacity probe' }] }),
  });
  const text = await response.text();
  if (response.status !== 200 || !text.includes('[DONE]') || !text.includes('"content":"stub"') || text.includes('"error"')) {
    throw new Error(`content probe failed: HTTP ${response.status} ${text.slice(0, 500)}`);
  }
  return { status: response.status, containsStubText: true, containsDone: true, containsError: false, bytes: Buffer.byteLength(text) };
}
async function main() {
  save();
  note(`source=${cfg.revision} manifest=${report.source.sha256} root=${root}`);
  note(`output=${out}; latency SLO p95<=${cfg.p95Ms}ms, errors<=${cfg.maxErrorPct}%, 429<=${cfg.max429Pct}%`);
  const helperPin = cpus.length > 1 ? cpus.slice(1) : cpus;
  stub = launch('stub', [path.join(root, 'scripts/stub-upstream.js'), '--port', '0', '--latency', String(cfg.latency),
    '--slow', String(cfg.slow), '--tokens', String(cfg.tokens), '--fail-rate', String(cfg.failRate), '--quiet'], {}, helperPin);
  const stubUrl = await waitFor(() => stub.output.match(/\[stub\] listening on (http:\/\/127\.0\.0\.1:\d+)/)?.[1], stub);
  await waitFor(() => healthy(`${stubUrl}/health`), stub);
  adapter = launch('adapter', [path.join(__dirname, 'upstream-adapter.cjs')], { CAPACITY_ROOT: root, CAPACITY_STUB: stubUrl }, helperPin, true);
  const adapterUrl = await waitFor(() => adapter.output.match(/\[adapter\] listening on (http:\/\/127\.0\.0\.1:\d+)/)?.[1], adapter);
  report.upstream = { stub: stubUrl, adapter: adapterUrl, gatewayMode: 'direct/local-native-protocol-adapter',
    noCaptcha: true, noSocks: true, expectedServiceMs: cfg.latency + cfg.tokens * cfg.slow };
  if (cfg.controlOnly) {
    for (const concurrency of cfg.concurrency || [32, 128, 512, 1024]) {
      const stage = await drive(`control-c${concurrency}`, stubUrl, concurrency, cfg.duration, helperPin);
      const result = { profile: 'stub-control', workers: 0, concurrency, ...stage };
      report.stages.push(result); save();
      note(`stub control c=${concurrency} ok/s=${round(stage.raw.normal.ok / stage.raw.wallS)} p95=${round(stage.raw.normal.totalP95)}ms`);
    }
  } else {
    for (const profile of cfg.profiles) {
      for (const workers of cfg.workers) {
        const label = `${profile}-w${workers}`;
        const data = path.join(out, `${label}-data`);
        fs.mkdirSync(data);
        const port = await freePort();
        const env = {
          HOST: '127.0.0.1', PORT: String(port), API_KEY: apiKey, WORKERS: String(workers),
          DATA_DIR: data, DB_FILE: path.join(data, 'gateway.db'), OUTPUT_DIR: path.join(data, 'output'),
          PROXY_ENV_FILE: '/nonexistent/capacity.env', LOG_LEVEL: 'error', NODE_ENV: 'production',
          CROXY_WEB: '0', CROXY_WEB_PREWARM: '0', SOCKS_ENABLED: '0', SOCKS_NODES: '',
          READY_REQUIRE_CAPTCHA: '0', READY_REQUIRE_UPSTREAM: '0',
          SHUTDOWN_DRAIN_MS: '2000', SHUTDOWN_LB_GRACE_MS: '0',
          CAPACITY_ROOT: root, CAPACITY_UPSTREAM: adapterUrl, CAPACITY_SAMPLE_MS: '250',
          ...(profile === 'tuned' ? { CHAT_CONCURRENCY: String(cfg.chat), QUEUE_MAX_GLOBAL: String(cfg.queue), QUEUE_MAX_PER_KEY: String(cfg.perKey) } : {}),
        };
        const effective = sourceSettings(env);
        report.profileConfig ||= {};
        report.profileConfig[label] = { env, effective };
        report.profileConfig[label].databaseInitialization = initializeDatabase(env.DB_FILE);
        const workerPin = cpus.slice(0, Math.min(workers, cpus.length));
        const gateway = launch(label, ['--require', path.join(__dirname, 'gateway-preload.cjs'), path.join(root, 'duck-main/server.js')], env, workerPin, true);
        const url = `http://127.0.0.1:${port}`;
        try {
          await waitFor(() => healthy(`${url}/readyz`), gateway, 30000);
          await waitFor(() => new Set(telemetry.filter((row) => row.group === label && row.role === 'worker').map((row) => row.pid)).size === workers, gateway, 30000);
          report.probes ||= {};
          report.probes[label] = await probeContent(url);
          if (cfg.warmup) await drive(`${label}-warmup`, url, Math.min(workers * 8, 32), cfg.warmup, helperPin);
          let failures = 0;
          for (const concurrency of ramp(profile, workers)) {
            note(`running ${label} offered=${concurrency} for ${cfg.duration}s`);
            const stage = await drive(`${label}-c${concurrency}`, url, concurrency, cfg.duration, helperPin);
            const normal = stage.raw.normal;
            const attempts = stage.raw.requests + normal.clientTimeouts;
            const errors = normal.fail5xx + normal.fail4xx + normal.other + normal.transport + normal.truncated + normal.clientTimeouts;
            const errorPct = 100 * errors / Math.max(1, attempts);
            const rate429 = 100 * normal.fail429 / Math.max(1, attempts);
            const gatewayMetrics = gatewaySummary(label, stage.start + 1000, Math.min(stage.end, stage.start + cfg.duration * 1000), workers);
            const pass = normal.ok > 0 && normal.totalP95 <= cfg.p95Ms && errorPct <= cfg.maxErrorPct && rate429 <= cfg.max429Pct && normal.fail429MissingRetryAfter === 0 && normal.abortedAtStop === 0 && gatewayMetrics.sampleCount > 0 && gatewayMetrics.upstreamErrors === 0 && gatewayMetrics.clientAborts === 0;
            const result = { profile, workers, concurrency, pass, successRps: round(normal.ok / stage.raw.wallS),
              errorPct: round(errorPct, 3), rate429Pct: round(rate429, 3),
              gateway: gatewayMetrics, settings: { chat: effective.chat.maxConcurrency, image: effective.image.maxConcurrency,
                queue: effective.queue.maxGlobal, perKey: effective.queue.maxPerKey, queueTimeoutMs: effective.queue.timeoutMs },
              affinity: { gateway: cfg.pin === 'off' ? null : workerPin, helpers: cfg.pin === 'off' ? null : helperPin }, ...stage };
            report.stages.push(result); save();
            note(`${pass ? 'PASS' : 'FAIL'} ${label} c=${concurrency} active=${gatewayMetrics.activeMean} queued=${gatewayMetrics.pendingMean} ok/s=${result.successRps} p50/p95=${round(normal.totalP50)}/${round(normal.totalP95)}ms err=${result.errorPct}% 429=${result.rate429Pct}% workersCPU=${gatewayMetrics.workerCpuPct}% RSS=${gatewayMetrics.rssPeakMiB}MiB`);
            failures = pass ? 0 : failures + 1;
            if (failures >= cfg.stopAfterFailures) break;
          }
        } finally {
          await stop(gateway);
          if (fs.existsSync(env.DB_FILE)) auditDatabase(env.DB_FILE, report.stages.filter((stage) => stage.profile === profile && stage.workers === workers));
          save();
        }
      }
    }
  }
  report.finishedAt = new Date().toISOString();
  report.machineAtEnd = machine();
  report.sourceAtEnd = sourceManifest().sha256;
  report.sourceUnchanged = report.sourceAtEnd === report.source.sha256;
  save();
  console.log('\nprofile workers offered active(avg) queue(avg) ok/s p50ms p95ms error% 429% CPU% RSSMiB pass');
  for (const stage of report.stages) {
    if (!stage.gateway) continue;
    console.log([stage.profile, stage.workers, stage.concurrency, stage.gateway.activeMean, stage.gateway.pendingMean,
      stage.successRps, round(stage.raw.normal.totalP50), round(stage.raw.normal.totalP95), stage.errorPct, stage.rate429Pct,
      stage.gateway.workerCpuPct, stage.gateway.rssPeakMiB, stage.pass ? 'PASS' : 'FAIL'].join(' '));
  }
  await cleanup(); clearTimeout(watchdog); telemetryLog.end();
  note(`complete: ${out}/report.json; source unchanged=${report.sourceUnchanged}`);
}
main().then(() => process.exit(0)).catch((error) => finishFailure(error.stack || error.message, 2));
