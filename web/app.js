const API_BASE = (window.TITAN_API_BASE || "").replace(/\/+$/, "");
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
  const response = await fetch(`${API_BASE}/api/status`, { cache: "no-store" });
  if (!response.ok) throw new Error(`Status indisponível (${response.status})`);
  const status = await response.json();
  document.querySelector("#model-state").textContent = status.models.state;
  const handshakeVerified = status.connector.state === "HANDSHAKE_VERIFIED";
  document.querySelector("#connection-title").textContent = handshakeVerified ? "Handshake testado" : status.connector.state === "CONNECTED" ? "Conectado" : "Não conectado";
  document.querySelector("#connection-detail").textContent = status.connector.detail;
  document.querySelector("#connection-metric").textContent = handshakeVerified ? "Handshake OK" : "Offline";
  const connectionDot = document.querySelector(".metric-value .value-dot");
  if (connectionDot) connectionDot.className = `value-dot ${handshakeVerified ? "green" : "red"}`;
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
    if (!response.ok) throw new Error(`Lista de ativos indisponível (${response.status}).`);
    const { assets } = await response.json();
    renderAssets(assets);
    await Promise.all([loadStatus(), loadSignal(assetSelect.value)]);
  } catch (error) {
    document.querySelector("#connection-detail").textContent = "Backend configurado, mas indisponível";
    document.querySelector("#signal-reason").textContent = error.message;
  }
}

initialize();
