import test from "node:test";
import assert from "node:assert/strict";
import {
  parseCandleQuery, buildCandlesUrl, normalizeUpstreamCandles, fetchXGlobalCandles, CANDLE_INTERVALS,
} from "../backend/cloudflare/src/candles.js";

const ALLOWED = new Set([
  "ADAUSDT.OTC", "BTCUSDT.OTC", "ETHUSDT.OTC", "SOLUSDT.OTC",
  "XRPUSDT.OTC", "EURUSD.OTC", "GBPUSD.OTC", "EURGBP.OTC",
  "USDJPY.OTC", "GOOGLUSDT.OTC",
]);
const q = (s) => new URLSearchParams(s);
const NOW = Date.UTC(2026, 11, 18, 19, 0, 0);

test("accepts all 10 authorized XGlobal OTC symbols", () => {
  for (const symbol of ALLOWED) {
    const r = parseCandleQuery(q(`symbol=${symbol}&interval=1m`), ALLOWED);
    assert.equal(r.ok, true, symbol);
    assert.equal(r.symbol, symbol);
  }
});

test("rejects short spellings and unknown symbols", () => {
  for (const symbol of ["ADA.OTC", "BTC.OTC", "GOOGL.OTC", "BTCUSDT", "", "EURUSD"]) {
    const r = parseCandleQuery(q(`symbol=${encodeURIComponent(symbol)}`), ALLOWED);
    assert.equal(r.ok, false, symbol);
    assert.equal(r.error, "UNAUTHORIZED_SYMBOL");
  }
});

test("accepts 1m, 5m, 15m, 30m, 1h and defaults to 1m", () => {
  for (const interval of ["1m", "5m", "15m", "30m", "1h"]) {
    const r = parseCandleQuery(q(`symbol=ADAUSDT.OTC&interval=${interval}`), ALLOWED);
    assert.equal(r.ok, true, interval);
    assert.equal(r.intervalMs, CANDLE_INTERVALS[interval]);
  }
  assert.equal(parseCandleQuery(q("symbol=ADAUSDT.OTC"), ALLOWED).interval, "1m");
  assert.equal(parseCandleQuery(q("symbol=ADAUSDT.OTC&interval=1H"), ALLOWED).interval, "1h");
});

test("rejects 60m and other unsupported intervals", () => {
  for (const interval of ["60m", "2m", "1d", "4h", "abc"]) {
    const r = parseCandleQuery(q(`symbol=ADAUSDT.OTC&interval=${interval}`), ALLOWED);
    assert.equal(r.ok, false, interval);
    assert.equal(r.error, "UNSUPPORTED_INTERVAL");
  }
});

test("clamps limit to 10..200 and defaults to 60", () => {
  assert.equal(parseCandleQuery(q("symbol=ADAUSDT.OTC"), ALLOWED).limit, 60);
  assert.equal(parseCandleQuery(q("symbol=ADAUSDT.OTC&limit=1"), ALLOWED).limit, 10);
  assert.equal(parseCandleQuery(q("symbol=ADAUSDT.OTC&limit=999"), ALLOWED).limit, 200);
  assert.equal(parseCandleQuery(q("symbol=ADAUSDT.OTC&limit=70"), ALLOWED).limit, 70);
  assert.equal(parseCandleQuery(q("symbol=ADAUSDT.OTC&limit=abc"), ALLOWED).error, "INVALID_LIMIT");
});

test("builds the public XGlobal REST candles URL", () => {
  const query = parseCandleQuery(q("symbol=ADAUSDT.OTC&interval=5m&limit=60"), ALLOWED);
  const url = new URL(buildCandlesUrl("https://symbol-prices-aggregator.mybrokerdev.com", { ...query, slot: "mybroker-8" }, NOW));
  assert.equal(url.pathname, "/candles");
  assert.equal(url.searchParams.get("symbol"), "ADAUSDT.OTC");
  assert.equal(url.searchParams.get("slot"), "mybroker-8");
  assert.equal(url.searchParams.get("type"), "otc");
  assert.equal(url.searchParams.get("interval"), "5m");
  assert.equal(Number(url.searchParams.get("endTime")), NOW);
  assert.equal(Number(url.searchParams.get("startTime")), NOW - 61 * 300_000);
});

