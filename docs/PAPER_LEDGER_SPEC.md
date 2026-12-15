# PAPER ledger contract and evaluation

## Status

This is a data contract and offline evaluator only. No database is created, no market event is fabricated, no prediction is emitted, and no order is sent. The operational and historical databases remain untouched.

The offline evaluator is in `scripts/evaluate-paper-ledger.mjs`, with statistical primitives in `scripts/statistics.mjs`. It reads an existing JSONL file supplied by an operator.

A deterministic replay utility is in `scripts/replay-paper-ledger.mjs`. It consumes two operator-supplied JSONL files: captured, timestamped XGlobal ticks (including the exact raw WebSocket payload and a recomputed SHA-256 digest) and actually issued, preregistered OOS PAPER signals. It rejects synthetic/non-XGlobal rows, duplicate IDs or asset/timestamp observations, out-of-order ticks, stale data, unauthorized symbols/timeframes, missing model hashes, missing preregistration IDs, and missing entry/expiry ticks. It selects the first fresh tick at or after entry and expiry (maximum 120-second alignment) and writes settled JSONL rows to stdout only. It does not generate signals or market data, persist results, or place orders. It is syntax-checked in CI; no actual replay can be run until real capture and issued OOS signal files exist.

A standalone SQLite/D1-compatible schema draft is in `backend/cloudflare/migrations/paper-ledger-schema.sql`. It defines separate source-tick, preregistration, signal, and audit tables; composite foreign-key links to observed entry/exit ticks including exact raw payload retention and SHA-256 digests; immutable append-only triggers; and outcome/provenance constraints. A syntax-only validator runs against an in-memory empty SQLite database and inserts no market data.

**Important:** this schema is not bound to the Worker, no D1 database has been provisioned, and no durable ledger is connected. It must be reviewed and applied only to a separately provisioned, access-controlled PAPER database. It must never be pointed at the protected operational or historical databases.

## Required JSONL record

One line represents one actually issued directional PAPER signal after it has settled. The evaluator rejects records that are not explicitly out-of-sample. It also requires the locked preregistration manifest and verifies every row's preregistration ID, prediction/settlement window, and membership in the complete declared hypothesis family. It rejects a new signal for the same asset/timeframe/model hypothesis if the prior signal has not yet settled, preventing overlapping unresolved trades from being counted as independent observations. The isolated SQLite/D1 schema now enforces the same non-overlap rule with a `BEFORE INSERT` trigger, so the storage layer rejects overlapping OOS windows too. The Bonferroni family size is taken from that manifest, including hypotheses with no observed records; it is not inferred only from groups that happened to produce trades.

Required fields:

- `event_id`: unique immutable idempotency key.
- `preregistration_id`: identifier of the locked, predeclared OOS hypothesis family.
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
- `entry_payload_sha256`, `exit_payload_sha256`: verified SHA-256 digests of the exact raw source WebSocket payloads.
- `outcome`: `WIN`, `LOSS`, or `TIE`, checked against signal direction and entry/exit prices.
- `payout`: decimal net payout ratio in (0, 1], for example 0.85.

Replay command (requires actual, independently captured XGlobal tick data and actually issued, preregistered OOS PAPER signals):

```sh
node scripts/replay-paper-ledger.mjs /path/to/observed-xglobal-ticks.jsonl /path/to/issued-oos-paper-signals.jsonl > /path/to/settled-oos-ledger.jsonl
```

The replay output can then be evaluated with the evaluator below. The input files must be real and independently retained; test fixtures or fabricated prices are not valid evidence.

The preregistration JSON must include `preregistration_id`, `protocol_version`, `registered_at_ms`, `oos_start_ms`, `oos_end_ms`, and the complete `hypotheses` array. Each hypothesis contains `asset`, `timeframe`, `model_version`, and full SHA-256 `model_hash`. The replay recomputes each tick digest from its exact raw WebSocket payload; every settled row must also retain the SHA-256 digests of both source tick payloads, and the schema's composite foreign keys bind those digests to the exact entry/exit tick records. Registration time must precede the OOS window. The manifest is SHA-256 hashed and its digest is included in the report.

