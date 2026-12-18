// TITAN VISION AI — read-only XGlobal public REST candle history.
// Pure helpers (no Cloudflare imports) so they can be unit-tested with node:test.
// Fail-closed: invalid input or upstream problems never produce invented candles.

export const CANDLE_INTERVALS = Object.freeze({
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "30m": 1_800_000,
  "1h": 3_600_000,
});
export const CANDLE_LIMIT_DEFAULT = 60;
export const CANDLE_LIMIT_MIN = 10;
export const CANDLE_LIMIT_MAX = 200;
export const CANDLE_SOURCE = "XGLOBAL_REST_PUBLIC";

export function parseCandleQuery(searchParams, allowedSymbols) {
  const symbol = String(searchParams.get("symbol") || "").trim().toUpperCase();
  if (!allowedSymbols.has(symbol)) {
    return { ok: false, error: "UNAUTHORIZED_SYMBOL", detail: "Símbolo fora da lista autorizada XGlobal OTC." };
  }
  const interval = String(searchParams.get("interval") || "1m").trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(CANDLE_INTERVALS, interval)) {
    return { ok: false, error: "UNSUPPORTED_INTERVAL", detail: "Intervalo aceito: 1m, 5m, 15m, 30m ou 1h." };
  }
  let limit = CANDLE_LIMIT_DEFAULT;
  const rawLimit = searchParams.get("limit");
  if (rawLimit !== null && rawLimit !== "") {
    if (!/^\d+$/.test(rawLimit.trim())) {
      return { ok: false, error: "INVALID_LIMIT", detail: "limit deve ser um inteiro." };
    }
    limit = Math.min(CANDLE_LIMIT_MAX, Math.max(CANDLE_LIMIT_MIN, Number(rawLimit.trim())));
  }
  return { ok: true, symbol, interval, limit, intervalMs: CANDLE_INTERVALS[interval] };
}

export function buildCandlesUrl(base, { symbol, slot, interval, limit }, now) {
  const intervalMs = CANDLE_INTERVALS[interval];
  // Request one extra bucket so the still-forming candle plus "limit" closed ones fit.
  const startTime = now - (limit + 1) * intervalMs;
  const url = new URL(base.replace(/\/+$/, "") + "/candles");
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("slot", slot);
  url.searchParams.set("type", "otc");
  url.searchParams.set("interval", interval);
  url.searchParams.set("startTime", String(startTime));
  url.searchParams.set("endTime", String(now));
  return url.toString();
}

function finitePositive(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

// Normalizes the upstream payload. Returns null when the payload shape is not
// recognized (caller must fail closed). Invalid individual rows are dropped and
// counted, never repaired or interpolated.
export function normalizeUpstreamCandles(body, { intervalMs, limit, now }) {
  const rows = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : null;
  if (!rows) return null;
  const byTime = new Map();
  let dropped = 0;
  for (const row of rows) {
    const time = Number(row?.time);
    const open = finitePositive(row?.openPrice ?? row?.open);
    const high = finitePositive(row?.highPrice ?? row?.high);
    const low = finitePositive(row?.lowPrice ?? row?.low);
    const close = finitePositive(row?.closePrice ?? row?.close);
    const volumeRaw = Number(row?.volume);
    const valid =
      Number.isFinite(time) && time >= 1_000_000_000_000 &&
      time % intervalMs === 0 &&
      time <= now + 120_000 &&
      open !== null && high !== null && low !== null && close !== null &&
      high >= Math.max(open, close) && low <= Math.min(open, close);
    if (!valid) { dropped += 1; continue; }
    byTime.set(time, {
      time, open, high, low, close,
      volume: Number.isFinite(volumeRaw) && volumeRaw >= 0 ? volumeRaw : null,
      source: CANDLE_SOURCE,
    });
  }
  if (rows.length > 0 && byTime.size === 0) return null;
  const candles = [...byTime.values()].sort((a, b) => a.time - b.time).slice(-limit);
  return { candles, dropped, upstream_rows: rows.length };
}

export async function fetchXGlobalCandles({ base, slot, query, fetchImpl = fetch, now = Date.now() }) {
  const meta = {
    symbol: query.symbol,
    interval: query.interval,
    slot,
    limit: query.limit,
    fetched_at: new Date(now).toISOString(),
    source: CANDLE_SOURCE,
    paper_only: true,
    real_orders: 0,
  };
  const unavailable = (reason, httpStatus = 502, extra = {}) => ({
    httpStatus,
    body: { status: "UNAVAILABLE", reason, candles: [], ...extra, ...meta },
  });
  let response;
  try {
    response = await fetchImpl(buildCandlesUrl(base, { ...query, slot }, now), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
  } catch (error) {
    return unavailable("UPSTREAM_FETCH_ERROR", 502, { detail: String(error?.name || "fetch failed") });
  }
  if (response.status === 401 || response.status === 403) {
    return unavailable("UPSTREAM_AUTH_REJECTED", 502, { upstream_status: response.status });
  }
  if (!response.ok) {
    return unavailable("UPSTREAM_HTTP_ERROR", 502, { upstream_status: response.status });
  }
  let body;
  try {
    body = await response.json();
  } catch {
    return unavailable("UPSTREAM_MALFORMED_JSON");
  }
  const normalized = normalizeUpstreamCandles(body, { intervalMs: query.intervalMs, limit: query.limit, now });
  if (!normalized) return unavailable("UPSTREAM_MALFORMED_PAYLOAD");
  if (normalized.candles.length === 0) return unavailable("UPSTREAM_NO_CANDLES", 502, { upstream_rows: 0 });
  return {
    httpStatus: 200,
    body: {
      status: "OK",
      candles: normalized.candles,
      count: normalized.candles.length,
      dropped_invalid_rows: normalized.dropped,
      upstream_rows: normalized.upstream_rows,
      synthetic: false,
      ...meta,
    },
  };
}
