// Use module style for clarity
const API_ROOT = "https://query1.finance.yahoo.com";

const $ = (id) => document.getElementById(id);

// Elements
const symbolInput = $("symbolInput");
const searchBtn = $("searchBtn");
const intervalSelect = $("intervalSelect");
const darkToggle = $("darkToggle");
const soundToggle = $("soundToggle");

const stockSymbol = $("stockSymbol");
const stockName = $("stockName");
const priceDisplay = $("priceDisplay");
const changeDisplay = $("changeDisplay");
const prevClose = $("prevClose");
const dayHigh = $("dayHigh");
const dayLow = $("dayLow");
const volumeEl = $("volume");

const tickerList = $("tickerList");
const newsList = $("newsList");

let currentSymbol = "AAPL";
let lastPrice = null;
let pollInterval = Number(intervalSelect.value);
let pollHandle = null;
let chart = null;
let chartData = { labels: [], datasets: [] };
let alertAudio = null;

// small helper for formatting
const nf = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const nfInt = new Intl.NumberFormat();

function setTheme(dark) {
  if (dark) document.body.classList.add("dark");
  else document.body.classList.remove("dark");
}

darkToggle.addEventListener("change", (e) => setTheme(e.target.checked));

// Quick picks
document.querySelectorAll(".pill").forEach(btn => {
  btn.addEventListener("click", () => {
    symbolInput.value = btn.textContent.trim();
    doSearch();
  });
});

// Search handler
searchBtn.addEventListener("click", doSearch);
symbolInput.addEventListener("keyup", (e) => {
  if (e.key === "Enter") doSearch();
});

intervalSelect.addEventListener("change", () => {
  pollInterval = Number(intervalSelect.value);
  restartPolling();
});

// create audio alert
function ensureAudio() {
  if (!alertAudio) {
    alertAudio = new Audio(
      "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA="
    ); // tiny silent wav placeholder (bypass browser requirement)
  }
}

// Ticker list push
function pushTick(symbol, price, changePercent) {
  const div = document.createElement("div");
  div.className = "tick " + (changePercent >= 0 ? "up" : "down");
  div.innerHTML = `<div class="sym">${symbol}</div><div class="price-small">$${nf.format(price)}</div>`;
  tickerList.prepend(div);
  // limit
  if (tickerList.childElementCount > 12) tickerList.removeChild(tickerList.lastChild);
}

// Update DOM with quote
function updateQuoteUI(quote) {
  const price = quote.regularMarketPrice;
  const change = quote.regularMarketChange;
  const changePercent = quote.regularMarketChangePercent;

  // innerHTML updates as requested
  priceDisplay.innerHTML = `$${nf.format(price)}`;
  changeDisplay.innerHTML = `${change >= 0 ? "▲" : "▼"} ${nf.format(change)} (${nf.format(changePercent)}%)`;

  prevClose.innerHTML = quote.regularMarketPreviousClose != null ? `$${nf.format(quote.regularMarketPreviousClose)}` : "—";
  dayHigh.innerHTML = quote.regularMarketDayHigh != null ? `$${nf.format(quote.regularMarketDayHigh)}` : "—";
  dayLow.innerHTML = quote.regularMarketDayLow != null ? `$${nf.format(quote.regularMarketDayLow)}` : "—";
  volumeEl.innerHTML = quote.regularMarketVolume != null ? nfInt.format(quote.regularMarketVolume) : "—";

  stockSymbol.innerHTML = quote.symbol;
  stockName.innerHTML = quote.shortName || quote.longName || "—";

  // classes for up/down
  priceDisplay.classList.remove("up", "down");
  changeDisplay.classList.remove("up", "down");
  if (change > 0) { priceDisplay.classList.add("up"); changeDisplay.classList.add("up"); }
  else if (change < 0) { priceDisplay.classList.add("down"); changeDisplay.classList.add("down"); }

  // ticker push
  pushTick(quote.symbol, price, changePercent);

  // sound alert on drop (optional)
  if (soundToggle.checked && lastPrice != null && price < lastPrice) {
    ensureAudio();
    try { alertAudio.play(); } catch (e) { /* ignore */ }
  }

  // update lastPrice
  lastPrice = price;
}

