#!/usr/bin/env node
/**
 * Offline evaluator for an append-only PAPER ledger.
 * Reads only observed XGlobal OOS settlements. It never creates trades or data.
 */
import fs from "node:fs";
import { createHash } from "node:crypto";
import { assertSequentialSettlements, brierScore, brierSkillScore, inverseNormalCdf, passesCalibrationGate, wilsonLowerBound } from "./statistics.mjs";

const ALLOWED_ASSETS = new Set([
  "ADAUSDT.OTC", "BTCUSDT.OTC", "ETHUSDT.OTC", "SOLUSDT.OTC",
  "XRPUSDT.OTC", "EURUSD.OTC", "GBPUSD.OTC", "EURGBP.OTC",
  "USDJPY.OTC", "GOOGLUSDT.OTC"
]);
const ALLOWED_TIMEFRAMES = new Set(["M1", "M5", "M15", "M30", "H1"]);
const ALPHA_FAMILY = 0.05;
const DEFAULT_MIN_SAMPLE = 100;

function fail(message) {
  console.error(JSON.stringify({ status: "INVALID_LEDGER", error: message }));
  process.exit(2);
}

function finitePositive(value) {
  return Number.isFinite(Number(value)) && Number(value) > 0;
}

function expectedOutcome(signal, entryPrice, exitPrice) {
  if (exitPrice === entryPrice) return "TIE";
  if (signal === "COMPRA") return exitPrice > entryPrice ? "WIN" : "LOSS";
  return exitPrice < entryPrice ? "WIN" : "LOSS";
}

function summarize(rows, minSample, familySize = 1, maxEce = null) {
  const wins = rows.filter(row => row.outcome === "WIN").length;
  const losses = rows.filter(row => row.outcome === "LOSS").length;
  const ties = rows.filter(row => row.outcome === "TIE").length;
  const decisive = wins + losses;
  if (!decisive) {
    return {
      records: rows.length, wins, losses, ties, decisive,
      accuracy: null, wilson_95_lower: null, bonferroni_wilson_lower: null,
      brier: null, baseline_brier: null, brier_skill_score: null,
      ece_10_bins: null, realized_roi_per_decisive_trade: null,
      mean_predicted_ev: null, min_sample: minSample, max_ece_preregistered: maxEce,
      multiple_testing_family_size: familySize,
      confidence_bounds_reported: false,
      candidate_positive_ev_screen: false
    };
  }

  const decisiveRows = rows.filter(row => row.outcome !== "TIE");
  const accuracy = wins / decisive;
  const actuals = decisiveRows.map(row => row.outcome === "WIN" ? 1 : 0);
  const brier = brierScore(decisiveRows.map(row => row.predicted_probability), actuals);
  // Reference probabilities are locked in the preregistration before OOS.
  const baselineBrier = brierScore(decisiveRows.map(row => row.baseline_probability), actuals);
  const brierSkill = brierSkillScore(brier, baselineBrier);

  const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, y: 0 }));
  for (const row of decisiveRows) {
    const index = Math.min(9, Math.floor(row.predicted_probability * 10));
    bins[index].n += 1;
    bins[index].p += row.predicted_probability;
    bins[index].y += row.outcome === "WIN" ? 1 : 0;
  }
  const ece = bins.reduce((sum, bin) => {
    if (!bin.n) return sum;
    return sum + (bin.n / decisive) * Math.abs(bin.p / bin.n - bin.y / bin.n);
  }, 0);
  const calibrationBins = bins.map((bin, index) => ({
    lower_probability: index / 10,
    upper_probability: (index + 1) / 10,
    count: bin.n,
    mean_predicted_probability: bin.n ? bin.p / bin.n : null,
    observed_win_rate: bin.n ? bin.y / bin.n : null
  }));

  const chronological = [...decisiveRows].sort((a, b) => a.settled_time_ms - b.settled_time_ms);
  let cumulativeNet = 0;
  let peakNet = 0;
  let maxDrawdown = 0;
  let losingStreak = 0;
  let maxLosingStreak = 0;
  for (const row of chronological) {
    const net = row.outcome === "WIN" ? row.payout : -1;
    cumulativeNet += net;
    peakNet = Math.max(peakNet, cumulativeNet);
    maxDrawdown = Math.max(maxDrawdown, peakNet - cumulativeNet);
    losingStreak = row.outcome === "LOSS" ? losingStreak + 1 : 0;
    maxLosingStreak = Math.max(maxLosingStreak, losingStreak);
  }

  const realizedNet = decisiveRows.reduce((sum, row) =>
    sum + (row.outcome === "WIN" ? row.payout : -1), 0);
  const predictedEv = decisiveRows.reduce((sum, row) =>
    sum + row.predicted_probability * row.payout - (1 - row.predicted_probability), 0) / decisive;
  const roi = realizedNet / decisive;
  const lower = wilsonLowerBound(wins, decisive, inverseNormalCdf(1 - ALPHA_FAMILY / 2));
  const adjustedAlpha = ALPHA_FAMILY / familySize;
  const adjustedZ = inverseNormalCdf(1 - adjustedAlpha);
  const adjustedLower = wilsonLowerBound(wins, decisive, adjustedZ);
  // Accuracy and confidence bounds are reported, never forced through a universal
  // percentage floor. Candidate screening uses only criteria fixed in the preregistration.
  const calibrationScreen = maxEce !== null && passesCalibrationGate(ece, maxEce);
  const positiveEvScreen = decisive >= minSample &&
    roi > 0 && predictedEv > 0 && brierSkill > 0 && calibrationScreen;

  return {
    records: rows.length, wins, losses, ties, decisive,
    accuracy,
    wilson_95_lower: lower,
    bonferroni_wilson_lower: adjustedLower,
    multiple_testing_family_size: familySize,
    brier,
    baseline_brier: baselineBrier,
    brier_skill_score: brierSkill,
    ece_10_bins: ece,
    calibration_bins: calibrationBins,
    realized_roi_per_decisive_trade: roi,
    max_drawdown_in_stake_units: maxDrawdown,
    max_consecutive_losses: maxLosingStreak,
    mean_predicted_ev: predictedEv,
    min_sample: minSample,
    max_ece_preregistered: maxEce,
    calibration_screen: calibrationScreen,
    confidence_bounds_reported: true,
    candidate_positive_ev_screen: positiveEvScreen
  };
}

