# TITAN release gates

This repository is a read-only market monitor. Passing transport checks does not certify a predictive model and does not authorize trading.

## Verified in the current branch

- [x] Fixed ten-symbol OTC allowlist is enforced by the Worker and frontend.
- [x] Direct XGlobal WebSocket diagnostics: DNS, TLS, matching subscription ACK, and fresh first tick.
- [x] Latest direct XGlobal probe on HEAD `d6fa9109833c6ea425d3bc00143eeb98e2494261` confirmed matching ACK and fresh first tick for all ten allowlisted symbols (10/10 jobs; run 49593160738).
- [x] Worker/frontend/helper syntax and Wrangler dry-run passed; all 5 deterministic candle-clock tests passed for M1, M5, M15, M30, and H1 on current HEAD (run 49593160831).
- [x] Browser E2E passed on current HEAD: matching ACK/tick, asset switching, reconnect history retention, M1 close boundary, mobile no-overflow, fail-closed ACK timeout, branch-local candle helper, and zero page/console errors (run 49593161137).
- [x] Candle state is based on elapsed wall-clock interval, not merely the arrival of a later bucket; close-boundary logic is isolated and unit-tested for all five supported intervals.
- [x] In-memory ticks/candles for the selected asset are preserved across transient reconnects; changing the asset clears the prior asset buffer. This remains session-only and is not durable storage.
- [x] Added a strict offline evaluator for real, non-synthetic, XGlobal-only OOS PAPER records, including Wilson bounds, Bonferroni family-wise adjustment across the complete locked preregistered asset/timeframe/model hypothesis family, Brier, ECE, payout-adjusted return, drawdown, and per-group reporting. It cannot certify; preregistration and independent review remain mandatory.
- [x] Latest runtime/CI revision `1a474be1f226141e67a026f1cb404974d28b6da1`: Wrangler/syntax/statistics/schema checks passed (run 49599580029); direct XGlobal WSS diagnostic passed (49599580050); all ten authorized assets returned matching ACK plus fresh first tick (10/10, run 49599580048). The E2E run for this exact commit was superseded during concurrency-control rollout; the same Worker/frontend source passed browser E2E on `1a4448517100d798ba9339427c64e6c72fd2fc91` (run 49599389579) and on `158751f9921d307765a08c9c1cff4e1439de7c2a` (run 49599229335). The latest concurrency-config E2E run `49599739240` is running.
- [x] Current branch HEAD `5d02a789016f0cb627bd7c1e3c5c541d73cc7e09`: Node 24 bridge validation passed (run 49601019205), including 5/5 candle-clock tests, 7/7 statistical tests, replay/evaluator syntax, Wrangler dry-run, and SQLite schema validation. The direct XGlobal WSS diagnostic passed (49601019302), the authorized universe probe passed for 10/10 assets (49601019846), and the full Preview/browser E2E passed (49601019348).
- [x] Drafted an isolated SQLite/D1-compatible PAPER schema with immutable append-only triggers, provenance checks, preregistration records, and foreign keys to observed entry/exit ticks. Schema syntax validation is included in CI; no database is provisioned or connected.
- [x] Implemented a deterministic replay CLI that consumes only actual XGlobal tick captures and actually issued, preregistered OOS PAPER signals; rejects stale, duplicate, out-of-order, synthetic, unauthorized, or missing entry/expiry observations; emits settled JSONL to stdout only. Syntax validation is in CI; no real replay has been claimed because no eligible files are connected.
- [x] Signal endpoint remains AGUARDAR / certified=false.
- [x] Governance invariants: `PAPER_ONLY=ACTIVE`, `XGLOBAL_ONLY=ACTIVE`, `SHADOW_ONLY=true`, `REAL_ORDERS=0`, `LIVE_EXECUTION=DISABLED`, `EXTERNAL_FALLBACKS_DISABLED=true`, `SYNTHETIC_DATA=PROHIBITED`.

