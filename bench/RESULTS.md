# Capacity results — baseline 0.1.0

> **Baseline, not an optimized-code result.** Measured 2027-01-02 UTC against Git
> commit `11f4bb439c4e40d63d1c25235b128c939f176f5a`, archived into
> `/tmp/duck2api-baseline`. The app version remains **0.1.0**. Concurrent edits in
> the live checkout were **not** benchmarked. A quiet, longer confirmation and an
> optimized-source rerun are pending the lead's approval that other workloads are
> idle; the preliminary tuned numbers below are **not an intrinsic app ceiling**.

## 1. Direct answer: one CPU vs four CPUs

Workload: authenticated `POST /v1/chat/completions`, `stream:true`, model
`gpt-6-luna`, one legacy API key, 16 small text chunks, 30 ms mock initial delay
plus 10 ms/chunk (nominal service time **190 ms**), normal-speed clients.
Acceptance: total stream **p95 ≤450 ms**, non-429 errors ≤1%, 429 ≤1%, no missing
Retry-After, no hard stop aborts, no server-side upstream errors/client aborts.

### Default scheduler settings (per worker in this baseline)

| Gateway CPUs / WORKERS | Offered client concurrency | Measured active mean / peak | Pending mean | Successful req/s | Total p50 / p95 ms | Non-429 error / 429 | Serving-worker CPU% | Gateway peak RSS MiB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 CPU / 1 | 8 | **7.76 / 8** | 0 | **38.97** | 200.78 / 217.27 | 0% / 0% | 31.11 | 175.42 |
| 4 CPUs / 4 | 32 | **30.26 / 32** | 1.07 | **133.66** | 225.18 / 292.04 | 0% / 0% | 102.99 total | 883.72 |

**Default active execution quotas are 8 for one worker and 32 for four workers**
on this revision. They are configuration caps, not discovered CPU limits. More
open/waiting HTTP requests do not increase the number of chats executing upstream.

With the 450 ms SLO, the highest **tested passing offered concurrency** was 12
for W=1 (**8 active +3.88 waiting**, 39.35 req/s, p95 394.70 ms), and 32 for W=4
(table above). W=1 offered16 first failed latency (p95 466.12 ms); W=4 offered48
first failed latency (p95 556.14 ms). The true boundary lies between tested points
and varies with load; these are not exact “maximum connections” claims.

### Tuned gateway-side laboratory settings — shared-host limited

Tuned scheduler only: `CHAT_CONCURRENCY=256`, `QUEUE_MAX_GLOBAL=1000`,
`QUEUE_MAX_PER_KEY=1000`; image stays 2. Proxies/captcha are bypassed as below.

| Gateway CPUs / WORKERS | Highest passing offered point tested | Measured active mean / peak | Successful req/s | Total p50 / p95 ms | Errors / 429 | Worker CPU% | Gateway peak RSS MiB | Next failed point |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| 1 CPU / 1 | **64** | **58.05 / 64** | **244.06** | 249.99 / 326.00 | 0% / 0% | 84.92 | 255.79 | offered128, p95 629.83 ms |
| 4 CPUs / 4 | **64** | **57.24 / 68** | **212.58** | 284.07 / 405.22 | 0% / 0% | 133.45 total | 904.03 | offered128, p95 785.29 ms |

**Do not infer “four cores are slower” or “the gateway supports only 64.”** The
host was busy with unrelated browser/build activity; high-load stages reached
93–96% host CPU busy and load average ≈8 on four CPUs. The 4-worker gateway itself
used only ≈1.1–1.3 CPUs there. The generator, mock, protocol adapter, cluster and
other services shared the same machine. These stages locate a **shared-lab SLO
boundary**, not a dedicated four-core gateway ceiling. Even the single-core
gateway result depends on helper/host headroom. A quiet longer repeat is required
before making a tuned production claim.

## 2. Machine, isolation and exact configuration

