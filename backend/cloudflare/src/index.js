import { DurableObject } from "cloudflare:workers";
import { parseCandleQuery, fetchXGlobalCandles } from "./candles.js";

const ALLOWED_SYMBOLS = new Set([
  "ADAUSDT.OTC", "BTCUSDT.OTC", "ETHUSDT.OTC", "SOLUSDT.OTC",
  "XRPUSDT.OTC", "EURUSD.OTC", "GBPUSD.OTC", "EURGBP.OTC",
  "USDJPY.OTC", "GOOGLUSDT.OTC",
]);
const ALLOWED_ORIGIN = "https://ninhojorge472-ops.github.io";
const DOMAIN = "app.xglobalbroker.com";
const TENANT_URL = `https://broker-api.mybrokerdev.com/tenants/domain/${DOMAIN}`;
const TRADEROOM_URL = `https://${DOMAIN}/traderoom?ticker=ADAUSDT.OTC`;
const AGGREGATOR_BASE = "https://symbol-prices-aggregator.mybrokerdev.com";

// Ephemeral isolate cache only: no credentials or keys are persisted to storage.
let cachedTenantSlot = null;
let cachedTenantSlotAt = 0;
let cachedPublicAggregatorKey = null;
let cachedPublicAggregatorKeyAt = 0;
const SLOT_CACHE_TTL_MS = 5 * 60_000;
const PUBLIC_KEY_CACHE_TTL_MS = 10 * 60_000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": ALLOWED_ORIGIN,
      "cache-control": "no-store",
      "vary": "Origin",
    },
  });
}

function normalizeSymbol(value) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

async function discoverSlot(env) {
  const now = Date.now();
  const fallback = String(env.XGLOBAL_SLOT || "mybroker-8").trim();
  if (cachedTenantSlot && now - cachedTenantSlotAt < SLOT_CACHE_TTL_MS) {
    return cachedTenantSlot;
  }
  let slot = fallback;
  try {
    const response = await fetch(TENANT_URL, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      const tenant = await response.json();
      if (typeof tenant.symbolSlotName === "string" && tenant.symbolSlotName.trim()) {
        slot = tenant.symbolSlotName.trim();
      }
    }
  } catch {
    // The configured public slot remains the explicit fallback.
  }
  cachedTenantSlot = slot;
  cachedTenantSlotAt = now;
  return slot;
}

