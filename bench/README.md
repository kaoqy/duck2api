# Reproducible gateway capacity benchmark

This directory adds **no production feature and changes no application version**.
It measures the real gateway against an isolated source tree and a deterministic
loopback HTTP upstream. The gateway's production server, Node cluster, API-key
authentication, scheduler, DuckAIClient SSE parser, SSE writer, metrics and SQLite
request accounting stay in the request path.

## 1. Freeze the source first

Never point the harness at the working tree while other agents/developers edit it.
The harness refuses its own live parent directory. For a clean Git revision:

```bash
REV=11f4bb439c4e40d63d1c25235b128c939f176f5a
BASE=/tmp/duck2api-baseline
test ! -e "$BASE" && mkdir "$BASE"
git -C /root/Duck2Api/gateway archive "$REV" | tar -x -C "$BASE"
ln -s /root/Duck2Api/gateway/node_modules "$BASE/node_modules"
```

If the dependency tree changes, install dependencies in the isolated copy rather
than sharing them. The recorded source manifest covers every application source
file, the two reused load-test scripts and the package/lock files. It is checked
again after the run. A revision label is metadata, not automatic Git verification.
The baseline directory is intentionally retained until the lead approves removal.

To test uncommitted optimized code, have its owner finish edits first, then copy
that stable tree to a **different** directory under `/tmp` and use `--root` and a
clear `--revision` label. Do not overwrite the retained baseline.

## 2. Run a ramp

```bash
node /root/Duck2Api/gateway/bench/capacity.js \
  --root /tmp/duck2api-baseline \
  --revision 11f4bb439c4e40d63d1c25235b128c939f176f5a \
  --workers 1,4 --profiles default,tuned \
  --latency 30 --tokens 16 --slow 10 \
  --duration 15 --warmup 3 \
  --p95-ms 450 --max-error-pct 1 --max-429-pct 1 \
  --out /tmp/duck2api-capacity-example --max-seconds 1800
```

Choose a **new output directory** for each run; existing outputs are not replaced.
For a focused confirmation at a discovered boundary:

```bash
node /root/Duck2Api/gateway/bench/capacity.js \
  --root /tmp/duck2api-baseline --revision 11f4bb4 \
  --workers 1,4 --profiles tuned --concurrency 64,96,128 \
  --duration 60 --warmup 5 \
  --out /tmp/duck2api-capacity-confirm --max-seconds 600
```

Use `--help` for all parameters. Important controls:

| Option | Meaning |
|---|---|
| `--workers 1,4` | Real `WORKERS` values; 4 means a cluster primary plus 4 serving workers |
| `--profiles default,tuned` | `default` uses the selected source defaults (baseline: chat8/image2/pending global200/key16). `tuned` overrides chat256/pending global1000/key1000; image stays the source default |
| `--chat`, `--queue`, `--per-key` | Override the tuned profile, **not** the default profile |
| `--concurrency` | Comma-separated offered client concurrency; default ramps are profile-aware |
| `--latency`, `--tokens`, `--slow` | Existing stub parameters; nominal stream time is latency + tokens × slow |
| `--fail-rate` | Inject stub failures to check correctness detection; production capacity runs use0 |
| `--p95-ms`, `--max-error-pct`, `--max-429-pct` | Explicit acceptance thresholds; no universal “maximum concurrency” without a workload and SLO |
| `--pin auto` | Default: gateway W=1 gets CPU 0; W=4 gets CPUs 0–3. Driver/stub/adapter use CPUs 1–3 when available |
| `--pin off` | Do not restrict CPU affinity |
| `--stop-after-failures 2` | End a ramp after this many consecutive failing stages |
| `--timeout-ms`, `--drain-ms`, `--max-seconds` | Request, stage-drain and whole-run safety bounds |
| `--control-only` | Measure the existing stub directly to detect driver/stub saturation; not a gateway capacity result |

Pinning gives a genuine one-CPU affinity bound for the single-worker gateway, but
does not reserve those CPUs from other host workloads. On a four-CPU machine the
four-worker gateway, driver and upstream still share CPU and RAM. For a production
ceiling, put the driver and mock on separate hosts and repeat on a quiet machine.

## 3. What is reused and what is mocked

* `capacity.js` launches the **unmodified formal driver** in
  `scripts/loadtest.js`; it retains that driver's request loops, percentiles,
  timeout/drain behavior, HTTP status counts and `[DONE]` truncation checks.
* The **unmodified** `scripts/stub-upstream.js` supplies configurable first-byte
  delay, token pacing and SSE responses over local HTTP.
* `upstream-adapter.cjs` maps its OpenAI SSE into the native Duck.ai SSE shape
  expected by the production DuckAIClient. Local bootstrap/status responses
  require no challenge or captcha; no protected site is contacted.
* `gateway-preload.cjs` redirects the production DuckAIClient constructor to that
  loopback endpoint and disables its external proxy dispatcher. It does **not**
  replace `chat()`, the scheduler or any streaming logic.
