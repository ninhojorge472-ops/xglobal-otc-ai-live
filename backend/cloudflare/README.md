# TITAN XGlobal transport bridge (Cloudflare Workers + Durable Objects)

This is a **transport-only scaffold**, not a completed broker integration.

## Safety and scope
- The only upstream configured is the known public XGlobal WSS endpoint.
- The HTTP entrypoint allows only the ten approved OTC symbols.
- No broker credentials, private endpoints, external market providers, synthetic ticks, signals, or order routes are implemented.
- The bridge forwards WebSocket frames unchanged. It deliberately does **not** invent a subscription message, heartbeat payload, tick schema, candle schema, or market signal.
- `/health` reports that the subscription protocol is unverified. A successful HTTP health response is not proof of an upstream connection.
- PAPER_ONLY remains active; real orders are impossible in this service.

## Routes
- `GET /health`: static service/configuration status only.
- `GET /stream?symbol=ADAUSDT.OTC` with WebSocket Upgrade: opens an XGlobal upstream socket and transparently relays frames in both directions. The browser must send the broker's actual subscription frame once that frame is recovered and verified.

## Deploy prerequisites
1. A Cloudflare account with Workers and Durable Objects enabled on the Free plan.
2. Deploy this directory with Wrangler after authenticating to the user's own Cloudflare account.
3. Configure the Worker URL in the frontend only after the deployed `/health` response and a real WSS handshake have been independently checked.
4. Recover the exact XGlobal subscription, heartbeat, ACK, tick, and candle contracts from authoritative broker traffic/documentation before parsing or storing any market data.

Example commands (run locally in this directory):
```sh
npx wrangler login
npx wrangler deploy
```

## Known limitations / acceptance gates
- The bridge does not currently subscribe to any symbol. The WSS subscription frame is unknown and must not be guessed.
- The public upstream may reject the handshake or require headers/session state not available to this bridge. A 101 response and actual XGlobal messages must be observed before declaring connectivity.
- No persistent candle database, signal engine, scoreboard, or model certification is included.
- Cloudflare Free has usage limits. Monitor usage and configure account spending protections; do not upgrade to a paid plan without explicit approval.
- WebSocket disconnections must be handled by the browser client with bounded reconnect/backoff. The transport bridge itself does not claim uninterrupted uptime.