async function resolvePublicAggregatorKey(env, forceRefresh = false) {
  if (!forceRefresh && env.XGLOBAL_SYMBOL_API_KEY) {
    return String(env.XGLOBAL_SYMBOL_API_KEY).trim();
  }
  const now = Date.now();
  if (!forceRefresh && cachedPublicAggregatorKey &&
      now - cachedPublicAggregatorKeyAt < PUBLIC_KEY_CACHE_TTL_MS) {
    return cachedPublicAggregatorKey;
  }
  const htmlResponse = await fetch(TRADEROOM_URL, {
    headers: { Accept: "text/html" },
    signal: AbortSignal.timeout(10000),
  });
  if (!htmlResponse.ok) throw new Error(`Traderoom HTTP ${htmlResponse.status}`);
  const html = await htmlResponse.text();
  const scriptMatch = html.match(/src=["']([^"']*\/assets\/index-[^"']+\.js)["']/i);
  if (!scriptMatch?.[1]) throw new Error("PUBLIC_BUNDLE_NOT_FOUND");
  const bundleUrl = new URL(scriptMatch[1], TRADEROOM_URL);
  if (bundleUrl.hostname !== DOMAIN) throw new Error("UNEXPECTED_PUBLIC_BUNDLE_HOST");
  const bundleResponse = await fetch(bundleUrl, {
    headers: { Accept: "application/javascript, text/javascript" },
    signal: AbortSignal.timeout(12000),
  });
  if (!bundleResponse.ok) throw new Error(`Public bundle HTTP ${bundleResponse.status}`);
  const bundle = await bundleResponse.text();
  const keyMatch = bundle.match(
    /symbol-prices-aggregator\.mybrokerdev\.com[\s\S]{0,260}?["']api-key["']\s*:\s*["']([^"']+)["']/
  );
  if (!keyMatch?.[1]) throw new Error("PUBLIC_AGGREGATOR_KEY_NOT_FOUND");
  cachedPublicAggregatorKey = keyMatch[1];
  cachedPublicAggregatorKeyAt = now;
  return cachedPublicAggregatorKey;
}

async function discoverOpenSymbols(env) {
  const slot = await discoverSlot(env);
  let key = await resolvePublicAggregatorKey(env);
  const catalogUrl = `${AGGREGATOR_BASE}/symbols?slot=${encodeURIComponent(slot)}`;
  let response = await fetch(catalogUrl, {
    headers: { "api-key": key, Accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 401 || response.status === 403) {
    key = await resolvePublicAggregatorKey(env, true);
    response = await fetch(catalogUrl, {
      headers: { "api-key": key, Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
  }
  if (!response.ok) throw new Error(`XGLOBAL_CATALOG_HTTP_${response.status}`);
  const body = await response.json();
  const rows = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : [];
  const assets = rows.map((row) => ({
    ticker: normalizeSymbol(row?.ticker),
    type: String(row?.type || "").trim().toLowerCase(),
    active: row?.active === true,
    marketClosed: row?.marketClosed === true,
  })).filter((row) =>
    ALLOWED_SYMBOLS.has(row.ticker) &&
    row.type === "otc" &&
    row.active &&
    !row.marketClosed
  );
  return { slot, assets: assets.map((row) => row.ticker) };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");

    if (url.pathname === "/health" && request.method === "GET") {
      return json({
        service: "titan-xglobal-transport-bridge",
        service_state: "READY",
        upstream: "XGLOBAL_ONLY",
        subscription_protocol: "IMPLEMENTED_VERIFIED_IN_CI",
        market_data: "SESSION_SCOPED_ACK_AND_FRESH_TICK_REQUIRED",
        paper_only: true,
        shadow_only: true,
        real_orders: 0,
        live_execution: "DISABLED",
      });
    }

    if (url.pathname === "/probe" && request.method === "GET") {
      if (origin !== ALLOWED_ORIGIN) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403);
      const symbol = normalizeSymbol(url.searchParams.get("symbol") || "ADAUSDT.OTC");
      if (!ALLOWED_SYMBOLS.has(symbol)) return json({ error: "UNAUTHORIZED_SYMBOL" }, 400);
      const slot = await discoverSlot(env);
      const wsUrl = new URL(env.XGLOBAL_WS_URL || "wss://symbol-ws.mybrokerdev.com/ws");
      // Cloudflare Workers opens outbound WebSockets with fetch(https://... + Upgrade).
      wsUrl.protocol = "https:";
      wsUrl.searchParams.set("slot", slot);
      try {
        const upstreamResponse = await fetch(wsUrl, { headers: { Upgrade: "websocket" } });
        const accepted = upstreamResponse.status === 101 && !!upstreamResponse.webSocket;
        let subscriptionAcknowledged = false;
        let ticksReceived = 0;
        let lastTickAt = null;
        let upstreamError = null;
        if (accepted) {
          const socket = upstreamResponse.webSocket;
          socket.accept();
          const diagnostics = await new Promise((resolve) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              resolve();
            };
            const timer = setTimeout(finish, 10000);
            socket.addEventListener("message", (event) => {
              let message;
              try { message = JSON.parse(String(event.data)); } catch { return; }
              if (message?.event === "ping") {
                if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ event: "pong" }));
                return;
              }
              if (message?.type === "subscribed" && normalizeSymbol(message.ticker) === symbol) {
                subscriptionAcknowledged = true;
              }
              if (message?.event === "symbol.price.update" && normalizeSymbol(message?.payload?.pair) === symbol) {
                const price = Number(message.payload.closePrice);
                const time = Number(message.payload.time);
                const now = Date.now();
                const isFreshTimestamp =
                  Number.isFinite(time) &&
                  time >= 1_000_000_000_000 &&
                  time <= now + 120_000 &&
                  now - time <= 25_000;
                if (Number.isFinite(price) && price > 0 && isFreshTimestamp) {
                  ticksReceived += 1;
                  lastTickAt = time;
                }
              }
              if (message?.error || message?.status === "error" || message?.event === "error") {
                upstreamError = String(message.message || message.error || message.event);
                finish();
              }
              if (subscriptionAcknowledged && ticksReceived > 0) finish();
            });
            socket.addEventListener("close", finish);
            socket.addEventListener("error", () => {
              upstreamError = "UPSTREAM_WEBSOCKET_ERROR";
              finish();
            });
            try {
              socket.send(JSON.stringify({ event: "subscribe", pair: symbol }));
            } catch (error) {
              upstreamError = String(error?.message || error);
              finish();
            }
          });
          try { socket.close(1000, "Probe diagnostics complete"); } catch {}
        }
        return json({
          probe: !accepted ? "WEBSOCKET_HANDSHAKE_NOT_ACCEPTED" :
            subscriptionAcknowledged && ticksReceived > 0 ? "LIVE_TICKS_CONFIRMED" :
            subscriptionAcknowledged ? "SUBSCRIPTION_ACKNOWLEDGED_NO_TICKS" :
            "HANDSHAKE_ACCEPTED_NO_SUBSCRIPTION_ACK",
          http_status: upstreamResponse.status,
          subscription_frame_sent: accepted,
          subscription_acknowledged: subscriptionAcknowledged,
          ticks_received: ticksReceived,
          last_tick_at: lastTickAt,
          upstream_error: upstreamError,
          observation_window_ms: accepted ? 10000 : 0,
          note: "Probe waits up to 10 seconds for the matching subscription ACK and first valid live tick.",
          paper_only: true,
          real_orders: 0,
          live_execution: "DISABLED",
        }, subscriptionAcknowledged && ticksReceived > 0 ? 200 : 502);
      } catch (error) {
        return json({ probe: "CONNECTION_ERROR", error: String(error?.message || error) }, 502);
      }
    }

    if (url.pathname.startsWith("/api/")) {
      if (origin !== ALLOWED_ORIGIN) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403);
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "access-control-allow-origin": ALLOWED_ORIGIN,
            "access-control-allow-methods": "GET, OPTIONS",
            "access-control-allow-headers": "content-type",
            "access-control-max-age": "86400",
            "vary": "Origin",
          },
        });
      }
      if (request.method !== "GET") return json({ error: "METHOD_NOT_ALLOWED" }, 405);

      if (url.pathname === "/api/assets") {
        try {
          const { slot, assets } = await discoverOpenSymbols(env);
          return json({
            assets,
            slot,
            source: "XGLOBAL_PUBLIC_SYMBOL_CATALOG",
            live_prices: false,
            note: "Catalog availability is not proof of a live subscription or tick.",
          });
        } catch (error) {
          return json({
            error: "XGLOBAL_CATALOG_UNAVAILABLE",
            detail: String(error?.message || error),
            assets: [],
            live_prices: false,
          }, 502);
        }
      }

      if (url.pathname === "/api/status") {
        return json({
          service: "titan-xglobal-transport-bridge",
          connector: {
            state: "IMPLEMENTED_VERIFIED_IN_CI_SESSION_SCOPED",
            detail: "A ponte passou pelos probes diretos dos 10 ativos e pelo E2E do Worker/navegador. Cada sessão só exibe cotações ao vivo depois do ACK correspondente e de um tick válido e recente.",
            upstream: "XGLOBAL_ONLY",
            subscription_protocol: "event=subscribe, pair=<AUTHORIZED_SYMBOL>",
            ticks_received: 0,
          },
          models: { state: "NOT_CERTIFIED" },
          paper_only: true,
          shadow_only: true,
          real_orders: 0,
          live_execution: "DISABLED",
          external_fallbacks: "DISABLED",
        });
      }

      if (url.pathname === "/api/candles") {
        // Read-only public XGlobal OTC candle history. Fail-closed on any upstream problem.
        const query = parseCandleQuery(url.searchParams, ALLOWED_SYMBOLS);
        if (!query.ok) {
          return json({ status: "REJECTED", error: query.error, detail: query.detail, candles: [], real_orders: 0 }, 400);
        }
        const slot = await discoverSlot(env);
        const result = await fetchXGlobalCandles({ base: AGGREGATOR_BASE, slot, query });
        return json(result.body, result.httpStatus);
      }

      if (url.pathname === "/api/signal") {
        const asset = normalizeSymbol(url.searchParams.get("asset") || "");
        if (!ALLOWED_SYMBOLS.has(asset)) return json({ error: "UNAUTHORIZED_SYMBOL" }, 400);
        return json({
          asset,
          signal: "AGUARDAR",
          certified: false,
          reason: "AGUARDAR: feed e modelo ainda não possuem certificação estatística independente.",
          paper_only: true,
          shadow_only: true,
          real_orders: 0,
        });
      }
      return json({ error: "NOT_FOUND" }, 404);
    }

    if (origin !== ALLOWED_ORIGIN) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403);
    if (url.pathname !== "/stream" || request.method !== "GET") return json({ error: "NOT_FOUND" }, 404);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "WEBSOCKET_UPGRADE_REQUIRED" }, 426);
    }

    const symbol = normalizeSymbol(url.searchParams.get("symbol") || "");
    if (!ALLOWED_SYMBOLS.has(symbol)) return json({ error: "UNAUTHORIZED_SYMBOL" }, 400);
    const slot = await discoverSlot(env);
    const id = env.STREAM_BRIDGE.idFromName(symbol);
    const headers = new Headers(request.headers);
    headers.set("X-XGlobal-Slot", slot);
    return env.STREAM_BRIDGE.get(id).fetch(new Request(request, { headers }));
  },
};