function row(time, o, h, l, c, v = 10) {
  return { time, openPrice: o, highPrice: h, lowPrice: l, closePrice: c, volume: v };
}

test("normalizes, sorts, deduplicates and drops invalid rows without repairing them", () => {
  const t0 = NOW - 3 * 60_000;
  const body = { data: [
    row(t0 + 60_000, 2, 3, 1, 2.5),
    row(t0, 1, 2, 0.5, 1.5),
    row(t0 + 60_000, 2, 3, 1, 2.2),
    row(t0 + 30_000, 2, 3, 1, 2),
    row(t0 + 120_000, 2, 1, 1, 2),
    { time: t0 + 120_000 },
  ] };
  const n = normalizeUpstreamCandles(body, { intervalMs: 60_000, limit: 60, now: NOW });
  assert.equal(n.candles.length, 2);
  assert.equal(n.dropped, 3);
  assert.deepEqual(n.candles.map((c) => c.time), [t0, t0 + 60_000]);
  assert.equal(n.candles[1].close, 2.2);
  assert.equal(n.candles[0].source, "XGLOBAL_REST_PUBLIC");
  assert.equal(normalizeUpstreamCandles({ nope: 1 }, { intervalMs: 60_000, limit: 60, now: NOW }), null);
  assert.equal(normalizeUpstreamCandles({ data: [{ bad: true }] }, { intervalMs: 60_000, limit: 60, now: NOW }), null);
});

const okFetch = (rows) => async () => new Response(JSON.stringify({ data: rows }), { status: 200 });

test("returns normalized OK payload from live-shaped upstream data", async () => {
  const query = parseCandleQuery(q("symbol=ADAUSDT.OTC&interval=1m"), ALLOWED);
  const rows = [row(NOW - 120_000, 1, 2, 0.5, 1.5), row(NOW - 60_000, 1.5, 2, 1, 1.2)];
  const r = await fetchXGlobalCandles({ base: "https://example.invalid", slot: "mybroker-8", query, fetchImpl: okFetch(rows), now: NOW });
  assert.equal(r.httpStatus, 200);
  assert.equal(r.body.status, "OK");
  assert.equal(r.body.count, 2);
  assert.equal(r.body.symbol, "ADAUSDT.OTC");
  assert.equal(r.body.slot, "mybroker-8");
  assert.equal(r.body.synthetic, false);
  assert.equal(r.body.real_orders, 0);
});

test("fails closed with UNAVAILABLE and no candles on 401, 403, 500, bad JSON, bad payload and network error", async () => {
  const query = parseCandleQuery(q("symbol=ADAUSDT.OTC&interval=1m"), ALLOWED);
  const cases = [
    [async () => new Response("no", { status: 401 }), "UPSTREAM_AUTH_REJECTED"],
    [async () => new Response("no", { status: 403 }), "UPSTREAM_AUTH_REJECTED"],
    [async () => new Response("err", { status: 500 }), "UPSTREAM_HTTP_ERROR"],
    [async () => new Response("<html>", { status: 200 }), "UPSTREAM_MALFORMED_JSON"],
    [async () => new Response(JSON.stringify({ message: "?" }), { status: 200 }), "UPSTREAM_MALFORMED_PAYLOAD"],
    [async () => new Response(JSON.stringify({ data: [] }), { status: 200 }), "UPSTREAM_NO_CANDLES"],
    [async () => { throw new TypeError("network"); }, "UPSTREAM_FETCH_ERROR"],
  ];
  for (const [fetchImpl, reason] of cases) {
    const r = await fetchXGlobalCandles({ base: "https://example.invalid", slot: "mybroker-8", query, fetchImpl, now: NOW });
    assert.equal(r.httpStatus, 502, reason);
    assert.equal(r.body.status, "UNAVAILABLE");
    assert.equal(r.body.reason, reason);
    assert.deepEqual(r.body.candles, []);
  }
});
