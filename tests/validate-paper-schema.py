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

print("PAPER_SCHEMA_SQLITE_VALID: tables, indexes, foreign keys, and append-only triggers parsed.")
