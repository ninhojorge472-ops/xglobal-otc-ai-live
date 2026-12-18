-- Isolated PAPER evidence store schema.
-- NOT wired to a Cloudflare binding and NOT deployed by this migration.
-- Apply only to a separately provisioned, access-controlled D1 database after review.
PRAGMA foreign_keys = ON;

-- One immutable compressed raw-payload batch per asset/minute. This keeps
-- continuous capture write volume bounded while retaining every exact payload.
CREATE TABLE IF NOT EXISTS paper_tick_batches (
  batch_id TEXT PRIMARY KEY,
  asset TEXT NOT NULL CHECK (asset IN (
    'ADAUSDT.OTC','BTCUSDT.OTC','ETHUSDT.OTC','SOLUSDT.OTC','XRPUSDT.OTC',
    'EURUSD.OTC','GBPUSD.OTC','EURGBP.OTC','USDJPY.OTC','GOOGLUSDT.OTC'
  )),
  bucket_start_ms INTEGER NOT NULL CHECK (bucket_start_ms >= 0),
  bucket_end_ms INTEGER NOT NULL CHECK (bucket_end_ms = bucket_start_ms + 60000),
  first_tick_time_ms INTEGER NOT NULL CHECK (first_tick_time_ms >= bucket_start_ms),
  last_tick_time_ms INTEGER NOT NULL CHECK (last_tick_time_ms < bucket_end_ms),
  event_count INTEGER NOT NULL CHECK (event_count > 0),
  first_event_id TEXT NOT NULL,
  last_event_id TEXT NOT NULL,
  raw_payloads_gzip_base64 TEXT NOT NULL CHECK (length(raw_payloads_gzip_base64) > 0),
  uncompressed_payloads_sha256 TEXT NOT NULL CHECK (
    length(uncompressed_payloads_sha256) = 64 AND uncompressed_payloads_sha256 NOT GLOB '*[^a-fA-F0-9]*'
  ),
  compressed_payloads_sha256 TEXT NOT NULL CHECK (
    length(compressed_payloads_sha256) = 64 AND compressed_payloads_sha256 NOT GLOB '*[^a-fA-F0-9]*'
  ),
  source TEXT NOT NULL CHECK (source = 'XGLOBAL_ONLY'),
  synthetic INTEGER NOT NULL DEFAULT 0 CHECK (synthetic = 0),
  created_at_ms INTEGER NOT NULL CHECK (created_at_ms > 0),
  UNIQUE (asset, bucket_start_ms),
  UNIQUE (batch_id, asset)
);

CREATE INDEX IF NOT EXISTS idx_paper_batches_asset_bucket
  ON paper_tick_batches(asset, bucket_start_ms);

CREATE TABLE IF NOT EXISTS paper_source_ticks (
  source_event_id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL,
  batch_event_index INTEGER NOT NULL CHECK (batch_event_index >= 0),
  asset TEXT NOT NULL CHECK (asset IN (
    'ADAUSDT.OTC','BTCUSDT.OTC','ETHUSDT.OTC','SOLUSDT.OTC','XRPUSDT.OTC',
    'EURUSD.OTC','GBPUSD.OTC','EURGBP.OTC','USDJPY.OTC','GOOGLUSDT.OTC'
  )),
  observed_at_ms INTEGER NOT NULL CHECK (observed_at_ms > 0),
  received_at_ms INTEGER NOT NULL CHECK (received_at_ms > 0),
  price REAL NOT NULL CHECK (price > 0),
  raw_payload TEXT NOT NULL CHECK (length(raw_payload) > 0),
  source TEXT NOT NULL CHECK (source = 'XGLOBAL_ONLY'),
  synthetic INTEGER NOT NULL DEFAULT 0 CHECK (synthetic = 0),
  payload_sha256 TEXT NOT NULL CHECK (
    length(payload_sha256) = 64 AND payload_sha256 NOT GLOB '*[^a-fA-F0-9]*'
  ),
  UNIQUE (source_event_id, asset, observed_at_ms, price, payload_sha256),
  UNIQUE (batch_id, batch_event_index),
  FOREIGN KEY (batch_id, asset) REFERENCES paper_tick_batches(batch_id, asset)
);

CREATE INDEX IF NOT EXISTS idx_paper_ticks_asset_time
  ON paper_source_ticks(asset, observed_at_ms);

