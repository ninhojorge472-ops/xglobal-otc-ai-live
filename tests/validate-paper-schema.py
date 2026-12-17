#!/usr/bin/env python3
"""Validate PAPER D1/SQLite schema syntax and append-only guard presence; inserts no market data."""
import pathlib
import sqlite3

schema_path = pathlib.Path("backend/cloudflare/migrations/paper-ledger-schema.sql")
schema = schema_path.read_text(encoding="utf-8")
connection = sqlite3.connect(":memory:")
connection.executescript(schema)

expected_tables = {
    "paper_tick_batches",
    "paper_source_ticks",
    "paper_preregistrations",
    "paper_signals",
    "paper_audit_log",
}
actual_tables = {
    row[0] for row in connection.execute(
        "SELECT name FROM sqlite_master WHERE type='table'"
    )
}
missing = expected_tables - actual_tables
if missing:
    raise SystemExit(f"Missing PAPER schema tables: {sorted(missing)}")

expected_triggers = {
    "paper_batches_no_update", "paper_batches_no_delete",
    "paper_ticks_no_update", "paper_ticks_no_delete",
    "paper_prereg_no_update", "paper_prereg_no_delete",
    "paper_signals_no_update", "paper_signals_no_delete",
    "paper_signals_no_overlapping_oos",
    "paper_audit_no_update", "paper_audit_no_delete",
}
actual_triggers = {
    row[0] for row in connection.execute(
        "SELECT name FROM sqlite_master WHERE type='trigger'"
    )
}
missing_triggers = expected_triggers - actual_triggers
if missing_triggers:
    raise SystemExit(f"Missing append-only triggers: {sorted(missing_triggers)}")

connection.execute("PRAGMA foreign_keys = ON")
if connection.execute("PRAGMA foreign_keys").fetchone()[0] != 1:
    raise SystemExit("SQLite foreign key enforcement is unavailable")

# Verify that both settlement payload digests are part of the composite
# foreign keys to the exact immutable source-tick records.
foreign_keys = connection.execute("PRAGMA foreign_key_list(paper_signals)").fetchall()
entry_digest_fk = any(
    row[2] == "paper_source_ticks" and row[3] == "entry_payload_sha256"
    and row[4] == "payload_sha256" for row in foreign_keys
)
exit_digest_fk = any(
    row[2] == "paper_source_ticks" and row[3] == "exit_payload_sha256"
    and row[4] == "payload_sha256" for row in foreign_keys
)
if not entry_digest_fk or not exit_digest_fk:
    raise SystemExit("Settlement entry/exit payload SHA-256 must reference exact source tick digests")

signal_columns = {
    row[1] for row in connection.execute("PRAGMA table_info(paper_signals)")
}
if not {"entry_payload_sha256", "exit_payload_sha256"}.issubset(signal_columns):
    raise SystemExit("Settlement rows must retain both source payload SHA-256 values")

tick_columns = {
    row[1] for row in connection.execute("PRAGMA table_info(paper_source_ticks)")
}
if "raw_payload" not in tick_columns:
    raise SystemExit("Source tick store must retain exact raw WebSocket payload bytes")


# Non-market schema fixtures below exist only in this in-memory SQLite test.
# They verify database constraints; they are never exported as trading evidence.
connection.execute(
    """INSERT INTO paper_preregistrations
       (preregistration_id, registered_at_ms, oos_start_ms, oos_end_ms,
        hypothesis_family_json, preregistration_sha256, protocol_version)
       VALUES (?, ?, ?, ?, ?, ?, ?)""",
    ("schema-test", 100, 500, 5000, "[{}]", "a" * 64, "schema-test-v1"),
)

connection.execute(
    """INSERT INTO paper_tick_batches
       (batch_id, asset, bucket_start_ms, bucket_end_ms, first_tick_time_ms,
        last_tick_time_ms, event_count, first_event_id, last_event_id,
        raw_payloads_gzip_base64, uncompressed_payloads_sha256,
        compressed_payloads_sha256, source, synthetic, created_at_ms)
       VALUES (?, 'BTCUSDT.OTC', 0, 60000, 1000, 4000, 4, ?, ?,
               'schema-only-gzip-base64', ?, ?, 'XGLOBAL_ONLY', 0, 5000)""",
    ("batch-1", "entry-1", "exit-2", "1" * 64, "2" * 64),
)

test_ticks = [
    ("entry-1", 1000, 100.0, "b" * 64),
    ("exit-1", 2000, 101.0, "c" * 64),
    ("entry-2", 3000, 102.0, "d" * 64),
    ("exit-2", 4000, 103.0, "e" * 64),
]
for event_id, observed, price, digest in test_ticks:
    connection.execute(
        """INSERT INTO paper_source_ticks
           (source_event_id, batch_id, batch_event_index, asset, observed_at_ms,
            received_at_ms, price, raw_payload, source, synthetic, payload_sha256)
           VALUES (?, 'batch-1', ?, 'BTCUSDT.OTC', ?, ?, ?, ?, 'XGLOBAL_ONLY', 0, ?)""",
        (event_id, test_ticks.index((event_id, observed, price, digest)),
         observed, observed + 1, price, "schema-only-" + event_id, digest),
    )

signal_columns_sql = """
INSERT INTO paper_signals (
  event_id, preregistration_id, asset, timeframe, model_version, model_hash,
  data_source, synthetic, signal, predicted_probability, prediction_time_ms,
  entry_time_ms, expiry_time_ms, settled_time_ms,
  entry_source_event_id, entry_tick_time_ms, entry_payload_sha256, entry_price,
  exit_source_event_id, exit_tick_time_ms, exit_payload_sha256, exit_price,
  payout, outcome, created_at_ms
) VALUES (?, 'schema-test', 'BTCUSDT.OTC', 'M1', 'schema-model', ?, 'XGLOBAL_ONLY',
          0, 'COMPRA', 0.9, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.85, 'WIN', ?)
"""
model_digest = "f" * 64
connection.execute(
    signal_columns_sql,
    ("signal-1", model_digest, 900, 1000, 2000, 2000,
     "entry-1", 1000, "b" * 64, 100.0,
     "exit-1", 2000, "c" * 64, 101.0, 2001),
)

try:
    connection.execute(
        signal_columns_sql,
        ("signal-2", model_digest, 1500, 3000, 4000, 4000,
         "entry-2", 3000, "d" * 64, 102.0,
         "exit-2", 4000, "e" * 64, 103.0, 4001),
    )
except sqlite3.IntegrityError as error:
    if "PAPER_OOS_OVERLAP" not in str(error):
        raise
else:
    raise SystemExit("Database accepted overlapping OOS signals for the same hypothesis")

for table, event_id in [("paper_source_ticks", "entry-1"), ("paper_signals", "signal-1")]:
    try:
        connection.execute(f"DELETE FROM {table} WHERE " +
                           ("source_event_id" if table == "paper_source_ticks" else "event_id") +
                           " = ?", (event_id,))
    except sqlite3.IntegrityError:
        pass
    else:
        raise SystemExit(f"Append-only DELETE guard failed for {table}")

print("PAPER_SCHEMA_SQLITE_VALID: tables, indexes, foreign keys, append-only triggers, settlement payload digest links, and OOS overlap guard parsed.")