function hypothesisKey(item) {
  return [item.asset, item.timeframe, item.model_version, String(item.model_hash).toLowerCase()].join("|");
}

function loadPreregistration(path) {
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path, "utf8")); }
  catch { fail("Invalid or unreadable preregistration manifest JSON"); }
  if (typeof manifest.preregistration_id !== "string" || !manifest.preregistration_id.trim()) {
    fail("Preregistration manifest requires preregistration_id");
  }
  if (typeof manifest.protocol_version !== "string" || !manifest.protocol_version.trim()) {
    fail("Preregistration manifest requires protocol_version");
  }
  if (!Number.isSafeInteger(manifest.registered_at_ms) ||
      !Number.isSafeInteger(manifest.oos_start_ms) ||
      !Number.isSafeInteger(manifest.oos_end_ms) ||
      !(manifest.registered_at_ms > 0 &&
        manifest.registered_at_ms < manifest.oos_start_ms &&
        manifest.oos_start_ms < manifest.oos_end_ms)) {
    fail("Preregistration timestamps must prove registration before the untouched OOS window");
  }
  if (!Array.isArray(manifest.hypotheses) || manifest.hypotheses.length < 1) {
    fail("Preregistration manifest must enumerate the complete hypothesis family");
  }
  const family = new Set();
  const baselineByHypothesis = new Map();
  const maxEceByHypothesis = new Map();
  for (const [index, item] of manifest.hypotheses.entries()) {
    if (!ALLOWED_ASSETS.has(item.asset) || !ALLOWED_TIMEFRAMES.has(item.timeframe) ||
        typeof item.model_version !== "string" || !item.model_version.trim() ||
        typeof item.model_hash !== "string" || !/^[a-f0-9]{64}$/i.test(item.model_hash) ||
        !Number.isFinite(item.baseline_probability) || item.baseline_probability <= 0 || item.baseline_probability >= 1 ||
        !Number.isFinite(item.max_ece) || item.max_ece < 0 || item.max_ece > 1) {
      fail(`Preregistration hypothesis ${index + 1} has invalid asset/timeframe/model identity`);
    }
    const key = hypothesisKey(item);
    if (family.has(key)) fail(`Preregistration manifest contains duplicate hypothesis ${key}`);
    family.add(key);
    baselineByHypothesis.set(key, item.baseline_probability);
    maxEceByHypothesis.set(key, item.max_ece);
  }
  const raw = fs.readFileSync(path);
  return {
    manifest,
    family,
    baselineByHypothesis,
    maxEceByHypothesis,
    sha256: createHash("sha256").update(raw).digest("hex")
  };
}

