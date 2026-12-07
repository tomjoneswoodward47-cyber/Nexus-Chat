# Sync Performance Test Isolation

**Review date:** 2026-12-07
**Scope:** `tests/syncPerformance.test.mjs` — shared-state removal, global-shim
teardown, per-case reset, and reliable performance assertions

## Background

`tests/syncPerformance.test.mjs` exercises the batched chat-sync path in
`src/lib/persistence.js` (`applyChatSyncBatch`, `appendMessages`). That module is
browser code: it reads/writes `window.localStorage` and announces updates by
dispatching `window` events. The suite therefore has to stand in fakes for those
globals and assert both correctness and a performance budget (a full sync tick
must finish inside 500 ms).

The original file worked when run on its own but was not isolated, which made it
unreliable in a shared/parallel run and left global state behind.

## Problems found

1. **Global leak.** `globalThis.localStorage`, `globalThis.window`, and
   `globalThis.CustomEvent` were installed at *import time* and never removed.
   The file permanently replaced process globals with no teardown, so a sibling
   test in the same process could observe the fakes.
2. **Shared mutable state, partially reset.** `store`, `events`, and `writeCount`
   were module-level. `seedStorage` cleared `store`/`events` as a side effect, but
   nothing reset them between cases, and `writeCount` was **never** reset — so the
   write-count assertions depended on execution order.
3. **Brittle performance assertion.** The budget was checked against a single
   wall-clock sample (or the worst of a few) with no JIT warm-up. Under parallel
   suite load a lone sample is dominated by scheduler preemption/GC, producing the
   observed flake `worst sync tick took 1195.9 ms, budget is 500 ms` even though
   the same code reliably runs in ~150 ms.

## Changes made

All changes are confined to `tests/syncPerformance.test.mjs`.

- **Setup in `before`, teardown in `after`.** The fakes are installed in `before`
  (and the module under test is imported *after* them, once), and `after` restores
  the process exactly — deleting any global that was originally `undefined`. No
  global state survives the file.
- **`beforeEach` resets every shared value.** Each case starts from an empty
  `store`, an empty `events` log, and a zeroed `writeCount`. `seedStorage` no
  longer mutates shared state as a side effect; it only seeds the key under test.
- **Order-independent assertions.** Write counts are measured as a delta from the
  per-case reset, so each case can run first, last, alone, or in any order.
- **Warm-up + multi-sample timing.** `timeSync` warms the JIT, takes several
  samples, and the assertion checks the **fastest** sample while the failure
  message still reports median and slowest for diagnosis. A genuine algorithmic
  regression lifts every sample, so the fastest sample still catches it, while
  transient contention no longer fails the build.

## Automated validation

| Check | Result |
| --- | --- |
| Isolated `tests/syncPerformance.test.mjs`, run 5× back-to-back | 4/4 passed each run, exit 0 |
| Random order (`--test-randomize`), seeds 1 / 7 / 42 / 1337 / 9999 | 4/4 passed each seed, exit 0 |
| Single case via `--test-name-pattern` (each of the 4) | 1/1 passed, exit 0 |
| Full suite, default order | 736/736 passed, 0 failed, exit 0 |
| ESLint + `check-project-rules.mjs` | Clean; all four AGENTS.md rules hold |

## Performance assertion accuracy

The 500 ms budget is unchanged; only how it is sampled changed. Independent
measurement of the same workloads (60 chats × 200 history + 500 new; and 40 chats
× 400 history, growing) gives:

| Workload | Fastest | Median | Slowest |
| --- | --- | --- | --- |
| case 1 (60 chats × 200, +500) | 149.2 ms | 219.0 ms | 285.5 ms |
| case 4 (40 chats × 400, growing) | 148.3 ms | 202.0 ms | 276.2 ms |

The fastest sample sits at roughly 30% of budget, so the assertion has real
headroom while remaining sensitive: any change that pushes a clean run past
500 ms — roughly a 3× regression — still fails the test.

## Notes / out of scope

- `node --test tests` (a bare directory) is not how this project runs its suite;
  on this environment Node treats the directory as a module entry point and exits
  non-zero with `Cannot find module ...\tests`. Use explicit files
  (`npm run test:perf`) or a glob (`node --test "tests/*.test.mjs"`). The earlier
  "full suite fails" signal was this invocation error, not a failing test.
- Running the *entire* suite in random order surfaces pre-existing isolation
  issues in **other** files (`tests/e2ee.test.mjs` and
  `tests/resendEmailApi.test.mjs`); no `syncPerformance` case fails. Fixing those
  is outside this task's scope and is tracked separately.

## Reproduction

```sh
# isolation
node --test tests/syncPerformance.test.mjs

# random order
node --test --test-randomize --test-random-seed=42 tests/syncPerformance.test.mjs

# single case
node --test --test-name-pattern=appendMessages tests/syncPerformance.test.mjs

# full suite (explicit files, as the project does)
node --test tests/*.test.mjs
```
