# TITAN XGlobal transport bridge

Cloudflare Worker + Durable Object bridge for the public, read-only XGlobal OTC market feed.

## Safety
- XGlobal is the only market-data provider.
- Only the ten allowlisted OTC symbols are accepted.
- No account token, login session, private account endpoint, trading route, or order capability is implemented.
- PAPER_ONLY and SHADOW_ONLY remain active; real orders are always zero and live execution is disabled.
- The public aggregator API key is resolved in memory from the public Traderoom bundle. It is never returned by an API route or written to source code.
- A WebSocket handshake alone is not considered a working feed. The frontend distinguishes subscription ACK from actual valid price ticks.

## Recovered XGlobal public-feed contract
1. Discover tenant slot using `GET https://broker-api.mybrokerdev.com/tenants/domain/app.xglobalbroker.com`; fallback slot is `mybroker-8`.
2. Resolve the public aggregator `api-key` from the public Traderoom JavaScript bundle.
3. Read `GET https://symbol-prices-aggregator.mybrokerdev.com/symbols?slot=<slot>` and filter to the fixed ten-symbol OTC allowlist, active and not market-closed.
4. Connect to `wss://symbol-ws.mybrokerdev.com/ws?slot=<slot>`.
5. Send one subscription frame per browser-selected symbol:
   `{"event":"subscribe","pair":"ADAUSDT.OTC"}`.
6. Treat `{"type":"subscribed","ticker":"ADAUSDT.OTC"}` as ACK only.
7. Treat `event="symbol.price.update"` with matching pair, positive finite closePrice, and valid millisecond timestamp as a market tick.
8. Respond to application heartbeat `{"event":"ping"}` with `{"event":"pong"}`.

The Worker responds to application-level ping messages. Cloudflare's WebSocket API does not expose the Node `ws.ping()` control-frame method; this bridge therefore uses the recovered JSON heartbeat and does not claim RFC 6455 ping-frame support.

## Routes
- `GET /health`: static service and safety status.
- `GET /probe?symbol=ADAUSDT.OTC`: handshake + subscription-frame dispatch only; explicitly does not claim ACK or tick proof.
- `GET /api/assets`: live public XGlobal catalog filtered to the authorized universe.
- `GET /api/status`: implementation state, not a live-tick claim.
- `GET /api/signal?asset=...`: always returns AGUARDAR until separately certified.
- `GET /stream?symbol=ADAUSDT.OTC` with WebSocket Upgrade: subscribes upstream and forwards only matching ACK, valid price updates, and errors.

## Deploy
The configured frontend points to the existing Worker URL. Deploy this directory using the connected Cloudflare account after reviewing the branch:
```sh
npx wrangler deploy
```
Do not add account credentials to this repository. Do not change the Worker to a paid plan without explicit approval.

## Acceptance gates
- Catalog response identifies currently open allowlisted symbols.
- For each tested symbol, browser receives matching `subscribed` ACK.
- Browser then receives valid `symbol.price.update` messages with fresh timestamps.
- Report handshake, ACK, and tick states separately.
- No signal certification is implied by transport success.
- The 60-minute uninterrupted soak test remains a separate gate.