| Item | Recorded value |
|---|---|
| OS / kernel | Linux x86_64, `6.12.41+deb13-amd64`, KVM VM |
| CPU / `nproc` | 4 visible CPUs, Intel Xeon Platinum 8180 @2.50 GHz; 1 thread/core exposed |
| RAM | 4,111,794,176 bytes (3.83 GiB) total; shared host, swap present |
| Node | `v24.24.0` |
| SQLite | Node built-in `node:sqlite`, WAL, synchronous NORMAL, busy timeout5000 ms |
| Disk | application on `/dev/vda1`; benchmark data in `/tmp` tmpfs, **not production disk I/O** |
| Affinity, W=1 | `taskset -c 0 node --require …/gateway-preload.cjs …/duck-main/server.js` |
| Affinity, W=4 | `taskset -c 0,1,2,3 node --require …/gateway-preload.cjs …/duck-main/server.js` |
| Helper affinity | driver + stub + protocol adapter on CPUs1–3; CPU0 is not reserved from unrelated host processes |
| Source manifest | 79 files, SHA256 `37cd7fff89ae9b589b10f24cab8c9e67260274c1089a7b8a30d09d20364b5ceb`, unchanged at end |

### Scheduler and upstream settings

| Setting | Baseline default profile | Tuned profile |
|---|---:|---:|
| `chat.maxConcurrency` / `CHAT_CONCURRENCY` | 8 **per worker** | 256 **per worker** |
| `image.maxConcurrency` / `IMAGE_CONCURRENCY` | 2 per worker, not exercised | 2 per worker, not exercised |
| `queue.maxGlobal` / `QUEUE_MAX_GLOBAL` | 200 **pending per worker**, not active | 1000 pending per worker |
| `queue.maxPerKey` / `QUEUE_MAX_PER_KEY` | 16 **pending per key per worker** | 1000 |
| `queue.timeoutMs` | 30000 ms | 30000 ms |
| Proxy mode measured | direct client → loopback native-protocol adapter → existing HTTP stub | same |
| `SOCKS_MAX_INFLIGHT` | source default1, **not exercised** | same |
| Source croxy pool size/spare | 4/2, **not exercised** | same |
| Source proxy client pool | 4, **not exercised** | same |
| Database batch flush | 200 ms /50 rows, unchanged | same |

Explicit gateway environment for the ramp (paths/ports are fresh per group):

```dotenv
HOST=127.0.0.1
PORT=<allocated-loopback-port>
API_KEY=sk-capacity-local-only
WORKERS=1 # or 4
DATA_DIR=/tmp/duck2api-capacity-baseline-ramp/<profile>-w<N>-data
DB_FILE=<DATA_DIR>/gateway.db
OUTPUT_DIR=<DATA_DIR>/output
PROXY_ENV_FILE=/nonexistent/capacity.env
LOG_LEVEL=error
NODE_ENV=production
CROXY_WEB=0
CROXY_WEB_PREWARM=0
SOCKS_ENABLED=0
SOCKS_NODES=
READY_REQUIRE_CAPTCHA=0
READY_REQUIRE_UPSTREAM=0
SHUTDOWN_DRAIN_MS=2000
SHUTDOWN_LB_GRACE_MS=0
CAPACITY_ROOT=/tmp/duck2api-baseline
CAPACITY_UPSTREAM=http://127.0.0.1:<adapter-port>
CAPACITY_SAMPLE_MS=250
UV_THREADPOOL_SIZE=1
# Tuned profile adds only:
CHAT_CONCURRENCY=256
QUEUE_MAX_GLOBAL=1000
QUEUE_MAX_PER_KEY=1000
```

The recorded initial ramp used `UV_THREADPOOL_SIZE=1`. The current harness leaves
that variable at Node's normal default; the streaming workload is event-loop/
socket based, but use the archived harness for byte-for-byte initial-ramp setup.
No `.env`, existing DB settings, real SOCKS node, external croxy session, captcha
or actual Duck.ai service was used. The legacy key takes the real authentication
path, including the DB hash lookup, but not DB-key quota consumption/update; a
large multi-key/quota-heavy deployment is a different workload.

## 3. Full raw-number summary

All stages below had **zero non-429 request errors, upstream errors, client
aborts, truncations, timeouts, missing Retry-After, or hard-stop aborts**. Raw
statuses were 200 only except W4/default/offered64: **1236 HTTP200 +509 HTTP429**.

