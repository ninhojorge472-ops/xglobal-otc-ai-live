#!/usr/bin/env node
/**
 * Deterministic offline settlement replay.
 * Inputs must be actual, observed XGlobal capture and actually issued OOS PAPER signals.
 * This tool creates no market data, signals, trades, or orders.
 */
import fs from "node:fs";
import { createHash } from "node:crypto";

const ALLOWED_ASSETS = new Set([
  "ADAUSDT.OTC", "BTCUSDT.OTC", "ETHUSDT.OTC", "SOLUSDT.OTC",
  "XRPUSDT.OTC", "EURUSD.OTC", "GBPUSD.OTC", "EURGBP.OTC",
  "USDJPY.OTC", "GOOGLUSDT.OTC"
]);
const ALLOWED_TIMEFRAMES = new Set(["M1", "M5", "M15", "M30", "H1"]);
const MAX_TICK_AGE_MS = 25_000;
const MAX_ALIGNMENT_MS = 120_000;

function fail(message) {
  console.error(JSON.stringify({ status: "REPLAY_REJECTED", error: message }));
  process.exit(2);
}

function readJsonl(path, label) {
  let source;
  try { source = fs.readFileSync(path, "utf8"); }
  catch { fail(`${label}: cannot read input file`); }
  const lines = source.split(/\r?\n/).filter(line => line.trim());
  return lines.map((line, index) => {
    try { return JSON.parse(line); }
    catch { fail(`${label} line ${index + 1}: invalid JSON`); }
  });
}

function isPositiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function validateTicks(rows) {
  const ids = new Set();
  const assetTimes = new Set();
  const lastTimeByAsset = new Map();
  const ticksByAsset = new Map();

  rows.forEach((tick, index) => {
    const line = index + 1;
    if (typeof tick.source_event_id !== "string" || !tick.source_event_id.trim()) {
      fail(`ticks line ${line}: missing source_event_id`);
    }
    if (ids.has(tick.source_event_id)) fail(`ticks line ${line}: duplicate source_event_id`);
    ids.add(tick.source_event_id);
    if (!ALLOWED_ASSETS.has(tick.asset)) fail(`ticks line ${line}: unauthorized asset`);
    if (tick.data_source !== "XGLOBAL_ONLY" || tick.synthetic !== false) {
      fail(`ticks line ${line}: only real XGLOBAL_ONLY observations are accepted`);
    }
    if (!isPositiveInteger(tick.observed_at_ms) || !isPositiveInteger(tick.received_at_ms)) {
      fail(`ticks line ${line}: invalid observation/receive timestamp`);
    }
    if (!Number.isFinite(tick.price) || tick.price <= 0) fail(`ticks line ${line}: invalid price`);
    if (typeof tick.payload_sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(tick.payload_sha256)) {
      fail(`ticks line ${line}: missing raw payload SHA-256`);
    }
    if (typeof tick.raw_payload !== "string" || !tick.raw_payload.length) {
      fail(`ticks line ${line}: missing exact raw WebSocket payload bytes`);
    }
    const calculatedPayloadHash = createHash("sha256").update(tick.raw_payload, "utf8").digest("hex");
    if (calculatedPayloadHash !== tick.payload_sha256.toLowerCase()) {
      fail(`ticks line ${line}: raw payload SHA-256 mismatch`);
    }
    let rawMessage;
    try { rawMessage = JSON.parse(tick.raw_payload); }
    catch { fail(`ticks line ${line}: raw payload is not valid JSON`); }
    const rawPair = String(rawMessage?.payload?.pair || "").trim().toUpperCase();
    const rawPrice = Number(rawMessage?.payload?.closePrice);
    const rawTime = Number(rawMessage?.payload?.time);
    if (rawMessage?.event !== "symbol.price.update" || rawPair !== tick.asset ||
        rawPrice !== tick.price || rawTime !== tick.observed_at_ms) {
      fail(`ticks line ${line}: outer tick fields do not match exact raw XGlobal payload`);
    }
    if (tick.received_at_ms < tick.observed_at_ms ||
        tick.received_at_ms - tick.observed_at_ms > MAX_TICK_AGE_MS) {
      fail(`ticks line ${line}: stale tick or receive clock precedes observation`);
    }
    const timeKey = `${tick.asset}|${tick.observed_at_ms}`;
    if (assetTimes.has(timeKey)) fail(`ticks line ${line}: duplicate asset/timestamp observation`);
    assetTimes.add(timeKey);
    const previous = lastTimeByAsset.get(tick.asset) || 0;
    if (tick.observed_at_ms <= previous) {
      fail(`ticks line ${line}: out-of-order or non-monotonic tick for ${tick.asset}`);
    }
    lastTimeByAsset.set(tick.asset, tick.observed_at_ms);
    if (!ticksByAsset.has(tick.asset)) ticksByAsset.set(tick.asset, []);
    ticksByAsset.get(tick.asset).push(tick);
  });
  return ticksByAsset;
}