function loadLedger(path) {
  const source = fs.readFileSync(path, "utf8");
  const lines = source.split(/\r?\n/).filter(line => line.trim().length);
  const seen = new Set();
  const rows = [];

  for (let index = 0; index < lines.length; index += 1) {
    let row;
    try { row = JSON.parse(lines[index]); }
    catch { fail(`Line ${index + 1}: invalid JSON`); }

    const line = index + 1;
    const requiredStrings = [
      "event_id", "preregistration_id", "asset", "timeframe", "model_version", "model_hash",
      "evaluation_partition", "data_source", "signal", "outcome",
      "entry_source_event_id", "entry_payload_sha256", "exit_source_event_id", "exit_payload_sha256"
    ];
    for (const key of requiredStrings) {
      if (typeof row[key] !== "string" || !row[key].trim()) fail(`Line ${line}: missing ${key}`);
    }
    if (seen.has(row.event_id)) fail(`Line ${line}: duplicate event_id ${row.event_id}`);
    seen.add(row.event_id);

    if (!ALLOWED_ASSETS.has(row.asset)) fail(`Line ${line}: unauthorized asset ${row.asset}`);
    if (!ALLOWED_TIMEFRAMES.has(row.timeframe)) fail(`Line ${line}: unsupported timeframe ${row.timeframe}`);
    if (row.evaluation_partition !== "OOS") fail(`Line ${line}: only untouched OOS rows may be evaluated`);
    if (row.data_source !== "XGLOBAL_ONLY" || row.synthetic !== false) {
      fail(`Line ${line}: only observed, non-synthetic XGlobal data is accepted`);
    }
    if (!/^[a-f0-9]{64}$/i.test(row.model_hash)) fail(`Line ${line}: model_hash must be a full SHA-256 hex digest`);
    if (!/^[a-f0-9]{64}$/i.test(row.entry_payload_sha256) ||
        !/^[a-f0-9]{64}$/i.test(row.exit_payload_sha256)) {
      fail(`Line ${line}: source tick payload digests must be full SHA-256 hex values`);
    }
    if (!["COMPRA", "VENDA"].includes(row.signal)) fail(`Line ${line}: only settled directional PAPER signals are eligible`);
    if (!["WIN", "LOSS", "TIE"].includes(row.outcome)) fail(`Line ${line}: invalid outcome`);
    if (!Number.isFinite(row.predicted_probability) ||
        row.predicted_probability < 0 || row.predicted_probability > 1) {
      fail(`Line ${line}: predicted_probability must be between 0 and 1`);
    }
    if (!Number.isFinite(row.payout) || row.payout <= 0 || row.payout > 1) {
      fail(`Line ${line}: payout must be a decimal in (0, 1]`);
    }
    for (const key of ["prediction_time_ms", "entry_time_ms", "expiry_time_ms", "settled_time_ms",
      "entry_tick_time_ms", "exit_tick_time_ms"]) {
      if (!Number.isSafeInteger(row[key]) || row[key] <= 0) fail(`Line ${line}: invalid ${key}`);
    }
    if (!(row.prediction_time_ms <= row.entry_time_ms &&
          row.entry_time_ms <= row.expiry_time_ms &&
          row.expiry_time_ms <= row.settled_time_ms)) {
      fail(`Line ${line}: prediction/entry/expiry/settlement timestamps are not chronological`);
    }
    if (Math.abs(row.entry_tick_time_ms - row.entry_time_ms) > 120_000 ||
        Math.abs(row.exit_tick_time_ms - row.expiry_time_ms) > 120_000 ||
        row.entry_source_event_id === row.exit_source_event_id) {
      fail(`Line ${line}: source ticks are not aligned with entry/expiry or reuse the same event ID`);
    }
    if (!finitePositive(row.entry_price) || !finitePositive(row.exit_price)) {
      fail(`Line ${line}: entry_price and exit_price must be positive finite values`);
    }
    const derived = expectedOutcome(row.signal, Number(row.entry_price), Number(row.exit_price));
    if (derived !== row.outcome) fail(`Line ${line}: outcome does not match signal direction and observed prices`);

    rows.push({
      ...row,
      predicted_probability: Number(row.predicted_probability),
      payout: Number(row.payout),
      entry_price: Number(row.entry_price),
      exit_price: Number(row.exit_price)
    });
  }
  return rows;
}

