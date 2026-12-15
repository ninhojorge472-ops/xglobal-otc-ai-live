#!/usr/bin/env node
/**
 * Pack verified observed XGlobal ticks into immutable per-asset/minute gzip batches.
 * Input is actual capture JSONL from the read-only feed. No market data is generated.
 * Output is a compact JSONL stream suitable for a future isolated PAPER D1 binding.
 */
import fs from "node:fs";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import readline from "node:readline";

const ALLOWED_ASSETS = new Set([
  "ADAUSDT.OTC", "BTCUSDT.OTC", "ETHUSDT.OTC", "SOLUSDT.OTC",
  "XRPUSDT.OTC", "EURUSD.OTC", "GBPUSD.OTC", "EURGBP.OTC",
  "USDJPY.OTC", "GOOGLUSDT.OTC"
]);
const sha256 = value => createHash("sha256").update(value).digest("hex");
const input = process.argv[2];
if (!input) {
  console.error("Usage: node scripts/pack-paper-tick-batches.mjs <observed-xglobal-ticks.jsonl>");
  process.exit(2);
}

const groups = new Map();
const seenIds = new Set();
const seenAssetTimes = new Set();
const lastTimeByAsset = new Map();
const rl = readline.createInterface({ input: fs.createReadStream(input), crlfDelay: Infinity });
let lineNo = 0;

for await (const line of rl) {
  lineNo += 1;
  if (!line.trim()) continue;
  let tick;
  try { tick = JSON.parse(line); }
  catch { throw new Error(`Line ${lineNo}: invalid JSON`); }

  if (typeof tick.source_event_id !== "string" || !tick.source_event_id.trim() ||
      seenIds.has(tick.source_event_id)) throw new Error(`Line ${lineNo}: missing/duplicate source_event_id`);
  if (!ALLOWED_ASSETS.has(tick.asset)) throw new Error(`Line ${lineNo}: unauthorized asset`);
  if (tick.data_source !== "XGLOBAL_ONLY" || tick.synthetic !== false) {
    throw new Error(`Line ${lineNo}: only observed XGLOBAL_ONLY non-synthetic ticks are accepted`);
  }
  if (!Number.isSafeInteger(tick.observed_at_ms) || tick.observed_at_ms <= 0 ||
      !Number.isSafeInteger(tick.received_at_ms) || tick.received_at_ms < tick.observed_at_ms ||
      tick.received_at_ms - tick.observed_at_ms > 25_000) {
    throw new Error(`Line ${lineNo}: invalid/stale observation timestamps`);
  }
  if (!Number.isFinite(tick.price) || tick.price <= 0 ||
      typeof tick.raw_payload !== "string" || !tick.raw_payload.length ||
      typeof tick.payload_sha256 !== "string" ||
      sha256(tick.raw_payload) !== tick.payload_sha256.toLowerCase()) {
    throw new Error(`Line ${lineNo}: invalid price or raw-payload SHA-256 mismatch`);
  }
  let rawMessage;
  try { rawMessage = JSON.parse(tick.raw_payload); }
  catch { throw new Error(`Line ${lineNo}: raw payload is not valid JSON`); }
  const rawPair = String(rawMessage?.payload?.pair || "").trim().toUpperCase();
  const rawPrice = Number(rawMessage?.payload?.closePrice);
  const rawTime = Number(rawMessage?.payload?.time);
  if (rawMessage?.event !== "symbol.price.update" || rawPair !== tick.asset ||
      rawPrice !== tick.price || rawTime !== tick.observed_at_ms) {
    throw new Error(`Line ${lineNo}: outer tick fields do not match exact raw XGlobal payload`);
  }
  const previous = lastTimeByAsset.get(tick.asset) || 0;
  if (tick.observed_at_ms <= previous) throw new Error(`Line ${lineNo}: non-monotonic tick chronology`);
  lastTimeByAsset.set(tick.asset, tick.observed_at_ms);

  const assetTimeKey = `${tick.asset}|${tick.observed_at_ms}`;
  if (seenAssetTimes.has(assetTimeKey)) throw new Error(`Line ${lineNo}: duplicate asset/timestamp`);
  seenAssetTimes.add(assetTimeKey);
  seenIds.add(tick.source_event_id);

  const bucketStart = Math.floor(tick.observed_at_ms / 60_000) * 60_000;
  const key = `${tick.asset}|${bucketStart}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(tick);
}

if (!seenIds.size) throw new Error("No observed XGlobal ticks supplied");

const output = [];
for (const [key, ticks] of groups) {
  ticks.sort((a, b) => a.observed_at_ms - b.observed_at_ms);
  const asset = ticks[0].asset;
  const bucketStart = Math.floor(ticks[0].observed_at_ms / 60_000) * 60_000;
  const canonical = ticks.map(tick => JSON.stringify({
    source_event_id: tick.source_event_id,
    asset: tick.asset,
    observed_at_ms: tick.observed_at_ms,
    received_at_ms: tick.received_at_ms,
    price: tick.price,
    raw_payload: tick.raw_payload,
    payload_sha256: tick.payload_sha256,
    data_source: tick.data_source,
    synthetic: tick.synthetic
  })).join("\n") + "\n";
  const compressed = gzipSync(Buffer.from(canonical, "utf8"), { level: 9, mtime: 0 });
  const digest = sha256(canonical);
  const compressedDigest = sha256(compressed);
  const batchId = sha256(`${key}|${digest}`);
  output.push({
    batch_id: batchId,
    asset,
    bucket_start_ms: bucketStart,
    bucket_end_ms: bucketStart + 60_000,
    first_tick_time_ms: ticks[0].observed_at_ms,
    last_tick_time_ms: ticks.at(-1).observed_at_ms,
    event_count: ticks.length,
    first_event_id: ticks[0].source_event_id,
    last_event_id: ticks.at(-1).source_event_id,
    raw_payloads_gzip_base64: compressed.toString("base64"),
    uncompressed_payloads_sha256: digest,
    compressed_payloads_sha256: compressedDigest,
    source: "XGLOBAL_ONLY",
    synthetic: false,
    created_at_ms: Math.max(...ticks.map(tick => tick.received_at_ms))
  });
}
output.sort((a, b) => a.asset.localeCompare(b.asset) || a.bucket_start_ms - b.bucket_start_ms);
for (const batch of output) process.stdout.write(JSON.stringify(batch) + "\n");
process.stderr.write(JSON.stringify({
  status: "BATCHES_PACKED",
  observed_ticks: seenIds.size,
  batch_rows: output.length,
  compression_ratio: Number((output.reduce((n, b) => n + Buffer.from(b.raw_payloads_gzip_base64, "base64").length, 0) /
    Math.max(1, [...groups.values()].reduce((n, ticks) => n + ticks.reduce((m, t) => m + Buffer.byteLength(t.raw_payload), 0), 0))).toFixed(4))
}) + "\n");