* The preload observes each real scheduler instance and sends small 250 ms
  telemetry messages through IPC. In cluster mode the primary forwards worker
  samples. The harness never multiplies a randomly load-balanced `/metrics`
  response by the number of workers.

The direct/mock profile explicitly uses `CROXY_WEB=0`, `CROXY_WEB_PREWARM=0`,
`SOCKS_ENABLED=0`, no SOCKS nodes, a fresh local SQLite database per worker/profile
group, `READY_REQUIRE_CAPTCHA=0`, `READY_REQUIRE_UPSTREAM=0`, `LOG_LEVEL=error`,
and `NODE_ENV=production`. Application config comes from
the chosen source tree with no `.env` and no existing DB overrides. Chat/image
limits and queue settings not listed as tuned use that source tree's defaults.
The effective config and full explicit benchmark environment are recorded per
profile. A serial database initialization precedes serving-worker startup to avoid
the baseline's fresh-DB migration race; the actual workload then shares one WAL
database across its workers. This workaround is test-fixture setup, not an app fix.

This is a **gateway-side laboratory workload**, not a measured SOCKS capacity,
Duck.ai service limit, captcha throughput, image-generation capacity or guarantee
that a real 20-second chat will achieve the same req/s.

## 4. Read the output correctly

Each stage records:

* offered concurrency, successful completed requests/second, total-stream p50/p95,
  TTFB p50/p95, status counts, 429 rate and non-429 error rate;
* mean/p95/peak **active admitted requests**, separate mean/peak **pending queue**;
* CPU% per serving worker (100% = one CPU), primary CPU%, total gateway RSS
  (primary + workers), driver/stub/adapter CPU/RSS, host CPU busy% and load average;
* raw reused-driver JSON, stdout/stderr logs, source hashes and exact command/config;
* server-side upstream error and client-abort counters. This matters because a
  production streaming error may be returned inside an HTTP 200 SSE response
  followed by `[DONE]`; HTTP status alone would count it as successful. A content
  probe also verifies that the expected mock text is actually relayed.
  After each worker/profile group stops and flushes, a read-only SQLite audit
  checks **all** logged stage requests for non-429 errors, including startup and
  drain requests outside the steady telemetry window.

`successRps` uses the driver's **actual wall time including natural drain**, not
only the configured launch window; this is conservative. Latencies include the
initial connection ramp. Gateway state/CPU/RSS are measured from one second after
the driver is launched to the end of its launch window, excluding natural drain.
The mean active sample count, rather than client concurrency, is the sustained
active-concurrency result. IPC sampling can miss short spikes; at short stream
durations it approximates time-weighted sustained state, not a hard limit proof.

`PASS` requires the explicit latency/error/429 thresholds, no missing Retry-After,
no requests hard-aborted at test end, valid worker telemetry, and zero observed
server-side upstream errors/client aborts. 429s remain a normal overload
protection response, but count against a usable-capacity SLO.

Queue limits are **not active capacity**. A gateway may keep 8 running and 16
waiting without errors, but that does not mean it executes 24 chats concurrently.
The first higher-latency point, first 429 point and maximum passing offered load
are all useful and should be reported separately.

Files in each output directory:

* `report.json`: full machine/source/config metadata and all summarized/raw stages;
* `<profile>-w<N>-c<C>.json`: original load-driver result per stage;
* `telemetry.jsonl`: per-process time series;
* logs plus fresh temporary SQLite data directories (retained for diagnosis).

## 5. Safety and validation

All listeners bind to `127.0.0.1`; the benchmark key is local-only and not a
production secret. Each child starts in its own process group. Normal completion,
SIGINT, SIGTERM, startup/driver error and the whole-run watchdog terminate all
owned groups, escalating to SIGKILL after a bounded grace period. No unrelated
processes are stopped and no existing baseline/output directory is deleted.

Quick validation:

```bash
node --check /root/Duck2Api/gateway/bench/capacity.js
node --check /root/Duck2Api/gateway/bench/gateway-preload.cjs
node --check /root/Duck2Api/gateway/bench/upstream-adapter.cjs
node --test --test-concurrency=1 /root/Duck2Api/gateway/bench/test-capacity.js
node /root/Duck2Api/gateway/bench/capacity.js \
  --root /tmp/duck2api-baseline --revision 11f4bb4 \
  --workers 1,4 --profiles default --concurrency 4 \
  --duration 2 --warmup 1 --out /tmp/duck2api-capacity-smoke --max-seconds 90
```

The integration tests cover refusal of a live tree, authenticated W1/W4 streams
with exact persisted accounting, injected upstream errors, watchdog expiry and
SIGTERM cleanup. They use only small/short workloads against the isolated root
(`CAPACITY_TEST_ROOT` can override it), not a sustained capacity test. Every owned
child is tagged with a unique run id for cleanup verification.

Baseline (`11f4bb4`) numbers and model are in `RESULTS.md`; the optimized
(`c8aee6c`) numbers and model are in `RESULTS-OPTIMIZED.md`. The exact staged
quiet-host / integrated-source command sequence is in `QUIET-RERUN.md`.