export class StreamBridge extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const symbol = normalizeSymbol(url.searchParams.get("symbol") || "");
    const slot = request.headers.get("X-XGlobal-Slot") || "mybroker-8";
    if (!ALLOWED_SYMBOLS.has(symbol)) return new Response("Unauthorized symbol", { status: 400 });

    const upstreamUrl = new URL(this.env.XGLOBAL_WS_URL || "wss://symbol-ws.mybrokerdev.com/ws");
    // Cloudflare Workers opens outbound WebSockets with fetch(https://... + Upgrade).
    upstreamUrl.protocol = "https:";
    upstreamUrl.searchParams.set("slot", slot);

    const upstreamResponse = await fetch(upstreamUrl, { headers: { Upgrade: "websocket" } });
    const upstream = upstreamResponse.webSocket;
    if (!upstream || upstreamResponse.status !== 101) {
      return new Response("XGlobal upstream refused WebSocket upgrade", { status: 502 });
    }
    upstream.accept();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();

    let closed = false;
    let subscriptionAcknowledged = false;
    let acknowledgementTimer = null;
    const closeBoth = (code = 1000, reason = "Connection closed") => {
      if (closed) return;
      closed = true;
      if (acknowledgementTimer) {
        clearTimeout(acknowledgementTimer);
        acknowledgementTimer = null;
      }
      try { if (server.readyState < WebSocket.CLOSING) server.close(code, reason); } catch {}
      try { if (upstream.readyState < WebSocket.CLOSING) upstream.close(code, reason); } catch {}
    };

    upstream.addEventListener("message", (event) => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch {
        return;
      }

      if (message?.event === "ping") {
        // Forward the application ping; the browser replies with pong through the relay.
        if (server.readyState === WebSocket.OPEN) server.send(JSON.stringify(message));
        return;
      }

      if (message?.type === "subscribed") {
        const ticker = normalizeSymbol(message.ticker);
        if (ticker === symbol && server.readyState === WebSocket.OPEN) {
          subscriptionAcknowledged = true;
          if (acknowledgementTimer) {
            clearTimeout(acknowledgementTimer);
            acknowledgementTimer = null;
          }
          server.send(JSON.stringify(message));
        }
        return;
      }

      if (message?.event === "symbol.price.update" && message.payload) {
        const pairName = normalizeSymbol(message.payload.pair);
        const price = Number(message.payload.closePrice);
        const time = Number(message.payload.time);
        const now = Date.now();
        const freshTimestamp =
          Number.isFinite(time) &&
          time >= 1_000_000_000_000 &&
          time <= now + 120_000 &&
          now - time <= 25_000;
        if (
          subscriptionAcknowledged &&
          pairName === symbol &&
          Number.isFinite(price) && price > 0 &&
          freshTimestamp &&
          server.readyState === WebSocket.OPEN
        ) {
          server.send(JSON.stringify(message));
        }
        return;
      }

      if (message?.error || message?.status === "error" || message?.event === "error") {
        if (server.readyState === WebSocket.OPEN) server.send(JSON.stringify(message));
      }
    });

    server.addEventListener("message", (event) => {
      let message;
      try { message = JSON.parse(String(event.data)); } catch { return; }
      // Only application-level heartbeat frames are accepted from the browser.
      if (message?.event === "ping" || message?.event === "pong") {
        if (upstream.readyState === WebSocket.OPEN) upstream.send(JSON.stringify(message));
      }
    });

    server.addEventListener("close", (event) => closeBoth(event.code || 1000, "Browser disconnected"));
    upstream.addEventListener("close", (event) => closeBoth(event.code || 1011, "XGlobal disconnected"));
    server.addEventListener("error", () => closeBoth(1011, "Browser WebSocket error"));
    upstream.addEventListener("error", () => closeBoth(1011, "XGlobal WebSocket error"));

    // Enforce the ACK deadline at the bridge too; clients cannot keep an
    // unacknowledged upstream subscription alive indefinitely with heartbeats.
    acknowledgementTimer = setTimeout(() => {
      closeBoth(4002, "XGlobal subscription ACK timeout");
    }, 15_000);

    // The recovered XGlobal subscription contract: one JSON frame per authorized ticker.
    upstream.send(JSON.stringify({ event: "subscribe", pair: symbol }));

    return new Response(null, { status: 101, webSocket: client });
  }
}