- [x] Database-level OOS non-overlap trigger and schema validator passed in CI on commit `f91abb01e8f2b98409b22d34e8bd000e0f66f7d0`; run 49602253003 completed successfully with 5/5 candle tests, 7/7 statistical tests, Wrangler dry-run, replay/evaluator syntax, and SQLite schema validation including the new trigger.

- [x] Corrected 60-minute read-only feed soak completed successfully for all ten authorized assets in run [49609281168](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49609281168), with the strict fail-closed stability checks enabled. The earlier run 49601003108 was cancelled and is not counted.
- [x] Latest backend validation on observer/capture code passed in run [49604942650](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49604942650): 5/5 candle tests, 7/7 statistical tests, Worker/frontend/replay/packer/observer syntax, Wrangler dry-run, static fail-closed release audit, and SQLite schema/trigger checks. The audit confirms safety invariants intact and `production_release_ready=false`.
- [x] **User-authorized waiver (15 Dec 2026):** the 25-hour/24h+ longitudinal observation is explicitly waived and is not a release prerequisite. It is marked WAIVED, not PASSED; no claim of long-duration stability is made. The completed 60-minute soak remains the only verified soak evidence. The scheduled/manual 25-hour workflow was removed to prevent starting additional observation runs.
- [x] Added immutable gzip-compressed per-asset/minute raw-tick batches, preserving exact payloads and SHA-256 digests. The schema limits continuous capture to at most 14,400 batch rows/day across ten continuously observed assets, plus event-level entry/exit anchors; it does not yet provision or connect D1.
- [x] Added offline packer `scripts/pack-paper-tick-batches.mjs`; it validates real XGlobal provenance, freshness, monotonicity, event uniqueness, and raw-payload SHA-256 before compression. It does not generate evidence or write a database.

## Zero-cost PAPER storage capacity constraint