| Profile | W | Offered | Active mean | Active peak | Pending mean | OK count | OK req/s | p50 ms | p95 ms | 429% | Worker CPU% | RSS MiB | SLO |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| default |1|4|3.98|4|0|236|19.42|202.02|216.64|0|19.45|130.80|PASS|
| default |1|8|7.76|8|0|475|38.97|200.78|217.27|0|31.11|175.42|PASS|
| default |1|12|8.00|8|3.88|484|39.35|298.80|394.70|0|26.90|222.92|PASS|
| default |1|16|8.00|8|7.95|480|38.80|400.04|466.12|0|24.24|235.42|FAIL latency|
| default |1|24|8.00|8|15.61|467|36.98|633.75|679.70|0|27.49|240.80|FAIL latency|
| default |4|4|4.10|5|0|236|19.42|202.68|216.32|0|32.11|527.72|PASS|
| default |4|8|7.79|10|0|461|37.82|205.22|227.70|0|59.61|532.35|PASS|
| default |4|12|11.95|14|0|675|55.42|209.49|240.24|0|70.66|587.35|PASS|
| default |4|16|14.31|16|1.36|770|63.01|235.54|337.00|0|69.04|682.97|PASS|
| default |4|24|22.43|25|1.05|1232|100.57|222.56|304.08|0|93.74|740.10|PASS|
| default |4|32|30.26|32|1.07|1632|133.66|225.18|292.04|0|102.99|883.72|PASS|
| default |4|48|31.55|32|12.95|1507|119.32|388.14|556.14|0|95.13|971.22|FAIL latency|
| default |4|64|31.05|32|26.29|1236|97.63|567.46|1055.46|29.169|82.02|1005.60|FAIL latency+429|
| tuned |1|32|29.25|32|0|1354|110.53|268.55|397.55|0|54.41|233.66|PASS|
| tuned |1|64|58.05|64|0|2980|244.06|249.99|326.00|0|84.92|255.79|PASS|
| tuned |1|128|103.05|128|0|3528|286.83|425.80|629.83|0|79.59|275.78|FAIL latency|
| tuned |1|256|174.09|256|0|4924|400.98|597.01|902.46|0|89.23|310.48|FAIL latency|
| tuned |4|32|30.21|34|0|1685|137.78|218.42|282.93|0|116.50|722.80|PASS|
| tuned |4|64|57.24|68|0|2602|212.58|284.07|405.22|0|133.45|904.03|PASS|
| tuned |4|128|93.21|135|0|2961|238.60|501.12|785.29|0|107.14|1034.15|FAIL latency|
| tuned |4|256|180.55|284|0|3957|317.32|710.27|1517.21|0|132.39|1036.66|FAIL latency|

Active aggregate state is reconstructed from independent 250 ms worker samples,
not simultaneous atomic snapshots; brief handoffs can produce a reconstructed
sum above the offered count at low concurrency (e.g. offered4/peak5). Treat peak
as sampled diagnostic state, not an exact hard-bound proof. Active mean is the
sustained-state estimate; configured lane maxima remain the authoritative caps.

### Per-worker CPU at key points

100% means one logical CPU, so four workers can sum to400% on a dedicated host.
RSS above includes the primary and all serving workers, excludes mock/client.

| Profile / point | Worker CPU% by cluster id | Primary CPU% | Driver / stub / adapter CPU% | Host busy% |
|---|---|---:|---|---:|
| default W1/c8 | 1:31.11 | n/a |19.38 /10.88 /21.77|28.48|
| default W4/c32 |1:26.45,2:24.92,3:24.28,4:27.34|0.61|43.50 /14.36 /40.76|77.12|
| default W4/c64 |1:18.73,2:18.15,3:25.10,4:20.04|0.63|42.29 /10.87 /31.98|93.60|
| tuned W1/c64 |1:84.92|n/a|56.22 /19.46 /52.89|77.43|
| tuned W4/c64 |2:35.21,3:29.74,4:32.81,5:35.69|0.62|53.76 /17.61 /47.60|89.39|
| tuned W4/c128 |2:30.53,3:29.14,4:20.83,5:26.64|0.74|49.39 /18.37 /40.79|95.23|

Worker id5 resulted from a fresh-DB startup migration failure/respawn **before**
the tuned group workload. Four workers were alive for the measured stages.

### Why W4/default/offered64 returned 429

Every reject was **`ERR_RATE_LIMITED` = per-key pending limit**, not
`ERR_QUEUE_FULL`, not the lane limit, and not upstream/captcha failure. The
baseline scheduler checks `perKeyPending(key) >=16` **inside each worker**.
Keep-alive connections pin requests to workers; a worker may fill its 16 waiting
slots while another has free space. This explains rejects while aggregate pending
mean was26.29, below the nominal4×16. The chat lane simply queues when its8 active
slots are occupied. All509 rejects had `Retry-After`.

