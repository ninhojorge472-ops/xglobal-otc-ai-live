#!/usr/bin/env node
// Shared read-only XGlobal observation worker used by the 25-hour segmented soak.
// Each invocation is bounded to one GitHub-hosted runner job.
import dns from "node:dns/promises";
import fs from "node:fs";
import { createHash } from "node:crypto";

const symbols = [
  "ADAUSDT.OTC", "BTCUSDT.OTC", "ETHUSDT.OTC", "SOLUSDT.OTC",
  "XRPUSDT.OTC", "EURUSD.OTC", "GBPUSD.OTC", "EURGBP.OTC",
  "USDJPY.OTC", "GOOGLUSDT.OTC"
];
const durationMs = Number(process.env.SOAK_MINUTES) * 60_000;
const segment = Number(process.env.SOAK_SEGMENT || 0);
const deadline = Date.now() + durationMs;
const wsUrl = "wss://symbol-ws.mybrokerdev.com/ws?slot=mybroker-8";
const capturePath = "xglobal-capture-segment-" + segment + ".jsonl";
const captureStream = fs.createWriteStream(capturePath, { flags: "w" });
let capturedTicks = 0;
let captureBackpressureEvents = 0;
let captureError = null;
captureStream.on("error", error => { captureError = error; });
const records = await dns.lookup("symbol-ws.mybrokerdev.com", { all: true });
if (!records.length) throw new Error("XGLOBAL_WSS_DNS_EMPTY");

const states = symbols.map(symbol => ({
  symbol, opens: 0, acknowledgements: 0, validTicks: 0,
  reconnects: 0, stalePeriods: 0, marketGaps: 0,
  lastTickAt: 0, lastEventTime: 0, maxTickGapMs: 0,
  openedAt: 0, acknowledgedAt: 0, socket: null,
  ackTimer: null, reconnectTimer: null, watchdog: null,
  lastMessageAt: 0, stopped: false,
  closeEvents: [], lastCloseRequest: null
}));

function requestClose(state, ws, code, reason, source) {
  if (state.socket !== ws) return;
  if (state.lastCloseRequest?.connection === state.opens) return;
  state.lastCloseRequest = {
    connection: state.opens,
    requested_at: new Date().toISOString(),
    code, reason, source
  };
  ws.close(code, reason);
}

function connect(state) {
  if (state.stopped || Date.now() >= deadline) return;
  const ws = new WebSocket(wsUrl);
  state.socket = ws;
  state.opens += 1;
  const connectionNumber = state.opens;
  state.openedAt = Date.now();
  state.acknowledgedAt = 0;
  state.lastMessageAt = state.openedAt;
  let acknowledgedThisConnection = false;

  ws.addEventListener("open", () => {
    if (state.socket !== ws || state.stopped) return;
    try {
      ws.send(JSON.stringify({ event: "subscribe", pair: state.symbol }));
    } catch {
      requestClose(state, ws, 4003, "Subscription send failed", "subscription_send_failed");
      return;
    }
    state.ackTimer = setTimeout(() => {
      if (!acknowledgedThisConnection && ws.readyState === WebSocket.OPEN) {
        requestClose(state, ws, 4002, "Subscription ACK timeout", "ack_timeout");
      }
    }, 15_000);
  });

  ws.addEventListener("message", event => {
    if (state.socket !== ws || state.stopped) return;
    state.lastMessageAt = Date.now();
    let message;
    let rawPayload;
    try { rawPayload = String(event.data); message = JSON.parse(rawPayload); } catch { return; }

    if (message?.event === "ping") {
      if (ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ event: "pong" })); } catch {}
      }
      return;
    }

    if (message?.type === "subscribed" &&
        String(message.ticker || "").trim().toUpperCase() === state.symbol) {
      if (!acknowledgedThisConnection) {
        acknowledgedThisConnection = true;
        state.acknowledgements += 1;
        state.acknowledgedAt = Date.now();
        if (state.ackTimer) clearTimeout(state.ackTimer);
        state.ackTimer = null;
      }
      return;
    }

    if (message?.event !== "symbol.price.update" || !message.payload ||
        !acknowledgedThisConnection ||
        String(message.payload.pair || "").trim().toUpperCase() !== state.symbol) return;

    const price = Number(message.payload.closePrice);
    const timestamp = Number(message.payload.time);
    const now = Date.now();
    const age = now - timestamp;
    if (!Number.isFinite(price) || price <= 0 ||
        !Number.isFinite(timestamp) || timestamp < 1e12 ||
        age < 0 || age > 25_000 ||
        timestamp < state.lastEventTime) return;

    if (state.lastTickAt) {
      const gap = now - state.lastTickAt;
      state.maxTickGapMs = Math.max(state.maxTickGapMs, gap);
      if (gap > 45_000) state.marketGaps += 1;
    }
    state.lastEventTime = timestamp;
    state.lastTickAt = now;
    const payloadSha256 = createHash("sha256").update(rawPayload, "utf8").digest("hex");
    const sourceEventId = createHash("sha256").update(state.symbol + "|" + timestamp + "|" + payloadSha256, "utf8").digest("hex");
    const captureRow = {
      source_event_id: sourceEventId,
      asset: state.symbol,
      observed_at_ms: timestamp,
      received_at_ms: now,
      price,
      raw_payload: rawPayload,
      payload_sha256: payloadSha256,
      data_source: "XGLOBAL_ONLY",
      synthetic: false
    };
    if (!captureStream.write(JSON.stringify(captureRow) + "\n")) captureBackpressureEvents += 1;
    capturedTicks += 1;
    state.validTicks += 1;
  });

  ws.addEventListener("error", () => {});
  ws.addEventListener("close", event => {
    if (state.socket !== ws) return;
    state.socket = null;
    if (state.ackTimer) clearTimeout(state.ackTimer);
    state.ackTimer = null;

    const localRequest =
      state.lastCloseRequest?.connection === connectionNumber
        ? state.lastCloseRequest
        : null;
    const diagnostic = {
      at: new Date().toISOString(),
      symbol: state.symbol,
      connection: connectionNumber,
      code: event.code,
      reason: event.reason,
      wasClean: event.wasClean,
      acknowledged: acknowledgedThisConnection,
      localRequest
    };
    state.closeEvents.push(diagnostic);
    if (state.closeEvents.length > 20) state.closeEvents.shift();
    console.log(JSON.stringify({
      stage: "WEBSOCKET_CLOSE_DIAGNOSTIC",
      ...diagnostic
    }));

    if (state.stopped || Date.now() >= deadline) return;
    state.reconnects += 1;
    const delay = Math.min(30_000, 1500 * (2 ** Math.min(8, state.reconnects - 1)));
    state.reconnectTimer = setTimeout(() => connect(state), delay);
  });
}

