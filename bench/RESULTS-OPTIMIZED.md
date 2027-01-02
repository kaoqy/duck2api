# Optimized gateway capacity — c8aee6c (0.1.0)

> Final. Measured 2027-01-02 UTC against the integrated commit
> `c8aee6c6de6dd08e29681154a3de920ad9307a33`, archived into
> `/tmp/duck2api-optimized-c8aee6c` (never the live checkout). App version **0.1.0**.
> Baseline comparison: [`RESULTS.md`](./RESULTS.md) (commit `11f4bb4`).

## 1. Answer in one paragraph

With the new **instance-global** scheduler the gateway accepts up to
**C=64 concurrent chat streams by default** on **one or four workers alike** (the
cap is no longer multiplied by WORKERS). On this shared 4-CPU host, default
settings measured **63.3 active streams / 264 req/s / p95 444 ms** on one pinned
CPU (190 ms mock streams), with the latency SLO breaking at offered 128. Four
workers reached the same 64-stream cap but only **53.3 active / 212 req/s** with
the SLO intact because the benchmark helpers shared the same four CPUs
(host busy 81–87 %). Raising the chat cap to 256 (tuned profile) moved the
one-CPU boundary to **~75 active / 283 req/s (p95 456 ms, just over SLO)** and the
four-worker boundary to **75.8 active / 310 req/s (p95 416 ms)**, i.e. the
gateway was **CPU-bound, not cap-bound**, past that point.

In a real SOCKS deployment the effective bound is still
`min(C, alive proxies × proxy.maxInFlight)`; with the current ~49 alive nodes and
`M=1`, that is **~49 simultaneous upstream requests**, regardless of C=64.

## 2. Workload and acceptance

Same gateway-side lab workload as the baseline: authenticated streaming
`POST /v1/chat/completions` (model `gpt-6-luna`, one legacy key) through the
production gateway and DuckAIClient to a loopback protocol adapter around the
unmodified `scripts/stub-upstream.js` (30 ms initial delay, 16 chunks at 10 ms →
nominal 190 ms stream). No real SOCKS, croxy, captcha or Duck.ai server is used.
This measures **gateway-side capacity**, not external upstream capacity.

Acceptance: total-stream p95 ≤ 450 ms; non-429 errors ≤ 1 %; 429 ≤ 1 %; no
truncated streams, timeouts, missing Retry-After or hard-stop aborts; every stage
audited in SQLite (`allHttpRequestsLogged`, `http200WithSemanticError`,
`non429Failures`). Ramp stages 30 s, 5 s warmup, telemetry excluding first 1 s and
drain.

Host: 4 visible Intel Xeon Platinum 8180 @2.50 GHz (KVM), 3.83 GiB RAM, Node
v24.24.0. W1 gateway pinned CPU0; W4 gateway pinned CPUs0–3; driver/stub/adapter
on CPUs1–3. Preflight load average 0.62/1.62/2.59; per-group host busy 67–87 %,
so multi-worker numbers are shared-host lower bounds, not intrinsic ceilings.

## 3. Optimized results — default profile (C=64, I=8, Q=1000, K=100, M=1)

### WORKERS=1 (single core)

| Offered | Active mean | Pending mean | Req/s | p50 / p95 ms | Errors / 429 | Worker CPU | RSS MiB | Result |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 16 | 15.59 | 0.00 | 77.17 | 203 / 227 | 0 % / 0 % | 46.9 % | 257 | PASS |
| 32 | 30.46 | 0.00 | 145.66 | 212 / 251 | 0 % / 0 % | 66.1 % | 329 | PASS |
| 48 | 43.83 | 0.00 | 185.79 | 240 / 358 | 0 % / 0 % | 86.5 % | 407 | PASS |
| 64 | 55.25 | 0.00 | 239.60 | 244 / 352 | 0 % / 0 % | 86.0 % | 511 | PASS |
| 96 | **63.32** | 23.76 | **263.67** | 344 / **444** | 0 % / 0 % | 91.7 % | 617 | PASS (boundary) |
| 128 | 64.00 | 57.24 | 269.77 | 442 / 516 | 0 % / 0 % | 91.4 % | 734 | FAIL latency |
| 192 | 64.00 | 81.50 | 236.32 | 694 / 935 | 0 % / 48.3 % | 87.3 % | 878 | FAIL latency + per-key 429 |

