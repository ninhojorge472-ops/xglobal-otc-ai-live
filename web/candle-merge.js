// TITAN VISION AI — merge real XGlobal REST historical candles with live
// WebSocket ticks for M1, M5, M15, M30 and H1. Never fills gaps synthetically:
// a bucket only exists if the REST history or at least one real tick observed it.
(function attachTitanCandleMerge(root) {
  "use strict";

  const INTERVAL_BY_MINUTES = { 1: "1m", 5: "5m", 15: "15m", 30: "30m", 60: "1h" };

  function intervalLabel(minutes) {
    const label = INTERVAL_BY_MINUTES[Number(minutes)];
    if (!label) throw new RangeError("Unsupported candle timeframe");
    return label;
  }

  function validRestCandle(c) {
    if (!c || typeof c !== "object") return false;
    const t = Number(c.time);
    const o = Number(c.open), h = Number(c.high), l = Number(c.low), cl = Number(c.close);
    return Number.isFinite(t) && t >= 1e12 &&
      [o, h, l, cl].every((v) => Number.isFinite(v) && v > 0) &&
      h >= Math.max(o, cl) && l <= Math.min(o, cl);
  }

  // Validates a /api/candles response for the requested asset/timeframe.
  // Returns { ok, candles, reason }.
  function acceptHistoryResponse(body, symbol, minutes) {
    if (!body || typeof body !== "object") return { ok: false, candles: [], reason: "RESPOSTA_INVALIDA" };
    if (body.status !== "OK") return { ok: false, candles: [], reason: String(body.reason || body.error || body.status || "INDISPONIVEL") };
    if (String(body.symbol || "").toUpperCase() !== String(symbol || "").toUpperCase()) {
      return { ok: false, candles: [], reason: "SIMBOLO_DIVERGENTE" };
    }
    if (body.interval !== intervalLabel(minutes)) return { ok: false, candles: [], reason: "INTERVALO_DIVERGENTE" };
    if (!Array.isArray(body.candles)) return { ok: false, candles: [], reason: "SEM_LISTA_DE_CANDLES" };
    const clock = root.TitanCandleTime;
    const seen = new Map();
    for (const c of body.candles) {
      if (!validRestCandle(c)) continue;
      const time = clock.bucketStart(Number(c.time), minutes);
      if (time !== Number(c.time)) continue; // misaligned bucket: reject row, do not shift it
      seen.set(time, {
        time, open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close),
        volume: Number.isFinite(Number(c.volume)) ? Number(c.volume) : null,
      });
    }
    const candles = [...seen.values()].sort((a, b) => a.time - b.time);
    if (!candles.length) return { ok: false, candles: [], reason: "NENHUM_CANDLE_VALIDO" };
    return { ok: true, candles, reason: null };
  }

  // restCandles: normalized REST candles [{time, open, high, low, close}]
  // ticks: validated live ticks [{time, price}] in arrival order (non-decreasing time)
  // historyLoadedAt: client time (ms) when the REST history was received; ticks at or
  //   before it are already represented inside the REST candles.
  function mergeCandles(restCandles, ticks, minutes, historyLoadedAt) {
    const clock = root.TitanCandleTime;
    const merged = new Map();
    for (const c of restCandles || []) {
      if (!validRestCandle(c)) continue;
      const time = clock.bucketStart(Number(c.time), minutes);
      merged.set(time, {
        time, open: Number(c.open), high: Number(c.high), low: Number(c.low), close: Number(c.close),
        origin: "REST", liveTicks: 0,
      });
    }
    const cutoff = Number.isFinite(historyLoadedAt) ? historyLoadedAt : -Infinity;
    for (const tick of ticks || []) {
      const t = Number(tick.time), p = Number(tick.price);
      if (!Number.isFinite(t) || !Number.isFinite(p) || p <= 0) continue;
      if (t <= cutoff) continue;
      const time = clock.bucketStart(t, minutes);
      const candle = merged.get(time);
      if (!candle) {
        merged.set(time, { time, open: p, high: p, low: p, close: p, origin: "TICKS", liveTicks: 1 });
        continue;
      }
      candle.high = Math.max(candle.high, p);
      candle.low = Math.min(candle.low, p);
      candle.close = p;
      candle.liveTicks += 1;
      if (candle.origin === "REST") candle.origin = "REST+TICKS";
    }
    return [...merged.values()].sort((a, b) => a.time - b.time);
  }

  root.TitanCandleMerge = Object.freeze({ intervalLabel, acceptHistoryResponse, mergeCandles });
})(typeof window !== "undefined" ? window : globalThis);
