import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// TEST_FIXTURE_ONLY: dados artificiais exclusivos para testar o software.
// Nunca representam evidência de mercado e nunca são gravados em evidence/.

const evaluator = path.resolve("scripts/evaluate-paper-ledger.mjs");

function runFixture(mutator = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "TEST_FIXTURE_ONLY-titan-"));

  try {
    const manifest = {
      preregistration_id: "test-prereg-001",
      protocol_version: "test-v1",
      registered_at_ms: 1000,
      oos_start_ms: 1500,
      oos_end_ms: 5000,
      hypotheses: [{
        asset: "ADAUSDT.OTC",
        timeframe: "M1",
        model_version: "test-model-v1",
        model_hash: "a".repeat(64),
        baseline_probability: 0.5,
        max_ece: 0.25
      }]
    };

    const row = {
      event_id: "test-event-001",
      preregistration_id: "test-prereg-001",
      asset: "ADAUSDT.OTC",
      timeframe: "M1",
      model_version: "test-model-v1",
      model_hash: "a".repeat(64),
      evaluation_partition: "OOS",
      data_source: "XGLOBAL_ONLY",
      synthetic: false,
      signal: "COMPRA",
      outcome: "WIN",
      predicted_probability: 0.8,
      payout: 0.85,
      prediction_time_ms: 2000,
      entry_time_ms: 2100,
      expiry_time_ms: 3000,
      settled_time_ms: 3100,
      entry_tick_time_ms: 2100,
      exit_tick_time_ms: 3000,
      entry_price: 1,
      exit_price: 2,
      entry_source_event_id: "test-tick-entry-001",
      exit_source_event_id: "test-tick-exit-001",
      entry_payload_sha256: "b".repeat(64),
      exit_payload_sha256: "c".repeat(64)
    };

    mutator(row);

    const manifestPath = path.join(dir, "manifest.json");
    const ledgerPath = path.join(dir, "ledger.jsonl");

    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    fs.writeFileSync(ledgerPath, JSON.stringify(row) + "\n");

    return spawnSync(
      process.execPath,
      [evaluator, ledgerPath, manifestPath, "1"],
      { encoding: "utf8" }
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("aceita ledger estruturalmente válido sem certificar", () => {
  const result = runFixture();

  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);

  assert.equal(report.report, "TITAN_PAPER_OOS_EVALUATION");
  assert.equal(report.certification_status, "NOT_CERTIFIED");
  assert.equal(report.certification_eligible, false);
  assert.equal(report.total_records, 1);
  assert.equal(report.governance.real_orders, 0);
  assert.equal(report.governance.live_execution, "DISABLED");
});

test("rejeita explicitamente dados sintéticos", () => {
  const result = runFixture(row => {
    row.synthetic = true;
  });

  assert.equal(result.status, 2);
  const error = JSON.parse(result.stderr);

  assert.equal(error.status, "INVALID_LEDGER");
  assert.match(error.error, /only observed, non-synthetic XGlobal data is accepted/);
});

test("rejeita resultado incompatível com os preços observados", () => {
  const result = runFixture(row => {
    row.outcome = "LOSS";
  });

  assert.equal(result.status, 2);
  const error = JSON.parse(result.stderr);

  assert.equal(error.status, "INVALID_LEDGER");
  assert.match(error.error, /outcome does not match signal direction and observed prices/);
});