const input = process.argv[2];
const manifestPath = process.argv[3];
if (!input || !manifestPath) {
  console.error("Usage: node scripts/evaluate-paper-ledger.mjs <actual-oos-ledger.jsonl> <locked-preregistration.json> [minimum-decisive-sample]");
  process.exit(2);
}
if (!fs.existsSync(input)) fail(`Ledger file not found: ${input}`);
if (!fs.existsSync(manifestPath)) fail(`Preregistration manifest not found: ${manifestPath}`);
const minSample = process.argv[4] === undefined ? DEFAULT_MIN_SAMPLE : Number(process.argv[4]);
if (!Number.isSafeInteger(minSample) || minSample < 1) fail("minimum-decisive-sample must be a positive integer");

const { manifest, family, baselineByHypothesis, maxEceByHypothesis, sha256: manifestSha256 } = loadPreregistration(manifestPath);
const rows = loadLedger(input);
if (!rows.length) fail("Ledger contains no settled OOS rows");
for (const [index, row] of rows.entries()) {
  if (row.preregistration_id !== manifest.preregistration_id) {
    fail(`Line ${index + 1}: row preregistration_id does not match locked manifest`);
  }
  if (row.prediction_time_ms < manifest.oos_start_ms ||
      row.settled_time_ms > manifest.oos_end_ms) {
    fail(`Line ${index + 1}: row falls outside preregistered OOS window`);
  }
  const key = hypothesisKey(row);
  if (!family.has(key)) {
    fail(`Line ${index + 1}: row hypothesis is not in the preregistered family`);
  }
  row.baseline_probability = baselineByHypothesis.get(key);
  row.max_ece = maxEceByHypothesis.get(key);
}

try {
  assertSequentialSettlements(rows, hypothesisKey);
} catch (error) {
  fail(String(error?.message || error));
}

const groups = new Map();
for (const row of rows) {
  const key = hypothesisKey(row);
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(row);
}
const familySize = family.size;
const grouped = Array.from(groups.entries()).map(([key, groupRows]) => ({
  key,
  ...summarize(groupRows, minSample, familySize, groupRows[0]?.max_ece ?? null)
}));
const overall = summarize(rows, minSample, familySize, null);
const exploratoryGroupsPassing = grouped.filter(group => group.candidate_positive_ev_screen).length;

console.log(JSON.stringify({
  report: "TITAN_PAPER_OOS_EVALUATION",
  certification_status: "NOT_CERTIFIED",
  independent_review_required: true,
  candidate_groups_meeting_positive_ev_screen: exploratoryGroupsPassing,
  certification_eligible: false,
  multiple_testing_adjustment: "BONFERRONI_ONE_SIDED_WILSON_95_PERCENT",
  multiple_testing_family_size: familySize,
  preregistration_id: manifest.preregistration_id,
  preregistration_manifest_sha256: manifestSha256,
  unobserved_preregistered_hypotheses: familySize - groups.size,
  note: "No fixed 80% hit-rate threshold is imposed. Accuracy and Wilson confidence bounds are reported; exploratory candidate screening requires the preregistered calibration ceiling (max_ece), positive payout-adjusted realized and predicted EV, positive Brier skill versus a baseline probability locked before OOS, and the minimum decisive sample. This is not certification. Temporal dependence still requires block/regime analysis and independent review. This evaluator cannot authorize live execution or turn missing data into a signal.",
  input_file: input,
  preregistration_manifest_file: manifestPath,
  total_records: rows.length,
  overall,
  by_asset_timeframe_model: grouped,
  governance: {
    data_source: "XGLOBAL_ONLY",
    evaluation_partition: "OOS",
    synthetic_data: "PROHIBITED",
    real_orders: 0,
    live_execution: "DISABLED"
  }
}, null, 2));
