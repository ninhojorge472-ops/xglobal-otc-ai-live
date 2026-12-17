const API_BASE = (window.TITAN_API_BASE || "").replace(/\/+$/, "");
const assetSelect = document.querySelector("#asset-select");
const assetTable = document.querySelector("#asset-table");
const staticAssets = [
  "ADAUSDT.OTC", "BTCUSDT.OTC", "ETHUSDT.OTC", "SOLUSDT.OTC",
  "XRPUSDT.OTC", "EURUSD.OTC", "GBPUSD.OTC", "EURGBP.OTC",
  "USDJPY.OTC", "GOOGLUSDT.OTC",
];

let activeStream = null;
let reconnectTimer = null;
let reconnectAttempt = 0;
let tickCount = 0;
let lastValidTickAt = 0;
let lastMessageAt = 0;
let lastPrice = null;
let tickHistory = [];
let selectedTimeframeMinutes = 1;
let lastAcceptedEventTime = 0;
let candleCloseTimer = null;
let historyAsset = null;

function setConnection(title, detail, metric, healthy = false) {
  document.querySelector("#connection-title").textContent = title;
  document.querySelector("#connection-detail").textContent = detail;
  document.querySelector("#connection-metric").textContent = metric;
  const dot = document.querySelector(".metric-value .value-dot");
  if (dot) dot.className = `value-dot ${healthy ? "green" : "red"}`;
}

function updateFeedStatus(asset, status) {
  for (const row of assetTable.querySelectorAll("tr")) {
    if (row.children[0]?.textContent === asset) {
      const cell = row.children[1];
      if (cell) {
        cell.replaceChildren();
        const badge = document.createElement("span");
        badge.className = status === "Recebendo ticks" ? "feed-status live" : "feed-status";
        badge.textContent = status;
        cell.append(badge);
      }
      break;
    }
  }
}

function renderAssets(assets) {
  const safeAssets = assets.filter((asset) => staticAssets.includes(asset));
  assetSelect.replaceChildren(...safeAssets.map((asset) => {
    const option = document.createElement("option");
    option.value = asset;
    option.textContent = asset;
    return option;
  }));
  assetSelect.disabled = safeAssets.length === 0;
  document.querySelector("#asset-count").textContent = safeAssets.length
    ? `${safeAssets.length} ativos confirmados no catálogo XGlobal`
    : "Catálogo XGlobal indisponível";
  assetTable.replaceChildren(...safeAssets.map((asset) => {
    const row = document.createElement("tr");
    const symbol = document.createElement("td");
    symbol.textContent = asset;
    const feed = document.createElement("td");
    const feedStatus = document.createElement("span");
    feedStatus.className = "feed-status";
    feedStatus.textContent = "Aguardando";
    feed.append(feedStatus);
    const model = document.createElement("td");
    model.className = "table-muted";
    model.textContent = "Não certificado";
    const signal = document.createElement("td");
    signal.className = "table-muted";
    signal.textContent = "AGUARDAR";
    row.append(symbol, feed, model, signal);
    return row;
  }));
  updateSelectedAsset();
}

function updateSelectedAsset() {
  document.querySelector("#chart-asset").textContent = assetSelect.value || "—";
}

async function loadStatus() {
  const response = await fetch(`${API_BASE}/api/status`, { cache: "no-store" });
  if (!response.ok) throw new Error(`Status indisponível (${response.status})`);
  const status = await response.json();
  document.querySelector("#model-state").textContent = status.models?.state || "NOT_CERTIFIED";
  const detail = status.connector?.detail || "Estado do conector indisponível.";
  setConnection("Aguardando assinatura XGlobal", detail, "Aguardando ACK", false);
}

function formatPrice(value) {
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 8,
  }).format(value);
}