CREATE TABLE IF NOT EXISTS paper_preregistrations (
  preregistration_id TEXT PRIMARY KEY,
  registered_at_ms INTEGER NOT NULL CHECK (registered_at_ms > 0),
  oos_start_ms INTEGER NOT NULL CHECK (oos_start_ms > registered_at_ms),
  oos_end_ms INTEGER NOT NULL CHECK (oos_end_ms > oos_start_ms),
  hypothesis_family_json TEXT NOT NULL CHECK (length(hypothesis_family_json) > 2),
  preregistration_sha256 TEXT NOT NULL CHECK (
    length(preregistration_sha256) = 64 AND preregistration_sha256 NOT GLOB '*[^a-fA-F0-9]*'
  ),
  protocol_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'LOCKED' CHECK (status = 'LOCKED')
);

CREATE TABLE IF NOT EXISTS paper_signals (
  event_id TEXT PRIMARY KEY,
  preregistration_id TEXT NOT NULL REFERENCES paper_preregistrations(preregistration_id),
  asset TEXT NOT NULL CHECK (asset IN (
    'ADAUSDT.OTC','BTCUSDT.OTC','ETHUSDT.OTC','SOLUSDT.OTC','XRPUSDT.OTC',
    'EURUSD.OTC','GBPUSD.OTC','EURGBP.OTC','USDJPY.OTC','GOOGLUSDT.OTC'
  )),
  timeframe TEXT NOT NULL CHECK (timeframe IN ('M1','M5','M15','M30','H1')),
  model_version TEXT NOT NULL,
  model_hash TEXT NOT NULL CHECK (
    length(model_hash) = 64 AND model_hash NOT GLOB '*[^a-fA-F0-9]*'
  ),
  data_source TEXT NOT NULL CHECK (data_source = 'XGLOBAL_ONLY'),
  synthetic INTEGER NOT NULL DEFAULT 0 CHECK (synthetic = 0),
  signal TEXT NOT NULL CHECK (signal IN ('COMPRA','VENDA')),
  predicted_probability REAL NOT NULL CHECK (predicted_probability >= 0 AND predicted_probability <= 1),
  prediction_time_ms INTEGER NOT NULL CHECK (prediction_time_ms > 0),
  entry_time_ms INTEGER NOT NULL CHECK (entry_time_ms >= prediction_time_ms),
  expiry_time_ms INTEGER NOT NULL CHECK (expiry_time_ms >= entry_time_ms),
  settled_time_ms INTEGER NOT NULL CHECK (settled_time_ms >= expiry_time_ms),
  entry_source_event_id TEXT NOT NULL,
  entry_tick_time_ms INTEGER NOT NULL,
  entry_payload_sha256 TEXT NOT NULL CHECK (length(entry_payload_sha256) = 64 AND entry_payload_sha256 NOT GLOB '*[^a-fA-F0-9]*'),
  entry_price REAL NOT NULL CHECK (entry_price > 0),
  exit_source_event_id TEXT NOT NULL,
  exit_tick_time_ms INTEGER NOT NULL,
  exit_payload_sha256 TEXT NOT NULL CHECK (length(exit_payload_sha256) = 64 AND exit_payload_sha256 NOT GLOB '*[^a-fA-F0-9]*'),
  exit_price REAL NOT NULL CHECK (exit_price > 0),
  payout REAL NOT NULL CHECK (payout > 0 AND payout <= 1),
  outcome TEXT NOT NULL CHECK (outcome IN ('WIN','LOSS','TIE')),
  created_at_ms INTEGER NOT NULL CHECK (created_at_ms > 0),
  FOREIGN KEY (entry_source_event_id, asset, entry_tick_time_ms, entry_price, entry_payload_sha256)
    REFERENCES paper_source_ticks(source_event_id, asset, observed_at_ms, price, payload_sha256),
  FOREIGN KEY (exit_source_event_id, asset, exit_tick_time_ms, exit_price, exit_payload_sha256)
    REFERENCES paper_source_ticks(source_event_id, asset, observed_at_ms, price, payload_sha256),
  CHECK (entry_source_event_id <> exit_source_event_id),
  CHECK (abs(entry_tick_time_ms - entry_time_ms) <= 120000),
  CHECK (abs(exit_tick_time_ms - expiry_time_ms) <= 120000),
  CHECK (
    (outcome = 'TIE' AND exit_price = entry_price) OR
    (signal = 'COMPRA' AND outcome = 'WIN' AND exit_price > entry_price) OR
    (signal = 'COMPRA' AND outcome = 'LOSS' AND exit_price < entry_price) OR
    (signal = 'VENDA' AND outcome = 'WIN' AND exit_price < entry_price) OR
    (signal = 'VENDA' AND outcome = 'LOSS' AND exit_price > entry_price)
  )
);

