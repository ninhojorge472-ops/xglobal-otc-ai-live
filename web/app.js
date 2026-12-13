const assetSelect = document.querySelector("#asset-select");
const assetTable = document.querySelector("#asset-table");
const staticAssets = [
  "ADAUSDT.OTC",
  "BTCUSDT.OTC",
  "ETHUSDT.OTC",
  "SOLUSDT.OTC",
  "XRPUSDT.OTC",
  "EURUSD.OTC",
  "GBPUSD.OTC",
  "EURGBP.OTC",
  "USDJPY.OTC",
  "GOOGLUSDT.OTC",
];

function renderAssets(assets) {
  assetSelect.replaceChildren(...assets.map((asset) => {
    const option = document.createElement("option");
    option.value = asset;
    option.textContent = asset;
    return option;
  }));
  document.querySelector("#asset-count").textContent = `${assets.length} ativos`;
  assetTable.replaceChildren(...assets.map((asset) => {
    const row = document.createElement("tr");
    const symbol = document.createElement("td");
    symbol.textContent = asset;
    const feed = document.createElement("td");
    const feedStatus = document.createElement("span");
    feedStatus.className = "feed-status";
    feedStatus.textContent = "Sem conexão";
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
  const response = await fetch("/api/status", { cache: "no-store" });
  if (!response.ok) throw new Error(`Status indisponível (${response.status})`);
  const status = await response.json();
  document.querySelector("#model-state").textContent = status.models.state;
  document.querySelector("#connection-title").textContent = status.connector.state === "CONNECTED" ? "Conectado" : "Não conectado";
  document.querySelector("#connection-detail").textContent = status.connector.detail;
}

async function loadProviders() {
  const select = document.querySelector("#provider-select");
  try {
    const response = await fetch("/api/providers", { cache: "no-store" });
    if (!response.ok) throw new Error("Lista de IAs indisponível");
    const { providers } = await response.json();
    const entries = Object.entries(providers);
    select.replaceChildren(...entries.map(([id, provider]) => {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = `${provider.name}${provider.configured ? " • configurada" : " • sem chave"}`;
      return option;
    }));
  } catch (_error) {
    select.replaceChildren(new Option("Sem servidor local", ""));
  }
}

async function loadReferenceMarket(asset) {
  const empty = document.querySelector(".chart-empty");
  try {
    const response = await fetch(`/api/reference-market?asset=${encodeURIComponent(asset)}`, { cache: "no-store" });
    if (!response.ok) throw new Error("Fonte de referência indisponível");
    const market = await response.json();
    if (market.candles.length) {
      empty.style.display = "none";
      document.querySelector(".chart-footer").insertAdjacentHTML("beforeend", "");
      document.querySelector(".chart-price strong").textContent = market.candles.at(-1).close.toLocaleString("pt-BR");
      document.querySelector(".chart-change strong").textContent = market.state === "LIVE_REFERENCE" ? "Referência ao vivo" : "Referência atrasada";
      drawCandles(market.candles);
    } else {
      empty.style.display = "flex";
    }
  } catch (_error) {
    empty.style.display = "flex";
  }
}

function drawCandles(candles) {
  const canvas = document.querySelector("#reference-chart");
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = rect.width * scale;
  canvas.height = rect.height * scale;
  const context = canvas.getContext("2d");
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, rect.width, rect.height);
  const lows = candles.map((candle) => candle.low);
  const highs = candles.map((candle) => candle.high);
  const low = Math.min(...lows);
  const high = Math.max(...highs);
  const range = high - low || 1;
  const slot = rect.width / candles.length;
  context.lineWidth = 1;
  candles.forEach((candle, index) => {
    const x = index * slot + slot / 2;
    const highY = rect.height - ((candle.high - low) / range) * rect.height;
    const lowY = rect.height - ((candle.low - low) / range) * rect.height;
    const openY = rect.height - ((candle.open - low) / range) * rect.height;
    const closeY = rect.height - ((candle.close - low) / range) * rect.height;
    const up = candle.close >= candle.open;
    context.strokeStyle = up ? "#41d6a1" : "#fb7377";
    context.fillStyle = up ? "#41d6a1" : "#fb7377";
    context.beginPath();
    context.moveTo(x, highY);
    context.lineTo(x, lowY);
    context.stroke();
    const bodyTop = Math.min(openY, closeY);
    const bodyHeight = Math.max(1, Math.abs(closeY - openY));
    context.fillRect(x - Math.max(1, slot * 0.28), bodyTop, Math.max(2, slot * 0.56), bodyHeight);
  });
}

async function analyzeReference() {
  const provider = document.querySelector("#provider-select").value;
  const asset = assetSelect.value;
  const reason = document.querySelector("#signal-reason");
  if (!provider) {
    reason.textContent = "Servidor local necessário para usar uma IA.";
    return;
  }
  reason.textContent = "Consultando provedor configurado...";
  try {
    const response = await fetch(`/api/analyze?provider=${encodeURIComponent(provider)}&asset=${encodeURIComponent(asset)}`, { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Análise indisponível");
    reason.textContent = `${payload.provider} / ${payload.model}: ${payload.text}`;
  } catch (error) {
    reason.textContent = error.message;
  }
}

async function loadSignal(asset) {
  const params = new URLSearchParams({ asset });
  const response = await fetch(`/api/signal?${params}`, { cache: "no-store" });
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
  loadReferenceMarket(assetSelect.value);
  loadSignal(assetSelect.value).catch((error) => {
    document.querySelector("#signal-reason").textContent = error.message;
  });
});

document.querySelector("#analyze-button").addEventListener("click", analyzeReference);
window.addEventListener("resize", () => loadReferenceMarket(assetSelect.value));

async function initialize() {
  updateClock();
  window.setInterval(updateClock, 30_000);
  renderAssets(staticAssets);
  await loadProviders();
  await loadReferenceMarket(assetSelect.value);
  try {
    const response = await fetch("/api/assets", { cache: "no-store" });
    if (!response.ok) throw new Error("API local não disponível nesta hospedagem.");
    const { assets } = await response.json();
    renderAssets(assets);
    await Promise.all([loadStatus(), loadSignal(assetSelect.value)]);
  } catch (error) {
    document.querySelector("#connection-detail").textContent = "Fonte de dados não configurada";
    document.querySelector("#signal-reason").textContent = "Interface estática em modo seguro; nenhum sinal foi gerado.";
  }
}

initialize();