function renderCandles() {
  if (candleCloseTimer) {
    clearTimeout(candleCloseTimer);
    candleCloseTimer = null;
  }
  const area = document.querySelector(".chart-area");
  const empty = area.querySelector(".chart-empty");
  const old = area.querySelector("#live-candles");
  if (old) old.remove();
  const interval = window.TitanCandleTime.intervalMs(selectedTimeframeMinutes);
  const grouped = new Map();
  for (const tick of tickHistory) {
    const key = window.TitanCandleTime.bucketStart(tick.time, selectedTimeframeMinutes);
    let candle = grouped.get(key);
    if (!candle) {
      // OHLC is derived only from observed, validated closePrice ticks.
      grouped.set(key, { time: key, open: tick.price, high: tick.price, low: tick.price, close: tick.price });
    } else {
      candle.high = Math.max(candle.high, tick.price);
      candle.low = Math.min(candle.low, tick.price);
      candle.close = tick.price;
    }
  }
  const candles = [...grouped.values()].slice(-70);
  if (!candles.length) { empty.hidden = false; return; }
  const now = Date.now();
  // A candle is closed only after its full wall-clock interval has elapsed.
  // The arrival of a later bucket alone is not the closure criterion.
  const isCandleClosed = candleTime => window.TitanCandleTime.isClosed(candleTime, selectedTimeframeMinutes, now);
  const closedCount = candles.filter(c => isCandleClosed(c.time)).length;
  // Re-render at the next observed candle's exact close boundary even if the
  // market feed pauses; wall-clock closure must not depend on another tick.
  const nextCloseAt = window.TitanCandleTime.nextCloseAt(candles.map(c => c.time), selectedTimeframeMinutes, now);
  if (Number.isFinite(nextCloseAt)) {
    candleCloseTimer = setTimeout(renderCandles, Math.max(50, nextCloseAt - Date.now() + 10));
  }
  empty.hidden = true;
  const width = Math.max(220, area.clientWidth - 42);
  const height = Math.max(150, area.clientHeight - 22);
  const all = candles.flatMap(c => [c.high,c.low]);
  let min = Math.min(...all), max = Math.max(...all);
  if (max === min) { const p = Math.max(Math.abs(max)*0.0005,0.000001); min -= p; max += p; }
  const pad = (max-min)*0.08; min -= pad; max += pad;
  const y = v => height - ((v-min)/(max-min))*height;
  const slot = width/candles.length;
  const body = Math.max(2,Math.min(11,slot*0.62));
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns,"svg");
  svg.id = "live-candles";
  svg.setAttribute("viewBox",`0 0 ${width} ${height}`);
  svg.setAttribute("preserveAspectRatio","none");
  svg.setAttribute("role","img");
  svg.setAttribute("aria-label",`${candles.length} candles locais agregados de ticks XGlobal desta sessão`);
  svg.style.cssText = "position:absolute;left:0;top:0;width:calc(100% - 42px);height:calc(100% - 22px);overflow:visible";
  const add = (tag,attrs) => {
    const el = document.createElementNS(ns,tag);
    for (const [k,v] of Object.entries(attrs)) el.setAttribute(k,String(v));
    svg.append(el);
  };
  candles.forEach((c,i) => {
    const x = slot*i+slot/2, up = c.close >= c.open, color = up ? "#00FF7F" : "#fb7377";
    const state = isCandleClosed(c.time) ? "CLOSED" : "FORMING";
    add("line",{x1:x,x2:x,y1:y(c.high),y2:y(c.low),stroke:color,"stroke-width":1,"data-candle-state":state,"data-candle-time":c.time});
    add("rect",{x:x-body/2,y:Math.min(y(c.open),y(c.close)),width:body,height:Math.max(1.5,Math.abs(y(c.open)-y(c.close))),rx:0.5,fill:color,"data-candle-state":state,"data-candle-time":c.time});
  });
  area.prepend(svg);
  const ya = area.querySelector(".chart-y-axis");
  ya.replaceChildren(...[max,max-(max-min)/3,max-2*(max-min)/3,min].map(v => { const s=document.createElement("span"); s.textContent=formatPrice(v); return s; }));
  const xa = area.querySelector(".chart-x-axis");
  const labels = [candles[0],candles[Math.floor((candles.length-1)/2)],candles[candles.length-1]];
  xa.replaceChildren(...labels.map(c => { const s=document.createElement("span"); s.textContent=new Intl.DateTimeFormat("pt-BR",{hour:"2-digit",minute:"2-digit"}).format(new Date(c.time)); return s; }));
  document.querySelector(".data-integrity").innerHTML =
    '<span class="tiny-green-dot"></span> Ticks reais · ' + closedCount +
    ' intervalos concluídos · ' + (candles.length - closedCount) + ' em formação · sem histórico REST';
}
function setTimeframe(minutes) {
  selectedTimeframeMinutes = minutes;
  document.querySelectorAll("[data-timeframe]").forEach(b => {
    const active = Number(b.dataset.timeframe) === minutes;
    b.classList.toggle("selected",active);
    b.setAttribute("aria-pressed",String(active));
  });
  renderCandles();
}

