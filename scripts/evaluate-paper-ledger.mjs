#!/usr/bin/env node
/**
 * Offline evaluator for an append-only PAPER ledger.
 * Reads only observed XGlobal OOS settlements. It never creates trades or data.
 */
import fs from "node:fs";

const ALLOWED_ASSETS = new Set([
  "ADAUSDT.OTC", "BTCUSDT.OTC", "ETHUSDT.OTC", "SOLUSDT.OTC",
  "XRPUSDT.OTC", "EURUSD.OTC", "GBPUSD.OTC", "EURGBP.OTC",
  "USDJPY.OTC", "GOOGLUSDT.OTC"
]);
const ALLOWED_TIMEFRAMES = new Set(["M1", "M5", "M15", "M30", "H1"]);
const ALPHA_FAMILY = 0.05;
const DEFAULT_MIN_SAMPLE = 100;

// Peter J. Acklam's inverse-normal approximation; used for one-sided
// Bonferroni-adjusted Wilson lower confidence bounds.
function inverseNormalCdf(p) {
  if (!(p > 0 && p < 1)) throw new RangeError("normal quantile probability must be in (0, 1)");
  const a = [-39.6968302866538, 220.946098424521, -275.928510446969,
    138.357751867269, -30.6647980661472, 2.50662827745924];
  const b = [-54.4760987982241, 161.585836858041, -155.698979859887,
    66.8013118877197, -13.2806815528857];
  const c = [-0.00778489400243029, -0.322396458041136, -2.40075827716184,
    -2.54973253934373, 4.37466414146497, 2.93816398269878];
  const d = [0.00778469570904146, 0.32246712907004, 2.445134137143,
    3.75440866190742];
  const low = 0.02425;
  const high = 1 - low;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > high) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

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

function wilsonLowerBound(wins, decisive, z) {
  if (!decisive) return null;
  const p = wins / decisive;
  const z2 = z * z;
  const denominator = 1 + z2 / decisive;
  const center = p + z2 / (2 * decisive);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * decisive)) / decisive);
  return (center - margin) / denominator;
}

function summarize(rows, minSample, familySize = 1) {
  const wins = rows.filter(row => row.outcome === "WIN").length;
  const losses = rows.filter(row => row.outcome === "LOSS").length;
  const ties = rows.filter(row => row.outcome === "TIE").length;
  const decisive = wins + losses;
  if (!decisive) {
    return {
      records: rows.length, wins, losses, ties, decisive,
      accuracy: null, wilson_95_lower: null, bonferroni_wilson_lower: null, brier: null,
      ece_10_bins: null, realized_roi_per_decisive_trade: null,
      mean_predicted_ev: null, min_sample: minSample,
      candidate_80pct_gate_pass: false
    };
  }

  const decisiveRows = rows.filter(row => row.outcome !== "TIE");
  const accuracy = wins / decisive;
  const brier = decisiveRows.reduce((sum, row) => {
    const actual = row.outcome === "WIN" ? 1 : 0;
    return sum + (row.predicted_probability - actual) ** 2;
  }, 0) / decisive;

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
  const lower = wilsonLowerBound(wins, decisive);
  const pass = decisive >= minSample && lower >= 0.80 && roi > 0 && predictedEv > 0;

  return {
    records: rows.length, wins, losses, ties, decisive,
    accuracy,
    wilson_95_lower: lower,
    brier,
    ece_10_bins: ece,
    calibration_bins: calibrationBins,
    realized_roi_per_decisive_trade: roi,
    max_drawdown_in_stake_units: maxDrawdown,
    max_consecutive_losses: maxLosingStreak,
    mean_predicted_ev: predictedEv,
    min_sample: minSample,
    candidate_80pct_gate_pass: pass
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
      "event_id", "asset", "timeframe", "model_version", "model_hash",
      "evaluation_partition", "data_source", "signal", "outcome",
      "entry_source_event_id", "exit_source_event_id"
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
if (!input) {
  console.error("Usage: node scripts/evaluate-paper-ledger.mjs <actual-oos-ledger.jsonl> [minimum-decisive-sample]");
  process.exit(2);
}
if (!fs.existsSync(input)) fail(`Ledger file not found: ${input}`);
const minSample = process.argv[3] === undefined ? DEFAULT_MIN_SAMPLE : Number(process.argv[3]);
if (!Number.isSafeInteger(minSample) || minSample < 1) fail("minimum-decisive-sample must be a positive integer");

const rows = loadLedger(input);
if (!rows.length) fail("Ledger contains no settled OOS rows");

const groups = new Map();
for (const row of rows) {
  const key = [row.asset, row.timeframe, row.model_version, row.model_hash].join("|");
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(row);
}
const grouped = Array.from(groups.entries()).map(([key, groupRows]) => ({
  key,
  ...summarize(groupRows, minSample)
}));
const overall = summarize(rows, minSample);
const exploratoryGroupsPassing = grouped.filter(group => group.candidate_80pct_gate_pass).length;

console.log(JSON.stringify({
  report: "TITAN_PAPER_OOS_EVALUATION",
  certification_status: "NOT_CERTIFIED",
  independent_review_required: true,
  candidate_groups_meeting_bonferroni_adjusted_gate: exploratoryGroupsPassing,
  certification_eligible: false,
  multiple_testing_adjustment: "NOT_APPLIED",
  note: "Per-group 80% gates are exploratory only. No multiple-testing correction or independent review is applied here; this evaluator cannot certify a model, authorize live execution, or turn missing data into a signal.",
  input_file: input,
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
