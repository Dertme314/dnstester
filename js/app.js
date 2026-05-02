import { providers as defaultProviders } from "./providers.js";
import { LatencyChart } from "./chart.js";

let TIMEOUT_MS = 5000;
const STAGGER_MS = 150;
let MOVING_AVG_WINDOW = 10;
const INTERVALS = [50, 100, 250, 500, 1000, 2000, 5000, 10000];
let intervalIdx = 4;
let interval = INTERVALS[intervalIdx];
let waveLimit = 0;

const allProviders = [...defaultProviders];
let providers = [];
let chart = null,
  isRunning = false,
  abortController = null,
  intervalTimer = null,
  waveCount = 0;
let stats = [];
let fullHistory = [];

function initStats() {
  stats = providers.map(() => ({
    samples: [],
    current: null,
    avg: null,
    min: null,
    max: null,
    jitter: null,
    movingAvg: null,
    grade: null,
    health: null,
    coldStartFiltered: false,
    failCount: 0,
    isOffline: false,
  }));
}

function loadProviders(reg = "global") {
  providers =
    reg === "all"
      ? [...allProviders]
      : allProviders.filter((p) => p.region === reg || p.region === "global");
  const saved = localStorage.getItem("dns-custom-providers");
  if (saved) {
    try {
      providers = [...providers, ...JSON.parse(saved)];
    } catch (e) {}
  }
  initStats();
}

window.updateHover = (text) => {
  const el = $("hover-region-name");
  if (el) el.textContent = text;
};

window.setRegion = (reg) => {
  loadProviders(reg);
  const labels = {
    global: "Global Tier",
    na: "North America",
    eu: "Europe",
    asia: "Asia-Pacific",
    me: "Middle East",
    ru: "Russia & CIS",
    all: "Universal Testing",
  };
  $("current-region-display").textContent = labels[reg];
  document
    .querySelectorAll(".region-btn")
    .forEach((b) =>
      b.classList.toggle("active", b.textContent === labels[reg]),
    );
  if (chart) {
    buildCards();
    buildLegend();
    chart.providers = providers;
    chart.reset();
  }
  closeModal("region-modal");
};

loadProviders();

window.openModal = (id) => {
  const el = $(id);
  if (el) el.classList.add("active");
};
window.closeModal = (id) => {
  const el = $(id);
  if (el) el.classList.remove("active");
};

const $ = (id) => document.getElementById(id);
const runBtn = $("run-btn"),
  resetBtn = $("reset-btn"),
  copyBtn = $("copy-btn");
const statusWaves = $("status-waves"),
  statusSamples = $("status-samples");
const statusBest = $("status-best"),
  healthPill = $("health-pill");
const providerGrid = $("provider-grid"),
  streamText = $("stream-text");
const customBtn = $("add-provider-btn"),
  settingsBtn = $("settings-btn");
const customSave = $("save-custom-btn"),
  exportBtn = $("export-btn");
const cfgTimeout = $("cfg-timeout"),
  cfgAvgWindow = $("cfg-avg-window"),
  cfgWaveLimit = $("cfg-wave-limit");

function host(u) {
  try {
    return new URL(u).hostname;
  } catch {
    return u;
  }
}

window.adjustInterval = (dir) => {
  intervalIdx = Math.max(0, Math.min(INTERVALS.length - 1, intervalIdx + dir));
  interval = INTERVALS[intervalIdx];
  const display = $("interval-display");
  display.value =
    interval < 1000 ? `${interval}ms` : `${(interval / 1000).toFixed(1)}s`;
  display.animate([{ transform: "scale(1.2)" }, { transform: "scale(1)" }], {
    duration: 200,
  });
};

function calcJitter(s) {
  if (s.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < s.length; i++) sum += Math.abs(s[i] - s[i - 1]);
  return Math.round(sum / (s.length - 1));
}

function getGrade(avg) {
  if (avg === null) return "--";
  if (avg < 20) return "A+";
  if (avg < 35) return "A";
  if (avg < 60) return "B";
  if (avg < 100) return "C";
  return "F";
}

