# Quiet-host optimized rerun — ready-to-run sequence

Run only after the lead confirms that backend/frontend edits and heavy browser /
build tests are complete. Do not stop unrelated host services. This sequence does
not stage/commit/reset anything, does not alter source outside `bench`, and retains
the existing `/tmp/duck2api-baseline`.

## A. Freeze the integrated revision

The lead provides the exact integrated commit. Set `REV` to it (not an uncommitted
working-tree label). The archive destination must be new.

```bash
set -euo pipefail
REPO=/root/Duck2Api/gateway
REV='<lead-provided-full-commit-sha>'
SHORT="$(git -C "$REPO" rev-parse --short=12 "$REV")"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OPT="/tmp/duck2api-optimized-${SHORT}-${STAMP}"
test ! -e "$OPT"
mkdir "$OPT"
git -C "$REPO" archive "$REV" | tar -x -C "$OPT"
ln -s "$REPO/node_modules" "$OPT/node_modules"
printf 'REV=%s\nOPT=%s\nSTAMP=%s\n' "$REV" "$OPT" "$STAMP"
```

Do not infer the source version/defaults from this document: `report.json` records
the full source manifest and actual effective config for every worker/profile.
The proposed optimized source has **global** C/Q/K/proxy budgets; increasing W
must not multiply those. Baseline HEAD used process-local budgets. Both revisions
will use the same mock response, driver, CPU affinity and acceptance thresholds.

## B. Host preflight (read-only)

```bash
node --version
nproc
free -h
uptime
ps -eo pid,ppid,pcpu,pmem,comm --sort=-pcpu
taskset -pc $$
node --check "$REPO/bench/capacity.js"
node --check "$REPO/bench/gateway-preload.cjs"
node --check "$REPO/bench/upstream-adapter.cjs"
```

If heavy browser/test/build workloads remain, ask the lead before launching. No
fixed load-average threshold proves a quiet host (load decays slowly); the report
also captures per-stage host busy%, per-worker CPU% and helper CPU%.

## C. Correctness smoke against the optimized snapshot

```bash
CAPACITY_TEST_ROOT="$OPT" \
  node --test --test-concurrency=1 "$REPO/bench/test-capacity.js"
```

This is short, uses a loose **correctness-only** latency bound, and verifies both
real worker counts, mock text, no hidden SSE error success, persisted accounting,
and watchdog/SIGTERM cleanup. It is not a performance result. The smoke's serial
pre-migration deliberately bypasses the separate fresh-start migration-race check
which must be run by the backend/lead without pre-migration.

## D. Optimized default + tuned ramps (one command)

```bash
node "$REPO/bench/capacity.js" \
  --root "$OPT" --revision "$REV" \
  --workers 1,4 --profiles default,tuned \
  --concurrency 16,32,48,64,96,128,192,256,384 \
  --latency 30 --tokens 16 --slow 10 \
  --chat 256 --queue 1000 --per-key 1000 \
  --duration 30 --warmup 5 \
  --p95-ms 450 --max-error-pct 1 --max-429-pct 1 \
  --timeout-ms 10000 --drain-ms 3000 --pin auto \
  --stop-after-failures 2 --max-seconds 1500 \
  --out "/tmp/duck2api-capacity-optimized-${SHORT}-${STAMP}-ramp"
```

Both profiles use the exact same stream. `default` uses the optimized source's
defaults; `tuned` overrides **only** chat256/Q1000/K1000, leaving image at its source
default. Typical runtime is several minutes; the1500s guard covers the full ramp
even if more stages pass than expected. Each worker/profile gets a fresh temp WAL
database, serially initialized, then shared across that group's real workers.

## E. Matched quiet baseline repeat

Retain the original busy-host results and repeat under a new output directory.
Do not change `/tmp/duck2api-baseline`.

```bash
node "$REPO/bench/capacity.js" \
  --root /tmp/duck2api-baseline \
  --revision 11f4bb439c4e40d63d1c25235b128c939f176f5a \
  --workers 1,4 --profiles default \
  --concurrency 8,12,16,24,32,48,64 \
  --latency 30 --tokens 16 --slow 10 \
  --duration 30 --warmup 5 --p95-ms 450 \
  --max-error-pct 1 --max-429-pct 1 \
  --timeout-ms 10000 --drain-ms 3000 --pin auto \
  --stop-after-failures 2 --max-seconds 600 \
  --out "/tmp/duck2api-capacity-baseline-${STAMP}-default-quiet"

node "$REPO/bench/capacity.js" \
  --root /tmp/duck2api-baseline \
  --revision 11f4bb439c4e40d63d1c25235b128c939f176f5a \
  --workers 1,4 --profiles tuned \
  --concurrency 32,64,96,128,192,256,384 \
  --latency 30 --tokens 16 --slow 10 \
  --chat 256 --queue 1000 --per-key 1000 \
  --duration 30 --warmup 5 --p95-ms 450 \
  --max-error-pct 1 --max-429-pct 1 \
  --timeout-ms 10000 --drain-ms 3000 --pin auto \
  --stop-after-failures 2 --max-seconds 600 \
  --out "/tmp/duck2api-capacity-baseline-${STAMP}-tuned-quiet"
```

The current harness uses Node's normal threadpool size rather than the initial
ramp's forced1; both matched quiet revisions use the same current harness.
Application stream I/O and SQLite here are event-loop / synchronous paths.

## F. Boundary confirmation and duration check

After the ramp, choose the last passing offered point plus the first failing one
for each revision/profile and run **60s** per point with `--warmup 5`. Because W1
and W4 may have different boundaries, run them separately when appropriate.

```bash
# Example ONLY — replace these with actual last-pass/first-fail ramp points.
node "$REPO/bench/capacity.js" \
  --root "$OPT" --revision "$REV" \
  --workers 1,4 --profiles tuned --concurrency 64,96,128 \
  --latency 30 --tokens 16 --slow 10 \
  --chat 256 --queue 1000 --per-key 1000 \
  --duration 60 --warmup 5 --p95-ms 450 \
  --max-error-pct 1 --max-429-pct 1 \
  --timeout-ms 10000 --drain-ms 3000 --pin auto \
  --stop-after-failures 2 --max-seconds 600 \
  --out "/tmp/duck2api-capacity-optimized-${SHORT}-${STAMP}-confirm"
```

Optionally run a separate **5-minute** last-pass point for production-style
sustained evidence; do not call a30s ramp a5-minute validation. Add a longer-stream
workload only as a separate scenario, e.g. `--tokens 32 --slow 30 --latency 100`
and a matching SLO, never mix its req/s into the190ms-stream comparison.

## G. Report checklist

* `sourceUnchanged:true`; exact commit and effective source settings;
* default vs tuned, baseline vs optimized, and correct local/global quota scope;
* offered clients vs **active mean/p95** vs pending queue; peak is sampled and
  reconstructed across asynchronous worker ticks, not an atomic exact maximum;
* validated success req/s, total p50/p95, upstream error/client abort/truncation/
  timeout/429 split and DB `errorCode` (per-key vs full vs timeout vs upstream);
* per-worker and primary CPU%, aggregate RSS, helper CPU%, host busy% and load;
* full-duration DB audit (including HTTP200 SSE semantic failures), source hashes,
  no owned child processes left, and unchanged0.1.0 app version;
* if helpers/host saturate, state **measured lower bound / lab boundary**, not an
  intrinsic four-core gateway maximum or real upstream promise.
