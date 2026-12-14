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
        badge.className = "feed-status";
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
  document.querySelector("#asset-count").textContent = `${safeAssets.length} ativos`;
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

function showLiveTick(asset, payload) {
  const price = Number(payload.closePrice);
  const eventTime = Number(payload.time);
  const now = Date.now();
  if (!Number.isFinite(price) || price <= 0) return;
  if (!Number.isFinite(eventTime) || eventTime < 1_000_000_000_000 || eventTime > now + 120_000) return;
  if (now - eventTime > 25_000) return;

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

  tickCount = 0;
  lastValidTickAt = 0;
  lastMessageAt = Date.now();
  lastPrice = null;
  updateFeedStatus(asset, "Conectando");
  document.querySelector(".chart-price strong").textContent = "—";
  document.querySelector(".chart-change strong").textContent = "—";
  document.querySelector(".chart-empty strong").textContent = "Aguardando dados reais";
  document.querySelector(".chart-empty p").textContent = "Conectando ao fluxo público da XGlobal.";
  document.querySelector(".empty-state-label").textContent = "AGUARDANDO ACK E TICKS";

  const wsBase = API_BASE.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
  const socket = new WebSocket(`${wsBase}/stream?symbol=${encodeURIComponent(asset)}`);
  activeStream = socket;
  let acknowledged = false;
  let heartbeatTimer = null;
  let watchdogTimer = null;

  const clearSocketTimers = () => {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (watchdogTimer) clearInterval(watchdogTimer);
  };

  socket.addEventListener("open", () => {
    if (activeStream !== socket) return;
    lastMessageAt = Date.now();
    setConnection("WebSocket conectado", `Handshake aberto para ${asset}; aguardando ACK de assinatura.`, "WS ABERTO", false);
    heartbeatTimer = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) {
        try { socket.send(JSON.stringify({ event: "ping" })); } catch {}
      }
    }, 20_000);
    watchdogTimer = setInterval(() => {
      if (activeStream !== socket) return;
      const age = Date.now() - lastMessageAt;
      if (acknowledged && lastValidTickAt && Date.now() - lastValidTickAt > 25_000) {
        updateFeedStatus(asset, "Sem tick recente");
        setConnection("Feed sem atualização recente", `${asset} · último tick há ${Math.round((Date.now() - lastValidTickAt) / 1000)} s.`, "DADOS ANTIGOS", false);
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
      reconnectAttempt = 0;
      updateFeedStatus(asset, "Assinatura confirmada");
      setConnection("Assinatura XGlobal confirmada", `${asset} · ACK recebido; aguardando primeiro tick válido.`, "ACK CONFIRMADO", false);
      return;
    }
    if (message?.event === "symbol.price.update" && message.payload) {
      if (String(message.payload.pair || "").trim().toUpperCase() !== asset) return;
      const before = tickCount;
      showLiveTick(asset, message.payload);
      if (tickCount > before) return;
      setConnection("Atualização descartada", "Tick inválido, antigo ou com timestamp fora do limite; não foi exibido.", "DADO REJEITADO", false);
      return;
    }
    if (message?.error || message?.status === "error" || message?.event === "error") {
      const reason = String(message.error || message.message || "Assinatura rejeitada");
      updateFeedStatus(asset, "Assinatura falhou");
      setConnection("XGlobal rejeitou a inscrição", reason, "ERRO DE ASSINATURA", false);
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
    const delay = Math.min(30_000, 1500 * (2 ** Math.min(4, reconnectAttempt - 1)));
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

assetSelect.addEventListener("change", () => {
  updateSelectedAsset();
  loadSignal(assetSelect.value).catch((error) => {
    document.querySelector("#signal-reason").textContent = error.message;
  });
  connectPassiveStream(assetSelect.value);
});

async function initialize() {
  updateClock();
  window.setInterval(updateClock, 30_000);
  renderAssets(staticAssets);
  if (!API_BASE) {
    document.querySelector("#connection-detail").textContent = "Backend ainda não implantado";
    document.querySelector("#signal-reason").textContent = "Modo de demonstração seguro. Nenhum dado ou sinal foi fabricado.";
    return;
  }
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
    await Promise.all([loadStatus(), loadSignal(assetSelect.value)]);
    connectPassiveStream(assetSelect.value);
  } catch (error) {
    setConnection("Backend indisponível", error.message, "OFFLINE", false);
    document.querySelector("#signal-reason").textContent = "AGUARDAR: sem confirmação de dados reais da XGlobal.";
  }
}

initialize();