function updateProviderStats(idx, val) {
  const s = stats[idx];
  if (!s.coldStartFiltered && waveCount < 2) {
    s.coldStartFiltered = true;
    return;
  }
  s.samples.push(val);
  if (s.samples.length > 100) s.samples.shift();
  s.current = val;
  s.min = s.min === null ? val : Math.min(s.min, val);
  s.max = s.max === null ? val : Math.max(s.max, val);
  s.avg = Math.round(s.samples.reduce((a, b) => a + b, 0) / s.samples.length);
  s.jitter = calcJitter(s.samples);
  const windowSamples = s.samples.slice(-MOVING_AVG_WINDOW);
  s.movingAvg = Math.round(
    windowSamples.reduce((a, b) => a + b, 0) / windowSamples.length,
  );
  s.grade = getGrade(s.avg);
  s.health = Math.max(0, Math.min(100, Math.round(100 - s.avg / 2 - s.jitter)));
}

function buildCards() {
  providerGrid.innerHTML = providers
    .map(
      (p, i) => `
        <div class="provider-card" id="card-${i}" onclick="openSetup(${i})">
            <button class="delete-btn" onclick="event.stopPropagation(); deleteProvider(${i})" title="Remove Provider">×</button>
            <div class="offline-badge" id="offline-${i}">FAILED!</div>
            <div class="card-badges">
                <div class="badge rank-badge" id="rank-${i}"></div>
                <div class="badge grade-box" id="grade-${i}"></div>
            </div>
            <div class="card-content">
                <div class="provider-header">
                    <div class="provider-title">${p.name}</div>
                    <div class="provider-sub">${host(p.url)}</div>
                </div>
                <div class="latency-display">
                    <div class="latency-num idle" id="cur-${i}">--</div>
                    <div class="latency-ms" id="unit-${i}">ms</div>
                </div>
                <div class="progress-track">
                    <div class="progress-fill" id="spark-${i}" style="background:${p.color}"></div>
                </div>
                <div class="mini-stats">
                    <div class="stat-item"><div class="stat-label">AVG</div><div class="stat-val" id="avg-${i}">--</div></div>
                    <div class="stat-item"><div class="stat-label">MIN</div><div class="stat-val" id="min-${i}">--</div></div>
                    <div class="stat-item"><div class="stat-label">MAX</div><div class="stat-val" id="max-${i}">--</div></div>
                    <div class="stat-item"><div class="stat-label">JIT</div><div class="stat-val" id="jit-${i}">--</div></div>
                </div>
            </div>
        </div>
    `,
    )
    .join("");
}

function buildLegend() {
  const legend = $("chart-legend");
  legend.innerHTML = providers
    .map(
      (p, i) => `
        <span class="legend-pill" data-index="${i}">
            <span class="legend-dot" style="background:${p.color}"></span>
            ${p.name}
        </span>
    `,
    )
    .join("");
  legend.querySelectorAll(".legend-pill").forEach((el) => {
    el.addEventListener("click", () => {
      const idx = parseInt(el.dataset.index);
      el.classList.toggle("hidden");
      chart.toggleProvider(idx);
    });
  });
}

function renderCard(i) {
  const s = stats[i];
  const cur = $(`cur-${i}`),
    avg = $(`avg-${i}`),
    min = $(`min-${i}`),
    max = $(`max-${i}`),
    jit = $(`jit-${i}`);
  const spark = $(`spark-${i}`),
    grade = $(`grade-${i}`);
  const card = $(`card-${i}`);

  if (s.isOffline || s.tooSlow) {
    if (card && s.isOffline) card.classList.add("offline");
    const offlineBadge = $(`offline-${i}`);
    if (offlineBadge) {
      offlineBadge.textContent = s.tooSlow ? "TOO SLOW!" : "FAILED!";
      offlineBadge.classList.add("visible");
    }
    cur.textContent = "--";
    cur.className = "latency-num idle";
    grade.classList.remove("visible");
    spark.style.width = "0%";
    return;
  }

  if (s.current !== null) {
    const offlineBadge = $(`offline-${i}`);
    if (offlineBadge) offlineBadge.classList.remove("visible");
    cur.textContent = s.current;
    cur.className = `latency-num ${s.current < 40 ? "good" : s.current < 100 ? "ok" : "bad"}`;
    avg.textContent = s.avg;
    min.textContent = s.min;
    max.textContent = s.max;
    jit.textContent = s.jitter;
    grade.textContent = s.grade;
    grade.className = `badge grade-box grade-${s.grade.toLowerCase().replace("+", "plus")} visible`;
    spark.style.width = `${Math.min(100, (s.current / 200) * 100)}%`;
  }
}