function showLiveTick(asset, payload) {
  const price = Number(payload.closePrice);
  const eventTime = Number(payload.time);
  const now = Date.now();
  if (!Number.isFinite(price) || price <= 0) return;
  if (!Number.isFinite(eventTime) || eventTime < 1_000_000_000_000 || eventTime > now + 120_000) return;
  if (now - eventTime > 25_000) return;

  if (eventTime < lastAcceptedEventTime) return;
  lastAcceptedEventTime = eventTime;
  tickHistory.push({time:eventTime,price});
  if (tickHistory.length > 3000) tickHistory.splice(0,tickHistory.length-3000);
  tickCount += 1;
  lastValidTickAt = now;
  lastPrice = price;
  const processedAt = Number(payload.processedAt);
  const latencyBase = Number.isFinite(processedAt) && processedAt > 0 ? processedAt : eventTime;
  const latency = Math.max(0, Math.min(60_000, now - latencyBase));
  const timeText = new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).format(new Date(eventTime));

  document.querySelector(".chart-price strong").textContent = formatPrice(price);
  document.querySelector(".chart-change strong").textContent = `${tickCount} ticks`;
  document.querySelector(".chart-empty strong").textContent = formatPrice(price);
  document.querySelector(".chart-empty p").textContent =
    `Última cotação: ${timeText} · Latência estimada: ${Math.round(latency)} ms`;
  document.querySelector(".empty-state-label").textContent =
    `FEED AO VIVO · ${tickCount} TICKS VÁLIDOS`;
  document.querySelector(".chart-area").setAttribute(
    "aria-label",
    `Último preço real recebido de ${asset}: ${formatPrice(price)}`
  );
  setConnection(
    "Recebendo cotações XGlobal",
    `${asset} · último tick ${timeText} · ${Math.round(latency)} ms`,
    "TICKS AO VIVO",
    true
  );
  updateFeedStatus(asset, "Recebendo ticks");
  renderCandles();
  document.querySelector(".metric-foot").textContent = "XGlobal · ticks validados";
}

