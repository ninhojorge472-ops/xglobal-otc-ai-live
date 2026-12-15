# TITAN release gates

This repository is a read-only market monitor. Passing transport checks does not certify a predictive model and does not authorize trading.

## Verified in the current branch

- [x] Fixed ten-symbol OTC allowlist is enforced by the Worker and frontend.
- [x] Direct XGlobal WebSocket diagnostics: DNS, TLS, matching subscription ACK, and fresh first tick.
- [x] Latest completed branch universe probe tested all ten allowlisted symbols successfully (run 49590253106).
- [x] Worker/frontend/helper syntax and Wrangler dry-run passed; candle clock boundary tests passed for M1, M5, M15, M30, and H1 (run 49590254994).
- [x] Browser E2E workflow contains matching ACK/tick, asset switching, reconnection, mobile overflow, fail-closed ACK timeout, and branch-local candle helper coverage. The newest E2E run is still pending/in progress; do not count it as passed yet.
- [x] Candle state is based on elapsed wall-clock interval, not merely the arrival of a later bucket; close-boundary logic is isolated and unit-tested for all five supported intervals.
- [x] In-memory ticks/candles for the selected asset are preserved across transient reconnects; changing the asset clears the prior asset buffer. This remains session-only and is not durable storage.
- [x] Added a strict offline evaluator for real, non-synthetic, XGlobal-only OOS PAPER records, including Wilson lower bound, Brier, ECE, realized payout-adjusted return, and per-asset/timeframe/model reporting. It cannot certify and applies no multiple-testing correction. See `docs/PAPER_LEDGER_SPEC.md`.
- [x] Signal endpoint remains AGUARDAR / certified=false.
- [x] PAPER_ONLY, SHADOW_ONLY, zero real orders, and disabled live execution remain enforced.

## Still required before a production release

- [ ] Complete the latest Preview/browser E2E run and resolve any failures. Current newest run: 49592046121; it includes a guarded fallback to a previously successful Preview only when the Worker source/config are byte-for-byte unchanged since that deployed commit.
- [ ] Complete the 60-minute read-only feed soak with reconnect, stale-feed, gap, and per-symbol evidence. Workflow `.github/workflows/xglobal-soak.yml` is running as run `49591281853`; no soak result is claimed until it finishes. A short CI probe is not a soak test.
- [ ] Validate M1, M5, M15, M30, and H1 candle boundaries over their actual elapsed durations, including sparse ticks, gaps, reconnects, and session boundaries. UI button activation alone is not certification.
- [ ] Implement a durable, append-only PAPER ledger with idempotent event IDs, source timestamps, model/version hashes, asset/timeframe, entry/expiry rules, payout, settlement result, and audit trail. The data contract/evaluator exist, but no persistent ledger is connected. Do not write to protected operational or historical databases.
- [ ] Implement a deterministic settlement/replay harness using only observed XGlobal data; reject missing, stale, duplicated, out-of-order, or synthetic observations.
- [ ] Accumulate a pre-registered, untouched out-of-sample evaluation per asset/timeframe. Report sample sizes, wins/losses/ties, confidence intervals, calibration, Brier score, expected value after payout, drawdown, and multiple-testing controls.
- [ ] Certify only if the pre-agreed statistical criteria pass; otherwise retain NOT_CERTIFIED and AGUARDAR. The 80% threshold is a gate, not a forecast or promise.
- [ ] Complete security review, failure-mode tests, backup/restore rehearsal, retention policy, and independent operational review.
- [ ] Obtain explicit approval before any production deployment, account access, private endpoint integration, or live order capability.

## Explicitly out of scope until separately authorized

- Real orders, live execution, martingale, and Kelly sizing.
- Private broker endpoints, credential/session extraction, or bypassing HTTP 401.
- External data fallbacks, synthetic market data, paid services, or changes to protected databases.
- Merging the draft PR or changing the production deployment.

## Current interpretation

A successful connection proves that the public feed can be reached and that a matching subscription ACK and fresh tick were observed during that probe. It does not prove continuous availability, complete candle history, predictive edge, profitability, or permission to trade.