function renderRankings() {
  const sorted = stats
    .map((s, i) => ({
      i,
      avg: s.avg || 9999,
      isOffline: s.isOffline,
      hasData: s.samples.length > 0,
    }))
    .sort((a, b) => {
      // Offline always last
      if (a.isOffline !== b.isOffline) return a.isOffline ? 1 : -1;
      // No data goes after those with data
      if (a.hasData !== b.hasData) return a.hasData ? -1 : 1;
      return a.avg - b.avg;
    });

  sorted.forEach((item, rank) => {
    const card = $(`card-${item.i}`);
    const badge = $(`rank-${item.i}`);
    if (card) card.style.order = rank;
    if (badge) {
      badge.textContent = `#${rank + 1}`;
      badge.className = "badge rank-badge visible";
      if (!item.isOffline && item.hasData) {
        if (rank === 0) badge.classList.add("rank-gold");
        else if (rank === 1) badge.classList.add("rank-silver");
        else if (rank === 2) badge.classList.add("rank-bronze");
      } else {
        badge.style.opacity = "0.5";
      }
    }
  });
}

function renderStatus() {
  statusWaves.textContent = waveCount;
  statusSamples.textContent = stats.reduce((a, b) => a + b.samples.length, 0);
  const best = stats.reduce(
    (prev, curr) => (prev && prev.avg < curr.avg ? prev : curr),
    null,
  );
  if (best && best.avg) {
    const p = providers[stats.indexOf(best)];
    statusBest.textContent = `${p.name} (${best.avg}ms)`;
    healthPill.textContent = `Overall Health: ${best.health}/100`;
    healthPill.className = `health-badge ${best.health > 80 ? "good" : best.health > 50 ? "ok" : "bad"}`;
  }
}

window.openModal = (id) => $(id).classList.add("active");
window.closeModal = (id) => $(id).classList.remove("active");

window.openSetup = (i) => {
  openModal("setup-modal");
  renderSetupContent(i, "win");
};

window.closeSetup = () => closeModal("setup-modal");

