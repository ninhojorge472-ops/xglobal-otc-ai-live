const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const window = {};
for (const file of ["web/candle-time.js", "web/candle-merge.js", "web/paper-history.js"]) {
  vm.runInNewContext(fs.readFileSync(file, "utf8"), { window, Intl });
}
const merge = window.TitanCandleMerge;
const history = window.TitanPaperHistory;

const BASE = Date.UTC(2026, 11, 18, 12, 0, 0);

function restSeries(minutes, count) {
  const interval = minutes * 60_000;
  return Array.from({ length: count }, (_, i) => ({
    time: BASE + i * interval, open: 100 + i, high: 101 + i, low: 99 + i, close: 100.5 + i,
  }));
}

for (const minutes of [1, 5, 15, 30, 60]) {
  test(`merges REST history with live ticks on ${minutes}m without duplicates or synthetic gaps`, () => {
    const interval = minutes * 60_000;
    const rest = restSeries(minutes, 5);
    const loadedAt = BASE + 5 * interval + 1000;
    const ticks = [
      { time: loadedAt - 5000, price: 50 },
      { time: loadedAt + 1000, price: 120 },
      { time: loadedAt + 2000, price: 90 },
      { time: loadedAt + 3000, price: 110 },
      { time: BASE + 7 * interval + 10, price: 130 },
    ];
    const out = merge.mergeCandles(rest, ticks, minutes, loadedAt);
    const times = Array.from(out.map((c) => c.time));
    assert.deepEqual(times, [...new Set(times)], "no duplicate buckets");
    assert.deepEqual(times, [...times].sort((a, b) => a - b), "sorted");
    assert.equal(out.length, 7, "5 REST + bucket 5 + bucket 7; missing bucket 6 not invented");
    assert.equal(times.includes(BASE + 6 * interval), false);
    for (let i = 0; i < 5; i++) {
      assert.equal(out[i].close, rest[i].close, "closed REST candles unchanged by older ticks");
      assert.equal(out[i].origin, "REST");
    }
    const live = out[5];
    assert.equal(live.time, BASE + 5 * interval);
    assert.equal(live.open, 120);
    assert.equal(live.high, 120);
    assert.equal(live.low, 90);
    assert.equal(live.close, 110);
    assert.equal(live.liveTicks, 3);
    assert.equal(out[6].origin, "TICKS");
  });

  test(`live ticks update the current REST candle on ${minutes}m`, () => {
    const interval = minutes * 60_000;
    const rest = restSeries(minutes, 3);
    const loadedAt = BASE + 2 * interval + 5000;
    const out = merge.mergeCandles(rest, [{ time: loadedAt + 1000, price: 200 }, { time: loadedAt + 2000, price: 50 }], minutes, loadedAt);
    assert.equal(out.length, 3);
    const last = out[2];
    assert.equal(last.open, rest[2].open, "REST open preserved");
    assert.equal(last.high, 200);
    assert.equal(last.low, 50);
    assert.equal(last.close, 50);
    assert.equal(last.origin, "REST+TICKS");
  });
}

test("falls back to tick-only candles when REST history is unavailable", () => {
  const out = merge.mergeCandles([], [{ time: BASE + 1000, price: 10 }, { time: BASE + 61_000, price: 11 }], 1, null);
  assert.equal(out.length, 2);
  assert.ok(out.every((c) => c.origin === "TICKS"));
});