function validateSignals(rows) {
  const ids = new Set();
  rows.forEach((signal, index) => {
    const line = index + 1;
    if (typeof signal.event_id !== "string" || !signal.event_id.trim()) {
      fail(`signals line ${line}: missing event_id`);
    }
    if (ids.has(signal.event_id)) fail(`signals line ${line}: duplicate event_id`);
    ids.add(signal.event_id);
    if (!ALLOWED_ASSETS.has(signal.asset)) fail(`signals line ${line}: unauthorized asset`);
    if (!ALLOWED_TIMEFRAMES.has(signal.timeframe)) fail(`signals line ${line}: unsupported timeframe`);
    if (typeof signal.preregistration_id !== "string" || !signal.preregistration_id.trim()) {
      fail(`signals line ${line}: missing preregistration_id`);
    }
    if (signal.evaluation_partition !== "OOS" || signal.data_source !== "XGLOBAL_ONLY" ||
        signal.synthetic !== false) {
      fail(`signals line ${line}: only preregistered real XGlobal OOS PAPER signals are accepted`);
    }
    if (!["COMPRA", "VENDA"].includes(signal.signal)) fail(`signals line ${line}: non-directional signal`);
    if (typeof signal.model_version !== "string" || !signal.model_version.trim() ||
        typeof signal.model_hash !== "string" || !/^[a-f0-9]{64}$/i.test(signal.model_hash)) {
      fail(`signals line ${line}: missing model identity/hash`);
    }
    if (!Number.isFinite(signal.predicted_probability) ||
        signal.predicted_probability < 0 || signal.predicted_probability > 1) {
      fail(`signals line ${line}: invalid predicted_probability`);
    }
    if (!Number.isFinite(signal.payout) || signal.payout <= 0 || signal.payout > 1) {
      fail(`signals line ${line}: invalid payout`);
    }
    if (!isPositiveInteger(signal.prediction_time_ms) ||
        !isPositiveInteger(signal.entry_time_ms) ||
        !isPositiveInteger(signal.expiry_time_ms) ||
        !(signal.prediction_time_ms <= signal.entry_time_ms &&
          signal.entry_time_ms < signal.expiry_time_ms)) {
      fail(`signals line ${line}: invalid prediction/entry/expiry chronology`);
    }
  });
  return ids;
}

function firstTickAtOrAfter(ticks, targetTime, label, eventId) {
  const tick = ticks.find(item => item.observed_at_ms >= targetTime);
  if (!tick || tick.observed_at_ms - targetTime > MAX_ALIGNMENT_MS) {
    fail(`signal ${eventId}: no fresh ${label} XGlobal tick within ${MAX_ALIGNMENT_MS}ms`);
  }
  return tick;
}

function settle(signal, ticks) {
  const entry = firstTickAtOrAfter(ticks, signal.entry_time_ms, "entry", signal.event_id);
  const exit = firstTickAtOrAfter(ticks, signal.expiry_time_ms, "expiry", signal.event_id);
  if (exit.observed_at_ms <= entry.observed_at_ms) {
    fail(`signal ${signal.event_id}: settlement tick is not after entry tick`);
  }
  const outcome = exit.price === entry.price ? "TIE" :
    signal.signal === "COMPRA"
      ? (exit.price > entry.price ? "WIN" : "LOSS")
      : (exit.price < entry.price ? "WIN" : "LOSS");

  return {
    event_id: signal.event_id,
    preregistration_id: signal.preregistration_id,
    asset: signal.asset,
    timeframe: signal.timeframe,
    model_version: signal.model_version,
    model_hash: signal.model_hash,
    evaluation_partition: "OOS",
    data_source: "XGLOBAL_ONLY",
    synthetic: false,
    signal: signal.signal,
    predicted_probability: signal.predicted_probability,
    prediction_time_ms: signal.prediction_time_ms,
    entry_time_ms: signal.entry_time_ms,
    expiry_time_ms: signal.expiry_time_ms,
    settled_time_ms: exit.received_at_ms,
    entry_price: entry.price,
    exit_price: exit.price,
    entry_tick_time_ms: entry.observed_at_ms,
    exit_tick_time_ms: exit.observed_at_ms,
    entry_source_event_id: entry.source_event_id,
    entry_payload_sha256: entry.payload_sha256,
    exit_source_event_id: exit.source_event_id,
    exit_payload_sha256: exit.payload_sha256,
    payout: signal.payout,
    outcome
  };
}

const [ticksPath, signalsPath] = process.argv.slice(2);
if (!ticksPath || !signalsPath) {
  console.error("Usage: node scripts/replay-paper-ledger.mjs <observed-xglobal-ticks.jsonl> <issued-oos-paper-signals.jsonl>");
  process.exit(2);
}
const tickRows = readJsonl(ticksPath, "ticks");
const signalRows = readJsonl(signalsPath, "signals");
if (!tickRows.length || !signalRows.length) fail("both inputs must contain actual records");
const ticksByAsset = validateTicks(tickRows);
validateSignals(signalRows);

const settled = signalRows.map(signal => {
  const ticks = ticksByAsset.get(signal.asset) || [];
  if (!ticks.length) fail(`signal ${signal.event_id}: no source ticks for asset`);
  return settle(signal, ticks);
});

// JSONL is written to stdout only. No file, database, order, or market data is created.
for (const row of settled) process.stdout.write(`${JSON.stringify(row)}\n`);
console.error(JSON.stringify({
  status: "REPLAY_SETTLED",
  input_ticks: tickRows.length,
  input_signals: signalRows.length,
  settled_signals: settled.length,
  governance: { data_source: "XGLOBAL_ONLY", synthetic_data: "PROHIBITED", real_orders: 0, live_execution: "DISABLED" }
}));