function connectPassiveStream(asset) {
  if (!API_BASE || !asset || typeof WebSocket === "undefined") return;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  const previous = activeStream;
  activeStream = null;
  if (previous && previous.readyState < WebSocket.CLOSING) {
    previous.close(1000, "Selected asset changed");
  }

  const assetChanged = historyAsset !== asset;
  if (assetChanged) {
    historyAsset = asset;
    tickCount = 0;
    tickHistory = [];
    lastAcceptedEventTime = 0;
    if (candleCloseTimer) { clearTimeout(candleCloseTimer); candleCloseTimer = null; }
    const oldChart = document.querySelector("#live-candles");
    if (oldChart) oldChart.remove();
    document.querySelector(".chart-empty").hidden = false;
    document.querySelector(".data-integrity").innerHTML = '<span class="tiny-red-dot"></span> Aguardando ticks reais';
    lastPrice = null;
    document.querySelector(".chart-price strong").textContent = "—";
    document.querySelector(".chart-change strong").textContent = "—";
    document.querySelector(".chart-empty strong").textContent = "Aguardando dados reais";
    document.querySelector(".chart-empty p").textContent = "Conectando ao fluxo público da XGlobal.";
    document.querySelector(".empty-state-label").textContent = "AGUARDANDO ACK E TICKS";
  } else if (tickHistory.length) {
    document.querySelector(".chart-empty").hidden = true;
    document.querySelector(".chart-empty p").textContent = "Reconectando; candles exibidos são apenas o histórico observado nesta sessão.";
  }
  lastValidTickAt = 0;
  lastMessageAt = Date.now();
  updateFeedStatus(asset, "Conectando");

  const wsBase = API_BASE.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
  const socket = new WebSocket(`${wsBase}/stream?symbol=${encodeURIComponent(asset)}`);
  activeStream = socket;
  let acknowledged = false;
  let acknowledgedAt = 0;
  let noTickWarningShown = false;
  let watchdogTimer = null;
  let acknowledgementTimer = null;
  let connectionOpenedAt = 0;

  const clearSocketTimers = () => {
    if (watchdogTimer) clearInterval(watchdogTimer);
    if (acknowledgementTimer) clearTimeout(acknowledgementTimer);
  };

  socket.addEventListener("open", () => {
    if (activeStream !== socket) return;
    lastMessageAt = Date.now();
    connectionOpenedAt = lastMessageAt;
    setConnection("WebSocket conectado", `Handshake aberto para ${asset}; aguardando ACK de assinatura.`, "WS ABERTO", false);
    // A live connection is not healthy until XGlobal confirms this exact symbol.
    // Application pings must not keep an unacknowledged subscription alive forever.
    acknowledgementTimer = setTimeout(() => {
      if (activeStream !== socket || acknowledged) return;
      updateFeedStatus(asset, "ACK não recebido");
      setConnection("Assinatura não confirmada", `${asset} · nenhum ACK correspondente recebido em 15 s; conexão encerrada com segurança.`, "ACK AUSENTE", false);
      socket.close(4002, "XGlobal subscription ACK timeout");
    }, 15_000);
    watchdogTimer = setInterval(() => {
      if (activeStream !== socket) return;
      const age = Date.now() - lastMessageAt;
      if (acknowledged && !lastValidTickAt && !noTickWarningShown && Date.now() - acknowledgedAt > 25_000) {
        noTickWarningShown = true;
        updateFeedStatus(asset, "ACK sem ticks");
        setConnection("Assinatura confirmada; sem cotações", `${asset} · ACK recebido, mas nenhum tick válido chegou em 25 s.`, "SEM TICKS", false);
      }
      if (acknowledged && lastValidTickAt && Date.now() - lastValidTickAt > 25_000) {
        updateFeedStatus(asset, "Sem tick recente");
        setConnection("Feed sem atualização recente", `${asset} · último tick há ${Math.round((Date.now() - lastValidTickAt) / 1000)} s.`, "DADOS ANTIGOS", false);
      }
      // Heartbeats prove transport liveness, not market-data liveness. Close a
      // subscribed stream if no fresh price tick arrives within 45 seconds.
      const marketDataAge = acknowledged
        ? Date.now() - (lastValidTickAt || acknowledgedAt)
        : 0;
      if (acknowledged && marketDataAge > 45_000) {
        socket.close(4004, "XGlobal market tick timeout");
        return;
      }
      if (age > 45_000) socket.close(4000, "Upstream heartbeat/data timeout");
    }, 5_000);
  });

  socket.addEventListener("message", (event) => {
    if (activeStream !== socket) return;
    lastMessageAt = Date.now();
    let message;
    try { message = JSON.parse(String(event.data)); } catch {
      setConnection("Mensagem não reconhecida", "O servidor enviou um frame que não corresponde ao JSON esperado.", "PROTOCOLO", false);
      return;
    }

    if (message?.event === "ping") {
      try { socket.send(JSON.stringify({ event: "pong" })); } catch {}
      return;
    }
    if (message?.type === "subscribed" && String(message.ticker || "").trim().toUpperCase() === asset) {
      acknowledged = true;
      if (acknowledgementTimer) {
        clearTimeout(acknowledgementTimer);
        acknowledgementTimer = null;
      }
      acknowledgedAt = Date.now();
      noTickWarningShown = false;
      updateFeedStatus(asset, "Assinatura confirmada");
      setConnection("Assinatura XGlobal confirmada", `${asset} · ACK recebido; aguardando primeiro tick válido.`, "ACK CONFIRMADO", false);
      return;
    }
    if (message?.event === "symbol.price.update" && message.payload) {
      if (!acknowledged) return;
      if (String(message.payload.pair || "").trim().toUpperCase() !== asset) return;
      const before = tickCount;
      showLiveTick(asset, message.payload);
      if (tickCount > before) {
        // Reset backoff only after a sustained healthy connection, not on ACK alone.
        if (connectionOpenedAt && Date.now() - connectionOpenedAt >= 60_000) reconnectAttempt = 0;
        return;
      }
      setConnection("Atualização descartada", "Tick inválido, antigo ou com timestamp fora do limite; não foi exibido.", "DADO REJEITADO", false);
      return;
    }
    if (message?.error || message?.status === "error" || message?.event === "error") {
      const reason = String(message.error || message.message || "Assinatura rejeitada");
      updateFeedStatus(asset, "Assinatura falhou");
      setConnection("XGlobal rejeitou a inscrição", reason, "ERRO DE ASSINATURA", false);
      socket.close(4003, "XGlobal subscription rejected");
    }
  });

  socket.addEventListener("error", () => {
    if (activeStream !== socket) return;
    clearSocketTimers();
    updateFeedStatus(asset, "Erro de conexão");
    setConnection("Erro no canal XGlobal", "Falha no WebSocket. Será tentada uma reconexão automática.", "ERRO", false);
  });

  socket.addEventListener("close", (event) => {
    clearSocketTimers();
    if (activeStream !== socket) return;
    activeStream = null;
    updateFeedStatus(asset, "Desconectado");
    setConnection("Canal encerrado", `WebSocket fechado (${event.code}). Reconexão automática programada.`, "OFFLINE", false);
    if (assetSelect.value !== asset) return;
    reconnectAttempt += 1;
    const baseDelay = Math.min(30_000, 1500 * (2 ** Math.min(8, reconnectAttempt - 1)));
    const delay = baseDelay + Math.floor(Math.random() * 500);
    reconnectTimer = setTimeout(() => {
      if (assetSelect.value === asset) connectPassiveStream(asset);
    }, delay);
  });
}

