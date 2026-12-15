#!/usr/bin/env python3
"""Validate PAPER D1/SQLite schema syntax and append-only guard presence; inserts no market data."""
import pathlib
import sqlite3

schema_path = pathlib.Path("backend/cloudflare/migrations/paper-ledger-schema.sql")
schema = schema_path.read_text(encoding="utf-8")
connection = sqlite3.connect(":memory:")
connection.executescript(schema)

expected_tables = {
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

print("PAPER_SCHEMA_SQLITE_VALID: tables, indexes, foreign keys, append-only triggers, settlement payload digest links, and OOS overlap guard parsed.")
