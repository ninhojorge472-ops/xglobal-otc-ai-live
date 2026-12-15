# PAPER ledger contract and evaluation

## Status

This is a data contract and offline evaluator only. No database is created, no market event is fabricated, no prediction is emitted, and no order is sent. The operational and historical databases remain untouched.

The implementation is in `scripts/evaluate-paper-ledger.mjs`. It reads an existing JSONL file supplied by an operator; there is currently no connected durable PAPER ledger in this repository.

## Required JSONL record

One line represents one actually issued directional PAPER signal after it has settled. The evaluator rejects records that are not explicitly out-of-sample.

Required fields:

- `event_id`: unique immutable idempotency key.
- `asset`: one of the ten authorized `*.OTC` symbols.
- `timeframe`: `M1`, `M5`, `M15`, `M30`, or `H1`.
- `model_version` and `model_hash`: full 64-character SHA-256 model digest.
- `evaluation_partition`: exactly `OOS`.
- `data_source`: exactly `XGLOBAL_ONLY`.
- `synthetic`: exactly `false`.
- `signal`: `COMPRA` or `VENDA`; `AGUARDAR` is not a trade and is not scored.
- `predicted_probability`: probability of the selected direction being correct, from 0 to 1.
- `prediction_time_ms`, `entry_time_ms`, `expiry_time_ms`, `settled_time_ms`: chronological Unix milliseconds.
- `entry_price`, `exit_price`: positive observed XGlobal prices.
- `entry_tick_time_ms`, `exit_tick_time_ms`: source tick timestamps close to entry/expiry.
- `entry_source_event_id`, `exit_source_event_id`: distinct source event identifiers.
- `outcome`: `WIN`, `LOSS`, or `TIE`, checked against signal direction and entry/exit prices.
- `payout`: decimal net payout ratio in (0, 1], for example 0.85.

Example command (requires a real, independently collected ledger file):

```sh
node scripts/evaluate-paper-ledger.mjs /path/to/actual-oos-ledger.jsonl 100
```

## Metrics

- Decisive accuracy = wins / (wins + losses); ties are reported separately.
- 95% Wilson lower confidence bound.
- Brier score and 10-bin expected calibration error.
- Realized net return per decisive PAPER trade, using each record's payout.
- Mean predicted expected value: `p × payout − (1 − p)`.
- Ten calibration bins with sample count, mean predicted probability, and observed win rate.
- Maximum cumulative drawdown in stake units and maximum consecutive losses.
- Per-asset, timeframe, model-version, and model-hash breakdown.

## Non-negotiable interpretation

- A per-group gate is exploratory only; the script does not certify a model.
- Multiple-testing correction across assets/timeframes/models is not implemented in this utility and must be completed before selecting a “best” subgroup.
- An untouched OOS partition must be preregistered and protected from tuning.
- Missing records, stale ticks, duplicate event IDs, invalid timestamps, synthetic rows, non-XGlobal rows, and price/outcome inconsistencies are rejected.
- A successful report does not prove future profitability and does not authorize live execution.
- Keep `NOT_CERTIFIED`, `PAPER_ONLY`, `SHADOW_ONLY`, zero real orders, and disabled live execution until independent certification and explicit approval.