for (const state of states) connect(state);

const watchdog = setInterval(() => {
  const now = Date.now();
  for (const state of states) {
    const ws = state.socket;
    if (!ws || ws.readyState !== WebSocket.OPEN) continue;
    if (now - state.lastMessageAt > 45_000) {
      requestClose(state, ws, 4000, "Upstream heartbeat timeout", "heartbeat_watchdog");
      continue;
    }
    const marketBaseline = Math.max(state.lastTickAt, state.acknowledgedAt);
    if (state.acknowledgedAt && now - marketBaseline > 45_000) {
      state.stalePeriods += 1;
      requestClose(state, ws, 4004, "No fresh market tick for 45 seconds", "market_tick_watchdog");
    }
  }
}, 5_000);

const reportTimer = setInterval(() => {
  console.log(JSON.stringify({
    stage: "SOAK_HEARTBEAT",
    segment,
    elapsed_minutes: Math.floor((Date.now() - (deadline - durationMs)) / 60_000),
    assets: states.map(s => ({
      symbol: s.symbol, opens: s.opens, acknowledgements: s.acknowledgements,
      valid_ticks: s.validTicks, reconnects: s.reconnects,
      stale_periods: s.stalePeriods, market_gaps: s.marketGaps,
      max_tick_gap_ms: s.maxTickGapMs
    }))
  }));
}, 60_000);

await new Promise(resolve => setTimeout(resolve, durationMs));
clearInterval(watchdog);
clearInterval(reportTimer);
for (const state of states) {
  state.stopped = true;
  if (state.ackTimer) clearTimeout(state.ackTimer);
  if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
  try {
    if (state.socket) {
      requestClose(state, state.socket, 1000, "Read-only soak completed", "soak_shutdown");
    }
  } catch {}
}
await new Promise(resolve => setTimeout(resolve, 1500));
await new Promise((resolve, reject) => {
  if (captureError) return reject(captureError);
  captureStream.once("finish", resolve);
  captureStream.once("error", reject);
  captureStream.end();
});
if (captureError) throw captureError;

const summary = {
  stage: "READ_ONLY_SOAK_FINAL",
  segment,
  duration_minutes: Number(process.env.SOAK_MINUTES),
  capture_file: capturePath,
  captured_ticks: capturedTicks,
  capture_backpressure_events: captureBackpressureEvents,
  dns_addresses: records.map(x => x.address),
  governance: {
    paper_only: process.env.PAPER_ONLY,
    xglobal_only: process.env.XGLOBAL_ONLY,
    shadow_only: process.env.SHADOW_ONLY,
    real_orders: Number(process.env.REAL_ORDERS),
    live_execution: process.env.LIVE_EXECUTION,
    external_fallbacks_disabled: process.env.EXTERNAL_FALLBACKS_DISABLED,
    synthetic_data: process.env.SYNTHETIC_DATA
  },
  assets: states.map(s => ({
    symbol: s.symbol, opens: s.opens, acknowledgements: s.acknowledgements,
    valid_ticks: s.validTicks, reconnects: s.reconnects,
    stale_periods: s.stalePeriods, market_gaps: s.marketGaps,
    max_tick_gap_ms: s.maxTickGapMs,
      close_events: s.closeEvents,
    first_tick_observed: s.validTicks > 0
  }))
};
console.log(JSON.stringify(summary, null, 2));
if (states.some(s => s.acknowledgements === 0 || s.validTicks === 0)) {
  throw new Error("SOAK_INCOMPLETE: at least one authorized symbol had no matching ACK or fresh tick during the observation.");
}
if (states.some(s => s.reconnects > 0 || s.stalePeriods > 0 || s.marketGaps > 0)) {
  throw new Error("SOAK_STABILITY_FAILED: reconnects, stale periods, or market gaps were observed; see per-asset final summary.");
}
if (summary.governance.real_orders !== 0 ||
    summary.governance.live_execution !== "DISABLED" ||
    summary.governance.synthetic_data !== "PROHIBITED") {
  throw new Error("SOAK_GOVERNANCE_INVARIANT_FAILED");
}
console.log("SOAK_OBSERVATION_COMPLETED: feed availability and gaps are reported, not interpreted as predictive performance.");