Cloudflare D1 Workers Free currently includes 100,000 rows written/day, 5 million rows read/day, and 5 GB total storage. Exceeding daily read/write limits causes D1 queries to fail until the daily reset. See the [official D1 pricing limits](https://developers.cloudflare.com/d1/platform/pricing/).

The earlier per-tick row design was rejected: the observed rate projected roughly 845,000 rows/day across ten assets. It has now been replaced in the schema by one gzip batch per asset/minute, at most 14,400 batch rows/day for ten continuously observed assets, plus selected event-level entry/exit anchors. This is below the nominal 100,000-row daily write quota, but it does **not** yet prove the 5 GB storage ceiling or the real compressed payload sizes/retention period. The batch packer must be exercised on genuine retained XGlobal captures, and the resulting bytes/day, read/write amplification, and retention/backup plan must be measured before provisioning or binding D1. The ten-asset probe/soak remains read-only and does not write this ledger.

## Still required before a production release

No fixed 80% hit-rate threshold is imposed. Accuracy is reported with confidence bounds; selection uses pre-registered calibration, positive payout-adjusted EV, Brier skill, sufficient sample, and independent review.

Replay is not a mandatory stage. The retained historical archive is the primary evaluation source when its original XGlobal records, timestamps, payload hashes, and lineage can be independently verified. A replay utility may be used for optional reconciliation, but the absence of a replay run alone must not block the historical evaluation.

- [x] Preview/browser E2E completed successfully for Worker/frontend source on commits `158751f9921d307765a08c9c1cff4e1439de7c2a` (run 49599229335) and `1a4448517100d798ba9339427c64e6c72fd2fc91` (run 49599389579). These are Preview results only, not production approval.
- [x] Corrected fallback for Cloudflare `Skipped` no-Worker-change commits passed browser E2E on commit `158751f9921d307765a08c9c1cff4e1439de7c2a` (run 49599229335), with the exact Worker source/config parity and commit-ancestry guard. The current E2E workflow concurrency metadata is being revalidated separately (run 49599739240).
- [x] The 60-minute read-only feed soak completed successfully on run `49609281168`; the job ran for the full 60 minutes and passed its per-symbol ACK/tick, reconnect, stale-period, market-gap, and governance checks.
- [ ] Validate M1, M5, M15, M30, and H1 candle boundaries over their actual elapsed durations, including sparse ticks, gaps, reconnects, and session boundaries. UI button activation alone is not certification.
- [ ] Provision and secure a separate zero-cost persistent PAPER database, review/apply `backend/cloudflare/migrations/paper-ledger-schema.sql`, and connect an authenticated, append-only write path. The schema draft and offline evaluator exist, but no database is provisioned or connected. Do not write to protected operational or historical databases.
- [ ] Evaluate the retained historical XGlobal archive directly as the primary research source; replay is optional and is not a release prerequisite when the archive already contains verifiable original observations. Validate source provenance, immutable payload hashes, chronology, deduplication, coverage, and OOS partition boundaries before using any historical rows.
- [ ] Accumulate a pre-registered, untouched out-of-sample evaluation per asset/timeframe. Report sample sizes, wins/losses/ties, confidence intervals, calibration, Brier score, expected value after payout, drawdown, and independent confirmation that the full hypothesis family was fixed before evaluation.
- [ ] Evaluate candidates against criteria fixed before OOS: positive payout-adjusted expected value, calibration ceiling (`max_ece`) registered per hypothesis, Brier skill versus a baseline probability locked before OOS, confidence intervals, family-wise multiple-testing correction, and robustness across non-overlapping time blocks/regimes. There is no fixed 80% hit-rate threshold: report observed accuracy and Wilson bounds without converting an arbitrary percentage into certification. This is only exploratory candidate screening, never automatic certification. Keep NOT_CERTIFIED and AGUARDAR until independent review confirms the evidence.
- [ ] Complete security review, failure-mode tests, backup/restore rehearsal, retention policy, and independent operational review.
- [ ] Obtain explicit approval before any production deployment, account access, private endpoint integration, or live order capability.

## Explicitly out of scope until separately authorized

- Real orders, live execution, martingale, and Kelly sizing.
- Private broker endpoints, credential/session extraction, or bypassing HTTP 401.
- External data fallbacks, synthetic market data, paid services, or changes to protected databases.
- Merging the draft PR or changing the production deployment.

## Latest verified evidence (15 Dec 2026)

- Direct 10-symbol probe, syntax/Wrangler/time tests, and browser Preview E2E passed on Worker source commit `d6fa9109833c6ea425d3bc00143eeb98e2494261`; later commits in this branch add statistical tooling, schema draft, tests, and documentation without changing the Worker.
- Statistical primitive tests passed 5/5 and the isolated PAPER SQLite schema parsed successfully with no market data inserted; CI run `49598208993` (includes replay CLI syntax, 5/5 statistical tests, and schema syntax validation without market fixtures).
- The corrected 60-minute soak completed successfully in run `49609281168`. The 25-hour segmented observation was waived by explicit user authorization; any already-running GitHub Actions execution is not counted as evidence.
- These checks establish transport, UI, statistical primitive, and schema syntax behavior only; they do not establish predictive accuracy, durable auditability, profitability, or permission to trade.

## Current interpretation

A successful connection proves that the public feed can be reached and that a matching subscription ACK and fresh tick were observed during that probe. It does not prove continuous availability, complete candle history, predictive edge, profitability, or permission to trade.


## Verification refresh — HEAD c8fc63fb700f32079b860b950b1df67117458077 (15 Dec 2026)

The following four read-only workflows completed successfully on this exact PR HEAD:

- Direct XGlobal WebSocket diagnostic: [run 49654664562](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49654664562).
- XGlobal bridge validation: [run 49654660667](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49654660667).
- Authorized ten-symbol universe probe: [run 49654660656](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49654660656).
- Cloudflare Preview Worker + browser E2E: [run 49654660632](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49654660632).

These results refresh transport, bridge, authorized-symbol, and Preview/browser evidence for the exact current HEAD. They do not close the separate elapsed-duration M1/M5/M15/M30/H1 candle-boundary gate, do not create durable PAPER storage, and do not establish predictive performance or production readiness. The 60-minute soak evidence remains run 49609281168 on its earlier commit; it is not represented as a new soak on this HEAD. No historical archive or workflow artifact was available in the latest run, so no historical evaluation is claimed.

The PR remains Draft and unmerged. The production release audit remains fail-closed by design.


## Verification refresh — HEAD 7e479eeec8ae08a4076b441bf8674d011c2570f1 (15 Dec 2026)

Read-only GitHub Actions results for this exact branch HEAD:

- Backend/bridge validation: [run 49655506728](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49655506728) — completed successfully. This workflow includes Wrangler dry-run, JavaScript syntax checks, M1/M5/M15/M30/H1 deterministic candle-boundary tests, statistical primitive tests, static fail-closed release audit, and isolated SQLite schema validation.
- Direct XGlobal WebSocket diagnostic: [run 49655510616](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49655510616) — completed successfully.
- Authorized ten-symbol universe probe: [run 49655510622](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49655510622) — completed successfully.
- XGlobal bridge validation on the PR event: [run 49655510690](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49655510690) — completed successfully.
- Preview Worker/browser E2E: [run 49655510762](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49655510762) — subsequently completed successfully; it validates Preview/browser behavior on commit `7e479eeec8ae08a4076b441bf8674d011c2570f1`, not production or the later capture-workflow edits.

These checks are code, feed-transport, and Preview validation only. The 60-minute soak remains the previously completed run 49609281168 on an earlier commit. The 24h+ observation is WAIVED, not passed. M1/M5/M15/M30/H1 unit tests do not replace elapsed-duration candle-boundary validation. The PAPER schema is not a provisioned or connected database; there are no verified OOS PAPER settlements, no accessible original historical archive, and no independent predictive certification. The static release audit intentionally keeps production_release_ready=false. PR #4 remains Draft and unmerged.

## Capture workflow integration update — 15 Dec 2026

- The manual-only workflow `.github/workflows/xglobal-soak.yml` now invokes `scripts/xglobal-observation.mjs` for a 60-minute read-only capture across the ten allowlisted symbols.
- It then runs `scripts/pack-paper-tick-batches.mjs`, which rejects invalid provenance, stale observations, duplicate IDs/timestamps, non-monotonic chronology, and raw-payload SHA-256 mismatches. A second validation checks packed batch provenance and hashes.
- The workflow is intentionally `workflow_dispatch` only; updating this file does not automatically start a 60-minute runner job. A successful run is still required before claiming a new preserved capture.
- Capture artifacts are uploaded for seven days only when GitHub reports the repository as public. For non-public repositories, upload is skipped to avoid introducing artifact-storage charges; runner-local files are not durable evidence.
- This integration does not provision or connect PAPER D1, does not evaluate the historical archive, does not create an untouched OOS sample, and does not change `certified=false`, `AGUARDAR`, or production release status.



## Exact-HEAD verification refresh — f9588dd8b641f403d529500b650f178e29e06a4c (15 Dec 2026)

All four read-only workflows completed successfully on this exact PR HEAD:

- Authorized XGlobal universe probe: [run 49659662851](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49659662851) — 10/10 authorized OTC symbols completed DNS/TLS, matching subscription ACK, and first fresh tick successfully.
- XGlobal bridge validation: [run 49659662671](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49659662671) — Wrangler production/Preview configuration dry-run, Worker/frontend/helper syntax, M1/M5/M15/M30/H1 candle-boundary unit tests, statistical primitives, static fail-closed release audit, and isolated PAPER SQLite/D1 schema validation all passed.
- Direct XGlobal WSS diagnostic: [run 49659662688](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49659662688) — DNS, TLS, WebSocket, subscription ACK, and first real tick passed.
- Cloudflare Preview Worker/browser E2E: [run 49659662749](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49659662749) — completed successfully for the PR commit. This is Preview evidence, not production approval.

No artifacts were attached to these four runs. The separate 60-minute capture workflow remains manual-only and was not run in this verification cycle. Therefore no new raw-tick capture, durable PAPER ledger, or historical evaluation is claimed.