### WORKERS=4 (four cores, shared with benchmark helpers)

| Offered | Active mean | Pending mean | Req/s | p50 / p95 ms | Errors / 429 | Worker CPU (sum) | RSS MiB | Result |
|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 16 | 15.15 | 0.38 | 62.29 | 236 / 368 | 0 % / 0 % | 70.7 % | 598 | PASS |
| 32 | 27.75 | 0.63 | 104.50 | 272 / 478 | 0 % / 0 % | 90.3 % | 795 | FAIL latency (noisy host) |
| 48 | 40.77 | 0.96 | 163.34 | 278 / 417 | 0 % / 0 % | 112.3 % | 931 | PASS |
| 64 | **53.28** | 1.48 | **212.03** | 291 / **387** | 0 % / 0 % | 130.9 % | 1060 | PASS (boundary) |
| 96 | 60.37 | 21.78 | 226.85 | 400 / 580 | 0 % / 0 % | 133.7 % | 1194 | FAIL latency |
| 128 | 58.85 | 45.81 | 234.77 | 500 / 785 | 0 % / 0 % | 126.7 % | 1313 | FAIL latency |

Worker CPU is the sum of the four workers (400 % = all four cores). Host busy
during this group was 81–87 %, with the driver, stub and adapter on the same
CPUs, so this group is **not** a dedicated four-core ceiling.

## 4. Optimized results — tuned profile (C=256, Q=1000, K=1000; same stream)

### WORKERS=1

| Offered | Active mean | Req/s | p50 / p95 ms | Errors / 429 | Worker CPU | RSS MiB | Result |
|---:|---:|---:|---:|---:|---:|---:|---|
| 16 | 15.78 | 76.95 | 204 / 228 | 0 % / 0 % | 49.8 % | 263 | PASS |
| 32 | 30.70 | 142.32 | 215 / 266 | 0 % / 0 % | 66.0 % | 336 | PASS |
| 48 | 44.15 | 195.36 | 229 / 316 | 0 % / 0 % | 83.2 % | 416 | PASS |
| 64 | **53.27** | 213.13 | 269 / **433** | 0 % / 0 % | 79.2 % | 524 | PASS |
| 96 | 75.42 | **283.40** | 316 / 456 | 0 % / 0 % | 89.1 % | 619 | FAIL latency (1 ms over SLO) |
| 128 | 91.95 | 272.75 | 434 / 659 | 0 % / 0 % | 80.5 % | 748 | FAIL latency |

### WORKERS=4

| Offered | Active mean | Req/s | p50 / p95 ms | Errors / 429 | Worker CPU (sum) | RSS MiB | Result |
|---:|---:|---:|---:|---:|---:|---:|---|
| 16 | 15.16 | 69.44 | 222 / 276 | 0 % / 0 % | 85.2 % | 753 | PASS |
| 32 | 30.62 | 144.48 | 215 / 257 | 0 % / 0 % | 103.8 % | 1010 | PASS |
| 48 | 41.48 | 174.70 | 259 / 374 | 0 % / 0 % | 106.8 % | 1191 | PASS |
| 64 | 54.28 | 236.09 | 261 / 346 | 0 % / 0 % | 121.5 % | 1346 | PASS |
| 96 | **75.81** | **309.88** | 296 / **416** | 0 % / 0 % | 137.7 % | 1476 | PASS (boundary) |
| 128 | 89.81 | 335.17 | 331 / 604 | 0 % / 0 % | 134.4 % | 1583 | FAIL latency |
| 192 | 117.90 | 384.62 | 464 / 772 | 0 % / 0 % | 145.1 % | 1739 | FAIL latency |

## 5. Comparison with baseline `11f4bb4`