window.renderSetupContent = (i, platform) => {
  const p = providers[i];
  const hostName = host(p.url);
  const card = $("modal-card");
  const winIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M0 3.449L9.75 2.1v9.451H0V3.449zM0 12.45h9.75v9.451L0 20.551V12.45zM10.71 1.95L24 0v11.55h-13.29V1.95zm0 10.5H24V24l-13.29-1.95V12.45z"/></svg>`;
  const appleIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M17.057 12.781c.032 2.588 2.254 3.462 2.287 3.473-.021.068-.354 1.211-1.168 2.399-.705 1.028-1.437 2.053-2.589 2.073-1.132.02-1.498-.669-2.793-.669-1.294 0-1.7.649-2.774.689-1.112.04-1.954-.987-2.662-2.013-1.448-2.099-2.553-5.918-1.063-8.503.74-1.285 2.062-2.098 3.493-2.119 1.082-.02 2.102.727 2.766.727.662 0 1.905-.901 3.205-.77 1.114.047 2.122.556 2.791 1.343-1.144.69-1.921 1.952-1.903 3.344zM15.03 4.316c-.733.889-1.96 1.554-3.141 1.455-.153-1.173.411-2.404 1.088-3.21.734-.872 2.043-1.503 3.122-1.56.141 1.238-.336 2.426-1.069 3.315z"/></svg>`;
  const androidIcon = `<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M17.523 15.3414c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9997.9993-.9997c.5511 0 .9993.4486.9993.9997s-.4482.9997-.9993.9997m-11.046 0c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9997.9993-.9997c.5511 0 .9993.4486.9993.9997s-.4482.9997-.9993.9997m11.4045-6.0232l1.9973-3.4592a.416.416 0 00-.1521-.5676.4164.4164 0 00-.5681.1522l-2.0103 3.4818a11.3323 11.3323 0 00-6.3054 0L8.8327 5.4454a.4164.4164 0 00-.5681-.1522.416.416 0 00-.1521.5676l1.9973 3.4592C6.5501 10.3707 4.0151 13.5213 4 17.144h16c-.0151-3.6227-2.5501-6.7733-6.1185-7.8258"/></svg>`;
  let steps = "";
  if (platform === "win") {
    steps = `
            <div class="setup-step">1. Open <b>Settings</b> > <b>Network & internet</b></div>
            <div class="setup-step">2. Click <b>Wi-Fi</b> or <b>Ethernet</b> > <b>Hardware properties</b></div>
            <div class="setup-step">3. Click <b>Edit</b> next to DNS server assignment</div>
            <div class="setup-step">4. Change to <b>Manual</b>, toggle <b>IPv4</b> On</div>
            <div class="setup-step">5. Set DNS over HTTPS to <b>On (encrypted only)</b></div>
            <div class="setup-step">6. Paste URL: <code class="copyable" onclick="copyText('${p.url}', this)">${p.url}</code></div>
        `;
  } else if (platform === "apple") {
    steps = `
            <div class="setup-step">1. Best way: Download a <b>DNS Profile</b> from the provider's site</div>
            <div class="setup-step">2. Or manual (Wi-Fi only): <b>Settings</b> > <b>Wi-Fi</b></div>
            <div class="setup-step">3. Tap <b>(i)</b> next to your network > <b>Configure DNS</b></div>
            <div class="setup-step">4. Set to <b>Manual</b> and add Server: <b>1.1.1.1</b></div>
        `;
  } else if (platform === "android") {
    steps = `
            <div class="setup-step">1. Open <b>Settings</b> > <b>Network & Internet</b></div>
            <div class="setup-step">2. Tap <b>Private DNS</b></div>
            <div class="setup-step">3. Select <b>Private DNS provider hostname</b></div>
            <div class="setup-step">4. Enter hostname: <code class="copyable" onclick="copyText('${hostName}', this)">${hostName}</code></div>
        `;
  }
  card.innerHTML = `
        <div class="modal-header">
            <div>
                <div class="modal-title">Setup ${p.name}</div>
                <div class="modal-subtitle">Follow these steps to encrypt your traffic</div>
            </div>
            <button class="modal-close" onclick="closeSetup()">×</button>
        </div>
        <div class="modal-tabs">
            <button class="modal-tab ${platform === "win" ? "active" : ""}" onclick="renderSetupContent(${i}, 'win')">${winIcon} Windows 11</button>
            <button class="modal-tab ${platform === "apple" ? "active" : ""}" onclick="renderSetupContent(${i}, 'apple')">${appleIcon} Apple</button>
            <button class="modal-tab ${platform === "android" ? "active" : ""}" onclick="renderSetupContent(${i}, 'android')">${androidIcon} Android</button>
        </div>
        <div class="modal-body">${steps}</div>
        <div class="modal-footer">
            <div class="footer-label">DoH ENDPOINT URL (Click to copy)</div>
            <code class="copyable" onclick="copyText('${p.url}', this)">${p.url}</code>
        </div>
    `;
};

window.copyText = (text, el) => {
  navigator.clipboard.writeText(text);
  const original = el.innerHTML;
  el.innerHTML = "✓ Copied";
  el.style.color = "var(--success)";
  setTimeout(() => {
    el.innerHTML = original;
    el.style.color = "";
  }, 1500);
};

function copyReport() {
  const rows = providers.map((p, i) => {
    const s = stats[i];
    return `| ${p.name} | ${s.avg ?? "--"}ms | ${s.min ?? "--"}ms | ${s.max ?? "--"}ms | ${s.jitter ?? "--"}ms | ${s.movingAvg ?? "--"}ms | ${s.grade ?? "--"} | ${s.health ?? "--"} |`;
  });
  const md = [
    `## DNS Benchmark Report — ${new Date().toLocaleString()}`,
    `| Provider | Avg | Min | Max | Jitter | MA(10) | Grade | Health |`,
    `|----------|-----|-----|-----|--------|--------|-------|--------|`,
    ...rows,
  ].join("\n");
  navigator.clipboard.writeText(md).then(() => {
    const toast = $("copy-toast");
    toast.classList.add("active");
    setTimeout(() => toast.classList.remove("active"), 2500);
  });
}