CREATE INDEX IF NOT EXISTS idx_paper_signals_group_time
  ON paper_signals(asset, timeframe, model_hash, settled_time_ms);

-- Keep each OOS hypothesis sequential at the storage boundary as well as
-- in the offline evaluator. Overlapping signal/settlement windows are rejected.
CREATE TRIGGER IF NOT EXISTS paper_signals_no_overlapping_oos
BEFORE INSERT ON paper_signals
WHEN EXISTS (
  SELECT 1
  FROM paper_signals existing
  WHERE existing.asset = NEW.asset
    AND existing.timeframe = NEW.timeframe
    AND existing.model_version = NEW.model_version
    AND lower(existing.model_hash) = lower(NEW.model_hash)
    AND NEW.prediction_time_ms <= existing.settled_time_ms
    AND existing.prediction_time_ms <= NEW.settled_time_ms
)
BEGIN
  SELECT RAISE(ABORT, 'PAPER_OOS_OVERLAP');
END;

CREATE TABLE IF NOT EXISTS paper_audit_log (
  audit_id TEXT PRIMARY KEY,
  event_id TEXT,
  action TEXT NOT NULL CHECK (action IN ('SIGNAL_RECORDED','SETTLEMENT_RECORDED','EVALUATION_EXPORTED')),
  occurred_at_ms INTEGER NOT NULL CHECK (occurred_at_ms > 0),
  detail_sha256 TEXT NOT NULL CHECK (
    length(detail_sha256) = 64 AND detail_sha256 NOT GLOB '*[^a-fA-F0-9]*'
  )
);

CREATE TRIGGER IF NOT EXISTS paper_batches_no_update
BEFORE UPDATE ON paper_tick_batches BEGIN SELECT RAISE(ABORT, 'PAPER_BATCHES_APPEND_ONLY'); END;
CREATE TRIGGER IF NOT EXISTS paper_batches_no_delete
BEFORE DELETE ON paper_tick_batches BEGIN SELECT RAISE(ABORT, 'PAPER_BATCHES_APPEND_ONLY'); END;

-- Append-only guarantees at the database layer. Corrections require a new
-- compensating audit event; historical evidence is never rewritten.
CREATE TRIGGER IF NOT EXISTS paper_ticks_no_update
BEFORE UPDATE ON paper_source_ticks BEGIN SELECT RAISE(ABORT, 'PAPER_TICKS_APPEND_ONLY'); END;
CREATE TRIGGER IF NOT EXISTS paper_ticks_no_delete
BEFORE DELETE ON paper_source_ticks BEGIN SELECT RAISE(ABORT, 'PAPER_TICKS_APPEND_ONLY'); END;
CREATE TRIGGER IF NOT EXISTS paper_prereg_no_update
BEFORE UPDATE ON paper_preregistrations BEGIN SELECT RAISE(ABORT, 'PAPER_PREREG_APPEND_ONLY'); END;
CREATE TRIGGER IF NOT EXISTS paper_prereg_no_delete
BEFORE DELETE ON paper_preregistrations BEGIN SELECT RAISE(ABORT, 'PAPER_PREREG_APPEND_ONLY'); END;
CREATE TRIGGER IF NOT EXISTS paper_signals_no_update
BEFORE UPDATE ON paper_signals BEGIN SELECT RAISE(ABORT, 'PAPER_SIGNALS_APPEND_ONLY'); END;
CREATE TRIGGER IF NOT EXISTS paper_signals_no_delete
BEFORE DELETE ON paper_signals BEGIN SELECT RAISE(ABORT, 'PAPER_SIGNALS_APPEND_ONLY'); END;
CREATE TRIGGER IF NOT EXISTS paper_audit_no_update
BEFORE UPDATE ON paper_audit_log BEGIN SELECT RAISE(ABORT, 'PAPER_AUDIT_APPEND_ONLY'); END;
CREATE TRIGGER IF NOT EXISTS paper_audit_no_delete
BEFORE DELETE ON paper_audit_log BEGIN SELECT RAISE(ABORT, 'PAPER_AUDIT_APPEND_ONLY'); END;