## 4. Capacity model (for the measured baseline)

Let:

* `W` = serving workers; `C` = chat.maxConcurrency per worker; `I` = image quota;
* `Q` = queue.maxGlobal pending cap per worker; `K` = queue.maxPerKey per worker;
* `P` = alive physical proxy exits; `M` = proxy.maxInFlight **per worker**;
* `B_j` = safe sustainable real concurrency on physical proxy/exit j;
* `T` = mean active service time, seconds, including the full upstream stream;
* `λ_cpu(W)` = CPU-limited req/s for this workload and host; memory/socket/file
  descriptor limits can impose an additional bound.

For direct/mock upstream, an approximate useful active upper bound is:

```text
C_active_direct <= min(W*C, λ_cpu(W)*T, memory/socket limits)
throughput      <= min(λ_cpu(W), C_active_direct/T, upstream sustainable req/s)
```

For real SOCKS upstream on **this baseline**, both the scheduler and proxy slot
counters are process-local:

```text
C_configured_slots <= W * min(C, P*M)                 # chat-only, balanced workers
C_physical_exits   <= sum(B_j), j=1..P                 # NOT multiplied by W
C_effective_active <= min(C_configured_slots,
                          C_physical_exits,
                          λ_cpu(W)*T,
                          memory/socket limits)
```

If `M` is meant as a **deployment-wide** safe per-exit allowance, use the safer
operational budget **`P*M`**, not `W*P*M`, or coordinate leases across workers.
The baseline does **not** enforce that global budget: all W workers see the same
proxy nodes and can each allocate M, oversubscribing a real exit. The final
optimized code's proposed global broker changes this; **do not apply the baseline
W multiplier to a globally coordinated revision** without inspecting its scope.

Queues buffer bursts only:

```text
Q_pending_aggregate <= W*Q
Q_one_key_pending  <= W*min(Q,K)                      # ideal distribution only
C_open_accepted    <= C_admitted + Q_pending
```

`Q` does **not** enter the min for active upstream capacity. Larger Q can allow
more open requests but increases waiting time; queue timeout30s bounds waiting,
and key/connection imbalance can reject before the aggregate bound. Scheduler
“active” also includes admitted requests waiting **inside** the upstream/proxy
manager; actual useful upstream work is bounded by proxy/session slots.

For simultaneous images and chat, they share real proxies: total useful upstream
concurrency is bounded by the same proxy budget even though separate lane caps
allow `W*(C+I)` admitted requests. This benchmark did not send images.

### How to scale without pretending queues are capacity

1. **Add healthy independent proxies/exits** when `sum(B_j)` is binding. A new
   worker does not add a new IP or increase Duck.ai's allowance for an existing IP.
2. Raise `proxy.maxInFlight` only after measuring each exit's latency/error/rate
   limits. More parallel requests on one exit can trigger risk control; the
   configured `proxy.clientPoolSize` affects session sharing, not extra exit IPs.
3. Raise `chat.maxConcurrency` enough to use available upstream slots, with SLO
   and memory headroom. Raising from8 to256 enabled more direct/mock concurrency
   here, but256 is not a production recommendation.
4. Add workers/CPU only when worker event-loop CPU is a bottleneck; global
   scheduler/proxy leases are needed to keep upstream limits honest. On a global
   broker revision, W scales CPU capacity, not the global C/Q/M budgets.
5. Tune Q/K for tolerated burst waiting, not req/s. Size for latency with Little's
   Law: roughly **concurrency ≈ req/s × mean request duration**. At 8 useful active
   slots, a real20s response gives about0.4req/s;32 slots about1.6req/s, before
   upstream failures. Those are illustrative bounds, **not measured Duck.ai QPS**.

## 5. Reproduce and inspect evidence

The repository path is `/root/Duck2Api/gateway` (not its parent). Archive once:

```bash
BASE=/tmp/duck2api-baseline
REV=11f4bb439c4e40d63d1c25235b128c939f176f5a
test ! -e "$BASE" && mkdir "$BASE"
git -C /root/Duck2Api/gateway archive "$REV" | tar -x -C "$BASE"
ln -s /root/Duck2Api/gateway/node_modules "$BASE/node_modules"
```