async function loadSignal(asset) {
  const params = new URLSearchParams({ asset });
  const response = await fetch(`${API_BASE}/api/signal?${params}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`Sinal indisponível (${response.status})`);
  const signal = await response.json();
  document.querySelector("#signal-reason").textContent = signal.reason;
}

function updateClock() {
  document.querySelector("#local-clock").textContent = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date());
}

document.querySelectorAll("[data-timeframe]").forEach(b => b.addEventListener("click", () => setTimeframe(Number(b.dataset.timeframe))));

assetSelect.addEventListener("change", () => {
  reconnectAttempt = 0;
  updateSelectedAsset();
  loadSignal(assetSelect.value).catch((error) => {
    document.querySelector("#signal-reason").textContent = error.message;
  });
  connectPassiveStream(assetSelect.value);
});

async function initialize() {
  updateClock();
  window.setInterval(updateClock, 30_000);
  renderAssets([]);
  if (!API_BASE) {
    document.querySelector("#connection-detail").textContent = "Backend ainda não implantado";
    document.querySelector("#signal-reason").textContent = "Modo de demonstração seguro. Nenhum dado ou sinal foi fabricado.";
    return;
  }
  let catalogLoaded = false;
  try {
    const response = await fetch(`${API_BASE}/api/assets`, { cache: "no-store" });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.detail || `Catálogo XGlobal indisponível (${response.status}).`);
    }
    const { assets } = await response.json();
    if (!Array.isArray(assets) || assets.length === 0) {
      throw new Error("O catálogo público não retornou ativos OTC autorizados e abertos.");
    }
    renderAssets(assets);
    catalogLoaded = true;
    // The catalog is sufficient to begin the passive stream. A status or
    // signal endpoint failure must never prevent the live-feed connection.
    const results = await Promise.allSettled([loadStatus(), loadSignal(assetSelect.value)]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed) {
      setConnection("Catálogo confirmado; diagnóstico parcial", String(failed.reason?.message || failed.reason), "PARCIAL", false);
    }
    connectPassiveStream(assetSelect.value);
  } catch (error) {
    if (!catalogLoaded) renderAssets([]);
    setConnection(catalogLoaded ? "Catálogo confirmado; conexão pendente" : "Backend indisponível", error.message, "OFFLINE", false);
    document.querySelector("#signal-reason").textContent = "AGUARDAR: sem confirmação de dados reais da XGlobal.";
  }
}

initialize();