// Fetch quote via Yahoo endpoint
async function fetchQuote(symbol) {
  const url = `${API_ROOT}/v7/finance/quote?symbols=${encodeURIComponent(symbol)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("quote fetch failed");
  const payload = await res.json();
  const quote = payload?.quoteResponse?.result?.[0];
  if (!quote) throw new Error("no quote data");
  return quote;
}

// Fetch chart data (intraday)
async function fetchChart(symbol, range = "1d", interval = "2m") {
  const url = `${API_ROOT}/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}&corsDomain=finance.yahoo.com`;
  const res = await fetch(url);
  if (!res.ok) throw new Error("chart fetch failed");
  const payload = await res.json();
  const chart = payload?.chart?.result?.[0];
  if (!chart) throw new Error("no chart data");
  const timestamps = chart.timestamp || [];
  const closes = (chart.indicators?.quote?.[0]?.close) || [];
  // convert timestamps to friendly labels
  const labels = timestamps.map(t => {
    const d = new Date(t * 1000);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  });
  return { labels, closes };
}

// Fetch news (best-effort). Yahoo doesn't guarantee a simple news endpoint; try search endpoint.
async function fetchNews(symbol) {
  try {
    const url = `${API_ROOT}/v1/finance/search?q=${encodeURIComponent(symbol)}&newsCount=5`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const payload = await res.json();
    return payload?.news || payload?.quotes?.[0]?.news || [];
  } catch (e) {
    return [];
  }
}

// Update chart (Chart.js)
function initChart() {
  const ctx = document.getElementById("priceChart").getContext("2d");
  chartData = {
    labels: [],
    datasets: [{
      label: "Price",
      data: [],
      tension: 0.2,
      fill: true,
      borderWidth: 1.8,
      pointRadius: 0
    }]
  };

  if (chart) chart.destroy();

  chart = new Chart(ctx, {
    type: "line",
    data: chartData,
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { display: true },
        y: { display: true }
      }
    }
  });
}

function setChartData(labels, data) {
  if (!chart) initChart();
  chart.data.labels = labels;
  chart.data.datasets[0].data = data;
  chart.update();
}

// Main refresh step
async function refreshOnce(symbol) {
  try {
    const [quote, chartResp, news] = await Promise.allSettled([
      fetchQuote(symbol),
      fetchChart(symbol),
      fetchNews(symbol)
    ]);

    if (quote.status === "fulfilled") updateQuoteUI(quote.value);
    else console.warn("Quote error:", quote.reason);

    if (chartResp.status === "fulfilled") {
      setChartData(chartResp.value.labels, chartResp.value.closes);
    }

    // render news (best-effort)
    if (news.status === "fulfilled") {
      const items = news.value || [];
      newsList.innerHTML = "";
      if (items.length === 0) {
        newsList.innerHTML = `<p class="muted">No news fetched (endpoint may be limited). You can integrate a News API for richer results.</p>`;
      } else {
        items.slice(0,5).forEach(n => {
          const div = document.createElement("div");
          div.className = "news-item";
          const title = (n.title || n.headline || n.summary || "No title");
          const src = n.source || n.publisher || n.providerName || "";
          div.innerHTML = `<div class="title">${title}</div><div class="src">${src}</div>`;
          newsList.appendChild(div);
        });
      }
    } else {
      newsList.innerHTML = `<p class="muted">News unavailable: ${news.reason}</p>`;
    }
  } catch (err) {
    console.error("refreshOnce error", err);
  }
}

function startPolling(symbol) {
  if (pollHandle) clearInterval(pollHandle);
  // initial immediate call
  refreshOnce(symbol);
  pollHandle = setInterval(() => refreshOnce(symbol), pollInterval);
}

function restartPolling() {
  if (currentSymbol) startPolling(currentSymbol);
}

// perform search
function doSearch() {
  const s = (symbolInput.value || currentSymbol || "").trim().toUpperCase();
  if (!s) return;
  currentSymbol = s;
  lastPrice = null;
  initChart();
  startPolling(currentSymbol);
}

// initial setup
(function init() {
  // wire quick actions
  document.addEventListener("click", (e) => {
    const p = e.target.closest(".pill");
    if (p) { symbolInput.value = p.textContent.trim(); doSearch(); }
  });

  // keyboard focus logic
  symbolInput.focus();

  // init chart and start with default symbol
  initChart();
  symbolInput.value = currentSymbol;
  startPolling(currentSymbol);

  // dark toggle from system preference
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  setTheme(prefersDark);
  darkToggle.checked = prefersDark;
})();
