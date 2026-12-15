# TITAN release gates

This repository is a read-only market monitor. Passing transport checks does not certify a predictive model and does not authorize trading.

## Verified in the current branch

- [x] Fixed ten-symbol OTC allowlist is enforced by the Worker and frontend.
- [x] Direct XGlobal WebSocket diagnostics: DNS, TLS, matching subscription ACK, and fresh first tick.
- [x] Latest branch run probed all ten allowlisted symbols successfully (run 49589507738).
- [x] Worker syntax and Wrangler dry-run validation passed for the candle-closure change (run 49589507986).
- [x] Browser E2E includes matching ACK/tick, asset switching, reconnection, mobile overflow, and fail-closed ACK timeout checks.
- [x] Candle state is now based on elapsed wall-clock interval, not merely the arrival of a later bucket.
- [x] Signal endpoint remains AGUARDAR / certified=false.
- [x] PAPER_ONLY, SHADOW_ONLY, zero real orders, and disabled live execution remain enforced.

## Still required before a production release

- [ ] Complete the latest Preview/browser E2E run and resolve any failures.
- [ ] Run a sustained read-only feed soak (at least 60 minutes) with reconnect, stale-feed, gap, and per-symbol evidence. A short CI probe is not a soak test.
- [ ] Validate M1, M5, M15, M30, and H1 candle boundaries over their actual elapsed durations, including sparse ticks, gaps, reconnects, and session boundaries. UI button activation alone is not certification.
- [ ] Define and implement a durable, append-only PAPER ledger with idempotent event IDs, source timestamps, model/version hashes, asset/timeframe, entry/expiry rules, payout, settlement result, and audit trail. Do not write to protected operational or historical databases.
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