function addCustomProvider() {
  const name = $("custom-name").value.trim();
  const url = $("custom-url").value.trim();
  const color = $("custom-color").value;
  if (!name || !url) {
    alert("Name and URL required.");
    return;
  }
  if (!url.startsWith("https://")) {
    alert("HTTPS required.");
    return;
  }
  const newProvider = { name, url, color };
  const currentCustom = JSON.parse(
    localStorage.getItem("dns-custom-providers") || "[]",
  );
  currentCustom.push(newProvider);
  saveCustomProviders(currentCustom);
  providers.push(newProvider);
  stats.push({
    samples: [],
    current: null,
    avg: null,
    min: null,
    max: null,
    jitter: null,
    movingAvg: null,
    grade: null,
    health: null,
    coldStartFiltered: false,
  });
  buildCards();
  buildLegend();
  chart.providers = providers;
  chart.history.push([]);
  chart.draw();
  $("custom-name").value = "";
  $("custom-url").value = "";
  closeModal("custom-provider-modal");
}

function saveCustomProviders(customList) {
  localStorage.setItem("dns-custom-providers", JSON.stringify(customList));
}

window.deleteProvider = (idx) => {
  if (isRunning) {
    alert("Stop benchmark first.");
    return;
  }
  if (!confirm(`Remove ${providers[idx].name}?`)) return;
  const custom = JSON.parse(
    localStorage.getItem("dns-custom-providers") || "[]",
  );
  const p = providers[idx];
  saveCustomProviders(custom.filter((c) => c.url !== p.url));
  providers.splice(idx, 1);
  stats.splice(idx, 1);
  buildCards();
  buildLegend();
  chart.providers = providers;
  chart.history.splice(idx, 1);
  chart.draw();
};