The first ramp command (archived harness retained with results):

```bash
node /root/Duck2Api/gateway/bench/capacity.js \
  --root /tmp/duck2api-baseline \
  --revision 11f4bb439c4e40d63d1c25235b128c939f176f5a \
  --workers 1,4 --profiles default,tuned \
  --duration 12 --warmup 3 \
  --out /tmp/duck2api-capacity-baseline-ramp \
  --max-seconds 1200 --stop-after-failures 2
```

Defaults in that harness: latency30ms/tokens16/slow10ms, SLO450ms, timeout10000ms,
drain3000ms; ramps default4,8,12,16,24,32,… and tuned32,64,128,256,…, stopping
after two consecutive failures. Duration is a launch window; req/s uses actual
wall time including natural drain. Each group first warms3s.

Portable raw summaries are also retained in this repo under
`bench/raw/baseline-ramp.json`, `bench/raw/baseline-database-audit.json` and
`bench/raw/baseline-harness-sha256.json`; they preserve the numbers and source /
initial-harness hashes independently of `/tmp` lifetime.

Full evidence retained under `/tmp/duck2api-capacity-baseline-ramp`:

* `report.json`: machine, exact args, raw driver results and per-worker summaries;
* `telemetry.jsonl`: all per-process CPU/RSS/active/pending/error samples;
* per-stage original driver JSON + stdout/stderr logs;
* `database-audit-exact.json`: all21 stage counts match the persisted request log
  **exactly** (status200 successes plus 429 rejects). No SSE-embedded non-429 errors
  are hidden in the success numbers;
* `tuned-w4.log`: initial migration-race evidence;
* `harness/`: exact initial-ramp harness source before subsequent hardening.

The current harness additionally records the full effective config/environment,
pre-initializes fresh DB serially, audits every full stage's persisted semantic
result after flush, and computes `validatedSuccessRps`. It was smoke-checked for
W1/W4 in `/tmp/duck2api-capacity-audit-smoke` (2s; not capacity evidence).

For a quiet confirmation, choose a new output directory and use a longer run,
e.g. `--duration 60 --warmup 5 --concurrency 32,64,96,128` with `--profiles tuned`.
Run default boundaries separately. The lead will supply the optimized source
snapshot for a later comparison; never point the harness at a live edited tree.
`bench/QUIET-RERUN.md` contains the prepared integrated-SHA archive, host preflight,
correctness smoke, optimized/default+tuned ramp, matched quiet baseline and
boundary-confirmation command sequence.

## 6. Caveats and separate findings

* **Short exploratory stages:**12s is enough to observe caps and a boundary, not
  a5-minute production validation or memory soak. Latencies include cold client
  connection setup; RSS accumulates across stages within each worker/profile
  group, so it is not an isolated per-stage memory footprint. A high-water RSS
  result does not prove a leak or a stable long-term plateau.
* **Shared-host interference:** visibly increased during the ramp; do not compare
  adjacent rows as perfectly controlled CPU-scaling experiments. Helper CPU is
  reported to make this limitation visible.
* **No real external upstream:** direct/mock isolates gateway-side scheduling,
  client HTTP/SSE processing and accounting. It does not measure SOCKS bandwidth,
  sessions, captcha, PoW, upstream rate limits or reliability. Real-world capacity
  is the min of gateway-side and upstream-side budgets.
* **Streaming correctness:** the reused driver counts HTTP200+[DONE]; production
  may send an SSE error followed by DONE. The harness guards this with server
  counters/content probes and exact read-only DB audit, not HTTP status alone.
* **Baseline startup race:** simultaneous W4 migrations on a fresh DB caused
  `UNIQUE constraint failed: schema_migrations.version`; worker respawn recovered
  before the measured workload. Reported to the backend engineer. Serial
  pre-migration in the hardened harness avoids contaminating steady-state tests;
  it is not an app fix, and optimized fresh startup must be tested separately.
* **Environment noise:** a few unrelated GET `/?v=1` probes appeared in logs;
  they were not benchmark POST traffic or request-log chat failures.
* **Cleanup:** smoke/ramp children were terminated and exact command-argument
  checks found no benchmark server/stub/adapter processes left. All baseline and
  raw-result directories remain intact; no Git changes were staged or committed.
