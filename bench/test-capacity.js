'use strict';

// Bounded integration checks against the retained immutable baseline. These are
// correctness/cleanup tests, not capacity measurements or additional app tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const harness = path.join(__dirname, 'capacity.js');
const root = process.env.CAPACITY_TEST_ROOT || '/tmp/duck2api-baseline';
const available = fs.existsSync(path.join(root, 'scripts/stub-upstream.js'));

function remainingOwnedChildren(directory) {
  return fs.readdirSync('/proc').filter((entry) => /^\d+$/.test(entry)).flatMap((pid) => {
    try {
      const args = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
      if (Number(pid) === process.pid || args.includes(harness)) return [];
      const env = fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
      return env.includes(`CAPACITY_RUN_ID=${directory}`) ? [{ pid, args }] : [];
    } catch { return []; }
  });
}
async function invoke(label, options, onOutput = null) {
  const directory = path.join(fs.mkdtempSync(path.join(os.tmpdir(), `duck2api-capacity-test-${label}-`)), 'run');
  const defaults = { root, revision: 'baseline-harness-validation', workers: '1,4', profiles: 'default',
    concurrency: '1', duration: '2', warmup: '0', 'max-seconds': '60', out: directory };
  const args = [harness, ...Object.entries(defaults).flatMap(([name, value]) =>
    options.includes(`--${name}`) ? [] : [`--${name}`, value]), ...options];
  const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (value) => {
    output += value;
    onOutput?.(child, output);
  });
  const timeout = setTimeout(() => child.kill('SIGTERM'), 65000);
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (status) => resolve(status));
  });
  clearTimeout(timeout);
  assert.equal(remainingOwnedChildren(directory).length, 0, `owned gateway children remain after ${label}`);
  return { directory, code, output, report: JSON.parse(fs.readFileSync(path.join(directory, 'report.json'), 'utf8')) };
}

test('CLI explains source isolation and rejects live checkout', () => {
  const help = spawnSync(process.execPath, [harness, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /source root must be isolated/);
  const live = spawnSync(process.execPath, [harness, '--root', path.join(__dirname, '..')], { encoding: 'utf8' });
  assert.notEqual(live.status, 0);
  assert.match(live.stderr, /refusing the live tree/);
});

test('W1/W4 authenticated streaming smoke is semantically audited', { skip: !available, timeout: 60000 }, async () => {
  // This is a correctness smoke, not the 450ms capacity SLO; keep it robust to
  // unrelated host build/browser work while preserving strict semantic checks.
  const result = await invoke('smoke', ['--p95-ms', '10000']);
  assert.equal(result.code, 0, result.output);
  assert.equal(result.report.sourceUnchanged, true);
  assert.equal(result.report.stages.length, 2);
  for (const stage of result.report.stages) {
    assert.equal(stage.pass, true, JSON.stringify(stage));
    assert.equal(stage.databaseAudit.non429Failures, 0);
    assert.equal(stage.databaseAudit.http200WithSemanticError, 0);
    assert.equal(stage.databaseAudit.loggedRequests, stage.raw.requests);
    assert.equal(stage.databaseAudit.loggedSuccesses, stage.raw.normal.ok);
    assert.equal(stage.validatedSuccessRps, stage.successRps);
    assert.equal(stage.gateway.perProcess.filter((row) => row.role === 'worker').length, stage.workers);
    assert.equal(result.report.probes[`${stage.profile}-w${stage.workers}`].containsStubText, true);
  }
});

test('injected upstream errors cannot become HTTP200/DONE success', { skip: !available, timeout: 60000 }, async () => {
  const result = await invoke('upstream-error', ['--workers', '1', '--fail-rate', '1']);
  assert.equal(result.code, 2, result.output);
  assert.match(result.report.failure, /content probe failed/);
  assert.equal(result.report.stages.length, 0);
});

test('whole-run watchdog exits and cleans its gateway groups', { skip: !available, timeout: 30000 }, async () => {
  const result = await invoke('watchdog', ['--workers', '1', '--duration', '30', '--max-seconds', '5']);
  assert.equal(result.code, 3, result.output);
  assert.match(result.report.failure, /safety wall-clock limit 5s/);
});

test('SIGTERM exits and cleans gateway, mock and driver groups', { skip: !available, timeout: 30000 }, async () => {
  let stopped = false;
  const result = await invoke('sigterm', ['--workers', '4', '--duration', '30'], (child, output) => {
    if (!stopped && output.includes('running default-w4')) { stopped = true; child.kill('SIGTERM'); }
  });
  assert.equal(stopped, true, result.output);
  assert.equal(result.code, 143, result.output);
  assert.match(result.report.failure, /interrupted by SIGTERM/);
});