test("accepts only matching, OK history responses", () => {
  const candles = restSeries(5, 3);
  const ok = { status: "OK", symbol: "ADAUSDT.OTC", interval: "5m", candles };
  assert.equal(merge.acceptHistoryResponse(ok, "ADAUSDT.OTC", 5).candles.length, 3);
  assert.equal(merge.acceptHistoryResponse({ ...ok, status: "UNAVAILABLE", candles: [], reason: "UPSTREAM_AUTH_REJECTED" }, "ADAUSDT.OTC", 5).reason, "UPSTREAM_AUTH_REJECTED");
  assert.equal(merge.acceptHistoryResponse({ ...ok, symbol: "BTCUSDT.OTC" }, "ADAUSDT.OTC", 5).ok, false);
  assert.equal(merge.acceptHistoryResponse(ok, "ADAUSDT.OTC", 15).reason, "INTERVALO_DIVERGENTE");
  assert.equal(merge.acceptHistoryResponse(null, "ADAUSDT.OTC", 5).ok, false);
  const bad = merge.acceptHistoryResponse({ ...ok, candles: [{ time: BASE + 1, open: 1, high: 1, low: 1, close: 1 }] }, "ADAUSDT.OTC", 5);
  assert.equal(bad.ok, false, "misaligned rows are rejected, not shifted");
});

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m };
}

test("BRT day key rolls over at 03:00 UTC", () => {
  assert.equal(history.brtDay(Date.UTC(2026, 11, 19, 2, 59, 59)), "2026-12-18");
  assert.equal(history.brtDay(Date.UTC(2026, 11, 19, 3, 0, 0)), "2026-12-19");
  assert.equal(history.storageKey("2026-12-18"), "titan-vision-ai:paper-history:v1:2026-12-18");
});

test("history log is append-only, sequenced and skips identical consecutive states", () => {
  const s = memoryStorage();
  const at = Date.UTC(2026, 11, 18, 19, 0, 0);
  const e = { at, asset: "ADAUSDT.OTC", timeframe: "1m", decision: "AGUARDAR", connection: "TICKS AO VIVO", justification: "sem certificação" };
  assert.equal(history.appendEvaluation(s, e).appended, true);
  assert.equal(history.appendEvaluation(s, { ...e, at: at + 1000 }).appended, false);
  assert.equal(history.appendEvaluation(s, { ...e, at: at + 2000, connection: "OFFLINE" }).appended, true);
  assert.equal(history.appendEvaluation(s, { ...e, at: at + 3000, timeframe: "5m" }).appended, true);
  const { entries } = history.readDay(s, "2026-12-18");
  assert.deepEqual(Array.from(entries.map((x) => x.seq)), [1, 2, 3]);
  assert.equal(entries[0].at, at, "earlier entries untouched");
  assert.equal(entries[0].mode, "LOCAL_PAPER_HISTORY");
  assert.equal(history.readDay(s, "2026-12-19").entries.length, 0, "separate BRT day");
});

test("does not overwrite a corrupted history", () => {
  const s = memoryStorage();
  s.setItem(history.storageKey("2026-12-18"), "{broken");
  const r = history.appendEvaluation(s, { at: Date.UTC(2026, 11, 18, 19, 0, 0), decision: "AGUARDAR" });
  assert.equal(r.ok, false);
  assert.equal(r.error, "HISTORICO_CORROMPIDO");
  assert.equal(s.getItem(history.storageKey("2026-12-18")), "{broken");
});

test("daily scoreboard separates confirmed, pending and blocked/AGUARDAR", () => {
  const empty = history.scoreboard([]);
  assert.equal(empty.confirmed.total, 0);
  assert.equal(empty.pending, 0);
  assert.equal(empty.blocked_hold, 0);
  const entries = [
    { decision: "AGUARDAR", connection: "TICKS AO VIVO" },
    { decision: "AGUARDAR", connection: "OFFLINE" },
    { decision: "AGUARDAR", connection: "DADOS ANTIGOS" },
  ];
  const b = history.scoreboard(entries);
  assert.equal(b.blocked_hold, 3);
  assert.equal(b.blocked_hold_stale_or_offline, 2);
  assert.equal(b.confirmed.total, 0, "evaluations never become confirmed results");
  assert.equal(b.pending, 0);
  const withSettlements = history.scoreboard(entries, [
    { result: "WIN" }, { result: "LOSS" }, { result: "LOSS" }, { result: "TIE" }, { result: "PENDING" },
  ]);
  assert.deepEqual({ ...withSettlements.confirmed }, { win: 1, loss: 2, tie: 1, total: 4 });
  assert.equal(withSettlements.pending, 1);
});