Example evaluator command (requires a real, independently collected ledger file and its locked preregistration manifest):

```sh
node scripts/evaluate-paper-ledger.mjs /path/to/actual-oos-ledger.jsonl /path/to/locked-preregistration.json 100
```

## Metrics

- Decisive accuracy = wins / (wins + losses); ties are reported separately.
- One-sided 95% Wilson lower confidence bound, plus Bonferroni-adjusted one-sided Wilson lower bounds across the complete locked preregistered hypothesis family. The adjusted gate is conservative screening only; the OOS family must be preregistered before evaluation.
- Brier score and 10-bin expected calibration error.
- Realized net return per decisive PAPER trade, using each record's payout.
- Mean predicted expected value: `p × payout − (1 − p)`.
- Ten calibration bins with sample count, mean predicted probability, and observed win rate.
- Maximum cumulative drawdown in stake units and maximum consecutive losses.
- Per-asset, timeframe, model-version, and model-hash breakdown.

## Non-negotiable interpretation

- **There is no fixed 80% hit-rate threshold.** Accuracy and Wilson confidence bounds are reported as descriptive/inferential metrics, not used as an arbitrary universal percentage gate.
- Exploratory candidate screening requires the minimum decisive sample configured for the evaluation, positive realized payout-adjusted return, positive mean predicted EV, positive Brier skill against a baseline probability locked in the preregistration before OOS, and ECE at or below the hypothesis-specific `max_ece` ceiling locked before OOS. These screens do not certify a model.
- Bonferroni family-wise adjustment uses the complete preregistered family size, including hypotheses with no observed rows. This does not replace preregistration, protection of an untouched OOS family, or independent statistical review; data-dependent group definitions and repeated peeking can still invalidate inference.
- OOS signals within one hypothesis family must be sequential and non-overlapping at settlement; this reduces overlap but does not prove statistical independence. Report performance by non-overlapping time blocks and market regimes before drawing conclusions.
- Missing records, stale ticks, duplicate event IDs, invalid timestamps, synthetic rows, non-XGlobal rows, and price/outcome inconsistencies are rejected. Source hashes must be recomputed from retained raw payload bytes; a hash string copied into a ledger is not provenance by itself.
- Payout values must be supported by independently retained XGlobal contract/quote evidence for the relevant asset and time. An unverified payout field must not be treated as proof of positive EV.
- A successful exploratory report does not prove future profitability and does not authorize live execution. Independent statistical and operational review plus explicit authorization remain mandatory.
- Keep `NOT_CERTIFIED`, `PAPER_ONLY`, `SHADOW_ONLY`, zero real orders, and disabled live execution until independent review and explicit approval.


## Bounded raw-tick storage batches

Continuous raw ticks must not be inserted as one D1 row per tick. The schema now defines `paper_tick_batches`: one immutable gzip-compressed batch per authorized asset and UTC minute, retaining the exact raw WebSocket payloads in canonical JSONL, event count, first/last event IDs and timestamps, SHA-256 of the uncompressed canonical bytes, and SHA-256 of the compressed bytes. A unique key prevents duplicate asset/minute batches. The small `paper_source_ticks` table is reserved for event-level entry/exit anchors referenced by settled PAPER signals; each anchor must point to its source batch and event index. This keeps the continuous capture write rate bounded by at most 14,400 batch rows/day for ten continuously observed assets, plus a small number of settlement anchors, rather than one row per tick.

The offline packer is:

```sh
node scripts/pack-paper-tick-batches.mjs <observed-xglobal-ticks.jsonl> > paper-batches.jsonl
```

It verifies asset allowlisting, XGlobal provenance, non-synthetic flag, chronology, freshness, unique event IDs, and SHA-256 against the exact raw payload before gzip packing. It writes batches to stdout and a compact count/compression summary to stderr. It does not connect to D1, invent ticks, emit signals, or place orders. The D1 migration remains isolated and unbound until a separately provisioned free-capacity resource and ingestion adapter are reviewed.