function exportData() {
  const data = {
    session: new Date().toISOString(),
    config: { timeout: TIMEOUT_MS, avgWindow: MOVING_AVG_WINDOW, interval },
    providers: providers.map((p, i) => ({
      name: p.name,
      url: p.url,
      stats: stats[i],
    })),
    history: fullHistory,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `dns-benchmark-${Date.now()}.json`;
  a.click();
}

async function runWave(signal) {
  waveCount++;
  const waveId = waveCount;
  const currentLatencies = new Array(providers.length).fill(null);
  
  const probeTasks = providers.map(async (p, i) => {
    if (stats[i].isOffline) return;
    if (signal?.aborted) return;
    
    // Small stagger to avoid browser request limits
    await new Promise(r => setTimeout(r, i * 20));
    
    const card = $(`card-${i}`);
    if (card) card.classList.add("testing");
    
    const probeController = new AbortController();
    const probeSignal = probeController.signal;
    const timeoutId = setTimeout(() => {
      probeController.abort();
    }, 8000); // 8 second hard limit

    const start = performance.now();
    try {
      let url = p.url;
      if (url.includes("dns-query") || url.includes("dns.google") || url.includes("doh")) {
        const dummyQuery = "q80BAAABAAAAAAAAA3d3dwdnb29nbGUDY29tAAABAAE";
        url += (url.includes("?") ? "&" : "?") + "dns=" + dummyQuery;
      }
      url += (url.includes("?") ? "&" : "?") + "z=" + Date.now();

      await fetch(url, { mode: "no-cors", cache: "no-cache", signal: probeSignal });
      clearTimeout(timeoutId);
      
      const lat = Math.round(performance.now() - start);
      stats[i].failCount = 0;
      stats[i].tooSlow = false;
      updateProviderStats(i, lat);
      currentLatencies[i] = lat;
      renderCard(i);
    } catch (e) {
      clearTimeout(timeoutId);
      if (e.name === "AbortError" && !signal?.aborted) {
        stats[i].tooSlow = true;
        stats[i].failCount++;
      } else {
        stats[i].failCount++;
      }
      
      if (stats[i].failCount >= 3) {
        stats[i].isOffline = true;
        if (card) card.classList.add("offline");
      }
      renderCard(i);
    } finally {
      if (card) card.classList.remove("testing");
    }
  });

  // Race: wait for all probes OR 4 seconds
  await Promise.race([
    Promise.all(probeTasks),
    new Promise(r => setTimeout(r, 4000))
  ]);

  // Update chart with whatever we have so far
  chart.pushValues(currentLatencies);
  fullHistory.push({
    wave: waveId,
    timestamp: Date.now(),
    latencies: [...currentLatencies],
  });
  renderRankings();
  renderStatus();
}

function start() {
  if (isRunning) return;
  isRunning = true;
  abortController = new AbortController();
  runBtn.classList.add("running");
  runBtn.querySelector(".btn-text").textContent = "Stop Stream";
  runBtn.querySelector(".icon-play").style.display = "none";
  runBtn.querySelector(".icon-stop").style.display = "inline-flex";
  streamText.textContent = "Benchmarking...";
  resetBtn.disabled = true;
  copyBtn.disabled = true;
  document.querySelectorAll(".step-btn").forEach((b) => (b.disabled = true));
  (async () => {
    while (isRunning && !abortController.signal.aborted) {
      await runWave(abortController.signal);
      if (!isRunning) break;
      if (waveLimit > 0 && waveCount >= waveLimit) {
        stop();
        break;
      }
      await new Promise((r) => {
        intervalTimer = setTimeout(r, interval);
      });
    }
  })();
}

function stop() {
  isRunning = false;
  if (abortController) abortController.abort();
  if (intervalTimer) clearTimeout(intervalTimer);
  runBtn.classList.remove("running");
  runBtn.querySelector(".btn-text").textContent = "Start Benchmark";
  runBtn.querySelector(".icon-play").style.display = "inline-flex";
  runBtn.querySelector(".icon-stop").style.display = "none";
  streamText.textContent = "Idle";
  resetBtn.disabled = false;
  copyBtn.disabled = false;
  document.querySelectorAll(".step-btn").forEach((b) => (b.disabled = false));
}

function resetAll() {
  stop();
  waveCount = 0;
  initStats();
  fullHistory = [];
  providers.forEach((_, i) => {
    $(`spark-${i}`).style.width = "0%";
    $(`rank-${i}`).classList.remove(
      "visible",
      "rank-gold",
      "rank-silver",
      "rank-bronze",
    );
    $(`cur-${i}`).textContent = "--";
    $(`cur-${i}`).className = "latency-num idle";
  });
  buildCards();
  chart.reset();
  renderStatus();
}

const ISO_MAP = {
  na: [
    "US",
    "CA",
    "MX",
    "GT",
    "BZ",
    "HN",
    "SV",
    "NI",
    "CR",
    "PA",
    "CU",
    "JM",
    "HT",
    "DO",
    "BS",
    "PR",
    "GL",
    "Belize",
    "Guatemala",
    "Honduras",
    "Nicaragua",
    "Costa Rica",
    "Panama",
    "Cuba",
    "Jamaica",
    "Haiti",
    "Dominican Republic",
    "Bahamas",
    "Canada",
    "United States",
    "Mexico",
  ],
  eu: [
    "AL",
    "AT",
    "BE",
    "BG",
    "BA",
    "BY",
    "CH",
    "CZ",
    "DE",
    "EE",
    "ES",
    "FI",
    "FR",
    "GB",
    "GR",
    "HR",
    "HU",
    "IE",
    "IS",
    "IT",
    "LT",
    "LU",
    "LV",
    "MD",
    "ME",
    "MK",
    "NL",
    "NO",
    "PL",
    "PT",
    "RO",
    "RS",
    "SE",
    "SI",
    "SK",
    "UA",
    "XK",
    "United Kingdom",
    "Germany",
    "France",
    "Italy",
    "Poland",
    "Slovakia",
    "Austria",
    "Switzerland",
    "Netherlands",
    "Belgium",
    "Denmark",
    "Norway",
    "Sweden",
    "Finland",
    "Estonia",
    "Latvia",
    "Lithuania",
    "Ireland",
    "Iceland",
    "Portugal",
    "Spain",
    "Greece",
    "Albania",
    "Bosnia and Herzegovina",
    "Croatia",
    "Bulgaria",
    "Romania",
    "Hungary",
    "Serbia",
    "Macedonia",
    "Montenegro",
    "Kosovo",
    "Moldova",
    "Ukraine",
    "Belarus",
  ],
  asia: [
    "AF",
    "AM",
    "AZ",
    "BD",
    "BN",
    "BT",
    "CN",
    "GE",
    "ID",
    "IN",
    "JP",
    "KG",
    "KH",
    "KP",
    "KR",
    "KZ",
    "LA",
    "LK",
    "MM",
    "MN",
    "MY",
    "NP",
    "PK",
    "PH",
    "TJ",
    "TH",
    "TM",
    "TW",
    "UZ",
    "VN",
    "China",
    "India",
    "Japan",
    "South Korea",
    "Indonesia",
    "Thailand",
    "Vietnam",
    "Philippines",
    "Malaysia",
    "Pakistan",
    "Kazakhstan",
    "Uzbekistan",
    "Turkmenistan",
    "Kyrgyzstan",
    "Tajikistan",
    "Afghanistan",
    "Bangladesh",
    "Myanmar",
    "Lao PDR",
    "Cambodia",
    "Taiwan",
    "Azerbaijan",
    "Georgia",
    "Armenia",
  ],
  me: [
    "AE",
    "BH",
    "IR",
    "IQ",
    "IL",
    "JO",
    "KW",
    "LB",
    "OM",
    "PS",
    "QA",
    "SA",
    "SY",
    "TR",
    "YE",
    "Turkey",
    "Saudi Arabia",
    "United Arab Emirates",
    "Israel",
    "Iran",
    "Iraq",
    "Jordan",
    "Kuwait",
    "Lebanon",
    "Oman",
    "Qatar",
    "Syria",
    "Yemen",
    "Bahrain",
  ],
  ru: ["RU", "Russian Federation"],
  oc: [
    "AU",
    "NZ",
    "FJ",
    "PG",
    "SB",
    "VU",
    "Australia",
    "New Zealand",
    "Papua New Guinea",
  ],
  sa: [
    "AR",
    "BR",
    "CL",
    "CO",
    "EC",
    "PE",
    "PY",
    "UY",
    "VE",
    "BO",
    "GY",
    "SR",
    "GF",
    "Argentina",
    "Brazil",
    "Chile",
    "Colombia",
    "Ecuador",
    "Peru",
    "Paraguay",
    "Uruguay",
    "Venezuela",
    "Bolivia",
    "Guyana",
    "Suriname",
  ],
  af: [
    "DZ",
    "AO",
    "BJ",
    "BW",
    "BF",
    "BI",
    "CV",
    "CM",
    "CF",
    "TD",
    "KM",
    "CG",
    "CD",
    "DJ",
    "EG",
    "GQ",
    "ER",
    "SZ",
    "ET",
    "GA",
    "GM",
    "GH",
    "GN",
    "GW",
    "CI",
    "KE",
    "LS",
    "LR",
    "LY",
    "MG",
    "MW",
    "ML",
    "MR",
    "MU",
    "MA",
    "MZ",
    "NA",
    "NE",
    "NG",
    "RW",
    "ST",
    "SN",
    "SC",
    "SL",
    "SO",
    "ZA",
    "SS",
    "SD",
    "TZ",
    "TG",
    "TN",
    "UG",
    "ZM",
    "ZW",
    "Africa",
    "South Africa",
    "Egypt",
    "Nigeria",
    "Kenya",
    "Morocco",
    "Algeria",
    "Sudan",
    "Ethiopia",
    "Ghana",
    "Tanzania",
    "Uganda",
    "Angola",
    "Mozambique",
    "Libya",
    "Mali",
    "Chad",
    "Somalia",
    "Niger",
    "Namibia",
    "Botswana",
  ],
};

const REGION_LABELS = {
  na: "North America",
  eu: "Europe",
  asia: "Asia",
  me: "Middle East",
  ru: "Russia",
  oc: "Oceania",
  sa: "South America",
  af: "Africa",
  global: "Fastest Worldwide",
  all: "Test Everything",
};

async function initMap() {
  const mount = $("map-mount");
  const svgEl = $("world-map");
  if (!mount || !svgEl) return;

  const tryFetch = async (path) => {
    try {
      const resp = await fetch(path);
      if (!resp.ok) return null;
      return await resp.text();
    } catch {
      return null;
    }
  };

  try {
    let svgText = await tryFetch("./world.svg");
    if (!svgText) svgText = await tryFetch("world.svg");

    if (!svgText) {
      const loadingText = $("map-loading-text");
      if (loadingText)
        loadingText.textContent = "Map failed to load. Run via web server.";
      return;
    }

    const parser = new DOMParser();
    const doc = parser.parseFromString(svgText, "image/svg+xml");
    const svg = doc.querySelector("svg");

    if (!svg) return;

    const paths = Array.from(svg.querySelectorAll("path"));
    const groups = {};
    const regionIds = ["na", "eu", "asia", "me", "ru", "oc", "sa", "af"];

    const baseGroup = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "g",
    );
    baseGroup.style.fill = "#111";
    baseGroup.style.stroke = "#222";
    baseGroup.style.strokeWidth = "0.5";

    regionIds.forEach((r) => {
      const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
      g.classList.add("region-path");
      g.setAttribute("data-region", r);
      g.addEventListener("click", () => setRegion(r));
      g.addEventListener("mouseover", () => updateHover(REGION_LABELS[r]));
      g.addEventListener("mouseout", () => updateHover("Select Region"));
      groups[r] = g;
    });

    paths.forEach((p) => {
      const id = p.getAttribute("id");
      const cls = p.getAttribute("class");
      const name = p.getAttribute("name");

      let region = null;
      for (const [r, list] of Object.entries(ISO_MAP)) {
        if (list.includes(id) || list.includes(cls) || list.includes(name)) {
          region = r;
          break;
        }
      }
      if (region && groups[region]) {
        groups[region].appendChild(p);
      } else {
        baseGroup.appendChild(p);
      }
    });

    while (svgEl.firstChild) svgEl.removeChild(svgEl.firstChild);

    svgEl.appendChild(baseGroup);
    Object.values(groups).forEach((g) => svgEl.appendChild(g));
    svgEl.setAttribute("viewBox", "0 0 2000 857");
  } catch (e) {
    console.error("Map Load Fail", e);
    const loadingText = $("map-loading-text");
    if (loadingText) loadingText.textContent = "Error loading map data.";
  }
}