| Scenario | Baseline active / req/s / p95 | Optimized active / req/s / p95 | Change |
|---|---|---|---|
| Default, 1 core, highest passing offered | 8 active (cap) / 39.4 / 395 ms @ offered 12 | **63.3 / 263.7 / 444 ms @ offered 96** | cap 8 → 64 global; ~6.7× req/s |
| Default, 4 cores, highest passing offered | 30.3 / 133.7 / 292 ms @ offered 32 | **53.3 / 212.0 / 387 ms @ offered 64** | same 64 cap, shared-host limited |
| Tuned, 1 core, highest passing | 58.1 / 244.1 / 326 ms @ offered 64 | 53.3–75.4 / 213–283 / 433–456 ms | CPU-bound on this host |
| Tuned, 4 cores, highest passing | 57.2 / 212.6 / 405 ms @ offered 64 | **75.8 / 309.9 / 416 ms @ offered 96** | ~1.5× req/s, ~1.3× active |
| Default W4 offered 64 | 29.2 % per-key 429 | 0 % errors/429 (64 cap global, K=100) | fixed per-key imbalance |

Baseline numbers are from the original (busier-host) ramp in `RESULTS.md`; the
optimized run used the same workload, driver, affinity and SLO. Host load differed
between runs, so treat the ratios as indicative, not exact.

## 6. Capacity model (optimized)

Let W = serving workers, C = global chat cap, I = global image cap, Q = global
pending cap, K = global per-key pending cap, P = healthy physical proxy exits,
M = global per-exit maxInFlight, T = mean full active service time,
λ_cpu(W) = CPU-bound throughput for this workload/host, B_external = real
sustainable external budget.

```text
Chat-only useful active concurrency <= min(C, U_mode, B_external, λ_cpu(W)*T, memory/socket limits)

U_mode = P*M          when at least one SOCKS exit is alive
       = pool.size    no SOCKS, real Croxy webpage fallback
       = C+I          explicit direct/no-webpage mode (this mock)

Total chat+image upstream concurrency <= min(C+I, U_mode, B_external, CPU/memory)
Pending <= Q   (all keys),  pending for one key <= min(Q, K)
Throughput <= min(λ_cpu(W), useful-active / T, external sustainable req/s)
```

**No W multiplier on C/Q/K/P×M.** W1 uses the same broker in-process; W>1 has one
primary-owned scheduler/resource broker. Workers add CPU headroom, not extra proxy
IPs or quota. Queues absorb bursts and do not raise execution capacity.

Practical guidance:

- **Gateway cap binding?** Raise `chat.maxConcurrency` (currently 64) — measured
  CPU-bound around 64–92 active on one core for this 190 ms stream.
- **Upstream bound?** Add independent healthy exits (each adds M=1 slot), or raise
  `proxy.maxInFlight` only after measuring a single exit's sustainable rate.
- **CPU bound?** Add `WORKERS` (or `WORKERS=auto`) on a dedicated host; on this
  shared host the helpers competed for the same cores.
- Real streams (e.g. 20 s) yield far fewer req/s at the same concurrency:
  `concurrency ≈ req/s × mean response time`.

## 7. Audit and reproduction

Every optimized stage passed the SQLite audit: `allHttpRequestsLogged=true`,
`non429Failures=0`, `http200WithSemanticError=0`. Correctness smoke against the
isolated optimized snapshot passed 5/5 (live-tree refusal, W1/W4 stream + DB
accounting, injected upstream errors, watchdog and SIGTERM cleanup).

Raw reports (portable, same data as the `/tmp` run directories):

- `bench/raw/optimized-default-w1-ramp.json`
- `bench/raw/optimized-default-w4-ramp.json`
- `bench/raw/optimized-tuned-w1-ramp.json`
- `bench/raw/optimized-tuned-w4-ramp.json`

Reproduce one group:

```bash
node bench/capacity.js \
  --root /tmp/duck2api-optimized-c8aee6c \
  --revision c8aee6c6de6dd08e29681154a3de920ad9307a33 \
  --workers 1 --profiles default \
  --concurrency 16,32,48,64,96,128,192,256,384 \
  --latency 30 --tokens 16 --slow 10 \
  --chat 256 --queue 1000 --per-key 1000 \
  --duration 30 --warmup 5 \
  --p95-ms 450 --max-error-pct 1 --max-429-pct 1 \
  --timeout-ms 10000 --drain-ms 3000 --pin auto \
  --stop-after-failures 2 --max-seconds 1500 \
  --out /tmp/duck2api-capacity-optimized-ramp
```

See `README.md` for harness options and `QUIET-RERUN.md` for the matched baseline
repeat commands.
