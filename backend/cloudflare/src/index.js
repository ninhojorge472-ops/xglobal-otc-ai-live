import { DurableObject } from "cloudflare:workers";

const ALLOWED_SYMBOLS = new Set([
  "ADAUSDT.OTC", "BTCUSDT.OTC", "ETHUSDT.OTC", "SOLUSDT.OTC",
  "XRPUSDT.OTC", "EURUSD.OTC", "GBPUSD.OTC", "EURGBP.OTC",
  "USDJPY.OTC", "GOOGLUSDT.OTC",
]);
const ALLOWED_ORIGIN = "https://ninhojorge472-ops.github.io";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": ALLOWED_ORIGIN,
      "cache-control": "no-store",
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");

    // Public, read-only health endpoint; no browser Origin header is required.
    if (url.pathname === "/health" && request.method === "GET") {
      return json({
        service: "titan-xglobal-transport-bridge",
        service_state: "READY",
        upstream: "XGLOBAL_ONLY",
        upstream_state: "NOT_TESTED_UNTIL_STREAM_REQUEST",
        subscription_protocol: "UNVERIFIED",
        market_data: "NOT_AVAILABLE_FROM_HEALTH_CHECK",
        paper_only: true,
        real_orders: 0,
        live_execution: "DISABLED",
      });
    }

    if (url.pathname === "/probe" && request.method === "GET") {
      if (!env.XGLOBAL_WS_URL) return json({ probe: "NOT_CONFIGURED" }, 503);
      try {
        const upstreamResponse = await fetch(env.XGLOBAL_WS_URL, {
          headers: { Upgrade: "websocket" },
        });
        const accepted = upstreamResponse.status === 101 && !!upstreamResponse.webSocket;
        if (upstreamResponse.webSocket) {
          try { upstreamResponse.webSocket.accept(); upstreamResponse.webSocket.close(1000, "Probe complete"); } catch {}
        }
        return json({
          probe: accepted ? "WEBSOCKET_HANDSHAKE_ACCEPTED" : "WEBSOCKET_HANDSHAKE_NOT_ACCEPTED",
          http_status: upstreamResponse.status,
          websocket_returned: !!upstreamResponse.webSocket,
          subscription_protocol: "UNVERIFIED",
          ticks_received: 0,
          paper_only: true,
          real_orders: 0,
          live_execution: "DISABLED",
        }, accepted ? 200 : 502);
      } catch (error) {
        return json({
          probe: "CONNECTION_ERROR",
          error: String(error?.message || error),
          subscription_protocol: "UNVERIFIED",
          ticks_received: 0,
        }, 502);
      }
    }

    // Read-only application API. These endpoints never create orders or market signals.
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
        return json({ assets: [...ALLOWED_SYMBOLS], source: "AUTHORIZED_STATIC_UNIVERSE", live_prices: false });
      }
      if (url.pathname === "/api/status") {
        return json({
          service: "titan-xglobal-transport-bridge",
          connector: {
            state: "HANDSHAKE_VERIFIED",
            detail: "Teste WebSocket aceito (HTTP 101). Assinatura do ativo e recebimento de ticks ainda não foram validados.",
            upstream: "XGLOBAL_ONLY",
            subscription_protocol: "UNVERIFIED",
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
      if (url.pathname === "/api/signal") {
        const asset = url.searchParams.get("asset") || "";
        if (!ALLOWED_SYMBOLS.has(asset)) return json({ error: "UNAUTHORIZED_SYMBOL" }, 400);
        return json({
          asset,
          signal: "AGUARDAR",
          certified: false,
          reason: "AGUARDAR: protocolo de assinatura e ticks reais ainda não validados; nenhum sinal será fabricado.",
          paper_only: true,
          real_orders: 0,
        });
      }
      return json({ error: "NOT_FOUND" }, 404);
    }

    if (origin !== ALLOWED_ORIGIN) return json({ error: "ORIGIN_NOT_ALLOWED" }, 403);

    if (url.pathname !== "/stream" || request.method !== "GET") {
      return json({ error: "NOT_FOUND" }, 404);
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "WEBSOCKET_UPGRADE_REQUIRED" }, 426);
    }

    const symbol = url.searchParams.get("symbol") || "";
    if (!ALLOWED_SYMBOLS.has(symbol)) return json({ error: "UNAUTHORIZED_SYMBOL" }, 400);
    if (!env.XGLOBAL_WS_URL) return json({ error: "XGLOBAL_WS_URL_NOT_CONFIGURED" }, 503);

    const id = env.STREAM_BRIDGE.idFromName(crypto.randomUUID());
    return env.STREAM_BRIDGE.get(id).fetch(request);
  },
};

export class StreamBridge extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
  }

  async fetch(request) {
    const upstreamUrl = this.env.XGLOBAL_WS_URL;
    const upstreamResponse = await fetch(upstreamUrl, {
      headers: { Upgrade: "websocket" },
    });
    const upstream = upstreamResponse.webSocket;
    if (!upstream || upstreamResponse.status !== 101) {
      return new Response("XGlobal upstream refused WebSocket upgrade", { status: 502 });
    }
    upstream.accept();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept({ allowHalfOpen: true });

    const closeBoth = (code = 1000, reason = "Connection closed") => {
      try { if (server.readyState < WebSocket.CLOSING) server.close(code, reason); } catch {}
      try { if (upstream.readyState < WebSocket.CLOSING) upstream.close(code, reason); } catch {}
    };

    server.addEventListener("message", (event) => {
      if (upstream.readyState === WebSocket.OPEN) upstream.send(event.data);
    });
    upstream.addEventListener("message", (event) => {
      if (server.readyState === WebSocket.OPEN) server.send(event.data);
    });
    server.addEventListener("close", (event) => closeBoth(event.code || 1000, "Browser disconnected"));
    upstream.addEventListener("close", (event) => closeBoth(event.code || 1011, "XGlobal disconnected"));
    server.addEventListener("error", () => closeBoth(1011, "Browser WebSocket error"));
    upstream.addEventListener("error", () => closeBoth(1011, "XGlobal WebSocket error"));

    return new Response(null, { status: 101, webSocket: client });
  }
}