document.addEventListener("DOMContentLoaded", () => {
  loadProviders();
  initMap();
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (chart) chart.draw();
  });
  buildCards();
  buildLegend();
  chart = new LatencyChart("latency-chart", providers);
  runBtn.addEventListener("click", () => {
    if (isRunning) stop();
    else start();
  });
  resetBtn.addEventListener("click", resetAll);
  copyBtn.addEventListener("click", copyReport);
  customBtn.addEventListener("click", () => openModal("custom-provider-modal"));
  settingsBtn.addEventListener("click", () => openModal("settings-modal"));
  customSave.addEventListener("click", addCustomProvider);
  exportBtn.addEventListener("click", exportData);
  cfgTimeout.addEventListener(
    "change",
    (e) => (TIMEOUT_MS = parseInt(e.target.value)),
  );
  cfgAvgWindow.addEventListener(
    "change",
    (e) => (MOVING_AVG_WINDOW = parseInt(e.target.value)),
  );
  cfgWaveLimit.addEventListener(
    "change",
    (e) => (waveLimit = parseInt(e.target.value)),
  );

  const display = $("interval-display");
  display.addEventListener("change", (e) => {
    const val = e.target.value.toLowerCase().trim();
    let ms = 0;
    if (val.endsWith("ms")) ms = parseInt(val);
    else if (val.endsWith("s")) ms = parseFloat(val) * 1000;
    else ms = parseFloat(val) * (parseFloat(val) < 10 ? 1000 : 1);
    if (!isNaN(ms) && ms > 0) {
      interval = Math.max(50, ms);
      display.value =
        interval < 1000 ? `${interval}ms` : `${(interval / 1000).toFixed(1)}s`;
      let closestIdx = 0;
      let minDiff = Math.abs(INTERVALS[0] - interval);
      for (let i = 1; i < INTERVALS.length; i++) {
        let diff = Math.abs(INTERVALS[i] - interval);
        if (diff < minDiff) {
          minDiff = diff;
          closestIdx = i;
        }
      }
      intervalIdx = closestIdx;
    }
  });
});
