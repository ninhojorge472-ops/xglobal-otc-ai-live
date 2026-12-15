# TITAN release gates

This repository is a read-only market monitor. Passing transport checks does not certify a predictive model and does not authorize trading.

## Verified in the current branch

- [x] Fixed ten-symbol OTC allowlist is enforced by the Worker and frontend.
- [x] Direct XGlobal WebSocket diagnostics, matching ACK and fresh tick; latest exact-HEAD probe below.
- [x] Worker/frontend syntax, Wrangler dry-run, candle-clock tests, statistical primitive tests, static fail-closed release audit, and isolated PAPER schema validation; latest exact-HEAD result below.
- [x] Preview Worker/browser E2E; latest exact-HEAD result below.
- [x] Read-only 60-minute soak completed previously in run [49609281168](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49609281168). This is not a new soak on the current HEAD.
- [x] Ten-symbol direct probe completed successfully on current HEAD; see verification refresh below.
- [x] Capture workflow now integrates raw XGlobal observation and gzip batch packing. It is manual-only and has not yet been dispatched; no new capture artifact is claimed.
- [x] 25-hour observation explicitly WAIVED by user on 15 Dec 2026; WAIVED is not PASSED.

## Latest exact-HEAD verification — f9588dd8b641f403d529500b650f178e29e06a4c (15 Dec 2026)

All four read-only workflows completed successfully on this exact PR HEAD:

- Authorized XGlobal universe probe: [run 49659662851](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49659662851) — 10/10 authorized OTC symbols completed DNS/TLS, matching subscription ACK, and first fresh tick successfully.
- XGlobal bridge validation: [run 49659662671](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49659662671) — Wrangler production/Preview configuration dry-run, Worker/frontend/helper syntax, M1/M5/M15/M30/H1 candle-boundary unit tests, statistical primitives, static fail-closed release audit, and isolated PAPER SQLite/D1 schema validation all passed.
- Direct XGlobal WSS diagnostic: [run 49659662688](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49659662688) — DNS, TLS, WebSocket, subscription ACK, and first real tick passed.
- Cloudflare Preview Worker/browser E2E: [run 49659662749](https://github.com/ninhojorge472-ops/xglobal-otc-ai-live/actions/runs/49659662749) — completed successfully for the PR commit. This is Preview evidence, not production approval.

No artifacts were attached to these four runs. The separate 60-minute capture workflow remains manual-only and was not run in this verification cycle. Therefore no new raw-tick capture, durable PAPER ledger, or historical evaluation is claimed.

## Still required before any production release

- [ ] Validate M1/M5/M15/M30/H1 candle boundaries over their actual elapsed durations, including sparse ticks, gaps, reconnects, and session boundaries. Unit tests and UI controls do not replace elapsed-duration validation.
- [ ] Provision and secure a separate zero-cost persistent PAPER database only after measuring actual compressed capture size, daily writes, retention, backup, and restore. No D1 is currently provisioned or connected.
- [ ] Execute the manual 60-minute raw XGlobal capture workflow and verify its packed SHA-256 artifacts. If artifact upload is unavailable for repository visibility/cost reasons, arrange an approved durable retention path before treating runner-local files as evidence.
- [ ] Evaluate the original historical XGlobal archive directly when its original payloads, timestamps, hashes, lineage, chronology, deduplication, coverage, and OOS partition boundaries can be independently verified. The archive is not currently available in this session.
- [ ] Lock the full hypothesis family and OOS window before evaluation; collect untouched OOS evidence and independently review sample sizes, Wilson confidence bounds, calibration, Brier score, payout-adjusted EV, drawdown, and multiple-testing correction.
- [ ] Complete independent security, backup/restore, retention, and operational review.
- [ ] Obtain explicit authorization before production deployment, private broker access, database changes to protected stores, or any live order capability.

## Governance — unchanged

`PAPER_ONLY=ACTIVE`, `XGLOBAL_ONLY=ACTIVE`, `SHADOW_ONLY=true`, `REAL_ORDERS=0`, `LIVE_EXECUTION=DISABLED`, `EXTERNAL_FALLBACKS_DISABLED=true`, `SYNTHETIC_DATA=PROHIBITED`. Signal remains AGUARDAR / `certified=false`; production release remains fail-closed. PR #4 remains Draft and unmerged. No real orders were sent and no production deployment was performed.
