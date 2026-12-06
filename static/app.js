const PALETTE = [
  "#6366f1",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#06b6d4",
  "#8b5cf6",
  "#14b8a6",
  "#f97316",
  "#3b82f6",
  "#84cc16",
];

const state = {
  theme: localStorage.getItem("bg_theme") || "dark",
  snapshot: null,
  dimensions: [],
  pnlRange: "1y",
  dimFilter: "all",
  accountSearch: "",
  symbolSearch: "",
  charts: {},
  lastPnlData: null,
  lastDistData: null,
  lastLtData: null,
  lastCustomData: null,
  editingDimId: null,
  editingOptId: null,
  manualModalSymbol: null,
};

function fmtMoney(val, currency = "") {
  const num = Number(val || 0);
  const formatted = num.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency ? `${formatted} ${currency}` : formatted;
}

function fmtPct(val) {
  return `${Number(val || 0).toFixed(2)}%`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function isMobile() {
  return window.innerWidth <= 640;
}

function getCssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function setStatus(text, isError = false) {
  const el = document.getElementById("statusBadge");
  el.textContent = text;
  el.style.color = isError ? "var(--loss)" : "var(--muted)";
}

async function api(url, options = {}) {
  const resp = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try {
      const err = await resp.json();
      msg = err.detail || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return resp.json();
}

// --- Theme Management ---
function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("bg_theme", theme);
  document.getElementById("themeToggleBtn").textContent = theme === "dark" ? "🌙" : "☀️";

  // Dispose & re-render charts to pick up new theme text/grid colors cleanly
  Object.keys(state.charts).forEach((k) => {
    state.charts[k].dispose();
    delete state.charts[k];
  });
  if (state.lastPnlData) renderDailyPnlChart(state.lastPnlData.series);
  if (state.lastDistData) renderPieChart("distChart", state.lastDistData.items, "donut", state.lastDistData.total);
  if (state.lastLtData) renderPieChart("ltChart", state.lastLtData.chart_items, "donut", state.lastLtData.total_value);
  if (state.lastCustomData) renderCustomChartVisual(state.lastCustomData);
}

document.getElementById("themeToggleBtn").addEventListener("click", () => {
  applyTheme(state.theme === "dark" ? "light" : "dark");
});

function getChart(id) {
  const dom = document.getElementById(id);
  if (!state.charts[id]) {
    state.charts[id] = echarts.init(dom, state.theme === "dark" ? "dark" : undefined);
  }
  return state.charts[id];
}

window.addEventListener("resize", () => {
  Object.values(state.charts).forEach((c) => c.resize());
});

// --- Main Tab Navigation (Desktop + Mobile Bottom Nav Sync) ---
function switchMainTab(tabName) {
  document.querySelectorAll(".tab, .mnav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
  setTimeout(() => {
    Object.values(state.charts).forEach((c) => c.resize());
  }, 30);
}

document.querySelectorAll(".tab, .mnav-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchMainTab(btn.dataset.tab));
});

// --- Management Drawer ---
function openSettingsDrawer(subtab = "dimensions") {
  document.getElementById("settingsModal").classList.remove("hidden");
  switchSubtab(subtab);
}

function closeSettingsDrawer() {
  document.getElementById("settingsModal").classList.add("hidden");
}

function switchSubtab(name) {
  document.querySelectorAll(".subtab").forEach((b) => b.classList.toggle("active", b.dataset.subtab === name));
  document.querySelectorAll(".subtab-panel").forEach((p) => p.classList.toggle("active", p.id === `subtab-${name}`));
  if (name === "system") loadSystemStatus();
}

document.getElementById("openSettingsBtn").addEventListener("click", () => openSettingsDrawer("dimensions"));
document.getElementById("closeSettingsBtn").addEventListener("click", closeSettingsDrawer);
document.getElementById("settingsModal").addEventListener("click", (e) => {
  if (e.target.id === "settingsModal") closeSettingsDrawer();
});
document.querySelectorAll(".subtab").forEach((btn) => {
  btn.addEventListener("click", () => switchSubtab(btn.dataset.subtab));
});

// --- Load Base Data ---
function getDimsByScope(scope) {
  return state.dimensions.filter((d) => d.scope === scope);
}

async function loadBaseData() {
  setStatus("同步数据中...");
  try {
    const [snapshot, dimensions] = await Promise.all([
      api("/api/portfolio/snapshot"),
      api("/api/dimensions"),
    ]);
    state.snapshot = snapshot;
    state.dimensions = dimensions;
    renderDimensionDropdowns();
    renderDimensionsManager();
    renderBatchSelectors();
    renderAccountDimsTable();
    renderSymbolDimsTable();
    setStatus("已同步");
  } catch (err) {
    setStatus(`加载失败: ${err.message}`, true);
  }
}

function buildDimensionOptionsHtml(includeSectorCountry = false) {
  const symDims = getDimsByScope("symbol");
  const accDims = getDimsByScope("account");
  let html = "";

  if (symDims.length) {
    html += `<optgroup label="自定义基金维度">`;
    symDims.forEach((d) => {
      html += `<option value="dim:${d.id}">[基金] ${escapeHtml(d.name)}</option>`;
    });
    html += `</optgroup>`;
  }
  if (accDims.length) {
    html += `<optgroup label="自定义账户维度">`;
    accDims.forEach((d) => {
      html += `<option value="dim:${d.id}">[账户] ${escapeHtml(d.name)}</option>`;
    });
    html += `</optgroup>`;
  }

  html += `<optgroup label="内置维度">
    <option value="asset_class">资产大类</option>
    <option value="asset_sub_class">资产子类</option>
    <option value="symbol">基金 / 标的</option>
    <option value="account">账户</option>
    <option value="currency">币种</option>
    ${includeSectorCountry ? '<option value="sector">行业</option><option value="country">国家 / 地区</option>' : ""}
  </optgroup>`;
  return html;
}

function renderDimensionDropdowns() {
  const distEl = document.getElementById("distDimension");
  const prevDist = distEl.value;
  distEl.innerHTML = buildDimensionOptionsHtml(false);
  if (prevDist && distEl.querySelector(`option[value="${prevDist}"]`)) distEl.value = prevDist;

  const customEl = document.getElementById("customDimension");
  const prevCustom = customEl.value;
  customEl.innerHTML = buildDimensionOptionsHtml(true);
  if (prevCustom && customEl.querySelector(`option[value="${prevCustom}"]`)) customEl.value = prevCustom;

  const symDims = getDimsByScope("symbol");
  const ltDimEl = document.getElementById("ltDimFilter");
  const prevLtDim = ltDimEl.value;
  ltDimEl.innerHTML =
    '<option value="">不限维度</option>' +
    symDims.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join("");
  if (prevLtDim && ltDimEl.querySelector(`option[value="${prevLtDim}"]`)) ltDimEl.value = prevLtDim;
  syncOptionDropdown("ltDimFilter", "ltOptFilter");

  const cFilterDimEl = document.getElementById("customFilterDim");
  const prevCFDim = cFilterDimEl.value;
  cFilterDimEl.innerHTML =
    '<option value="">不限</option>' +
    state.dimensions
      .map((d) => `<option value="${d.id}">[${d.scope === "account" ? "账户" : "基金"}] ${escapeHtml(d.name)}</option>`)
      .join("");
  if (prevCFDim && cFilterDimEl.querySelector(`option[value="${prevCFDim}"]`)) cFilterDimEl.value = prevCFDim;
  syncOptionDropdown("customFilterDim", "customFilterOpt");
}

function syncOptionDropdown(dimSelectId, optSelectId) {
  const dimId = Number(document.getElementById(dimSelectId).value);
  const optEl = document.getElementById(optSelectId);
  const dim = state.dimensions.find((d) => d.id === dimId);
  if (!dim || !dim.options.length) {
    optEl.innerHTML = '<option value="">全部</option>';
    optEl.disabled = true;
    return;
  }
  const prev = optEl.value;
  optEl.disabled = false;
  optEl.innerHTML =
    '<option value="">全部</option>' +
    dim.options.map((o) => `<option value="${o.id}">${escapeHtml(o.value)}</option>`).join("");
  if (prev && optEl.querySelector(`option[value="${prev}"]`)) optEl.value = prev;
}

document.getElementById("ltDimFilter").addEventListener("change", () => {
  syncOptionDropdown("ltDimFilter", "ltOptFilter");
  loadLookthrough(false);
});
document.getElementById("ltOptFilter").addEventListener("change", () => loadLookthrough(false));
document.getElementById("customFilterDim").addEventListener("change", () => {
  syncOptionDropdown("customFilterDim", "customFilterOpt");
});

// --- Tab 1: Overview & Daily P&L (Profit = Green, Loss = Red) ---
async function loadDailyPnl(rangeStr = state.pnlRange) {
  state.pnlRange = rangeStr;
  try {
    const data = await api(`/api/analytics/daily-pnl?range=${encodeURIComponent(rangeStr)}`);
    state.lastPnlData = data;
    renderKpis(data.summary);
    renderDailyPnlChart(data.series);
  } catch (err) {
    setStatus(`每日盈亏加载失败: ${err.message}`, true);
  }
}

function renderKpis(pnlSummary) {
  const s = state.snapshot?.summary || {};
  const cur = s.currency || "";
  const netPerf = Number(s.net_performance || 0);
  const latestDaily = Number(pnlSummary?.latest_daily_pnl || 0);
  const dd = Number(pnlSummary?.max_drawdown_pct || 0);

  const cards = [
    {
      label: "总净值",
      value: fmtMoney(s.total_value, cur),
      sub: `${s.account_count || 0} 账户 · ${s.holding_count || 0} 标的`,
      cls: "",
    },
    {
      label: "累计投入本金",
      value: fmtMoney(s.total_investment, cur),
      sub: `累计分红 ${fmtMoney(s.total_dividend, cur)}`,
      cls: "",
    },
    {
      label: "累计净盈亏",
      value: `${netPerf >= 0 ? "+" : ""}${fmtMoney(netPerf, cur)}`,
      sub: `区间盈亏 ${pnlSummary?.total_pnl >= 0 ? "+" : ""}${fmtMoney(pnlSummary?.total_pnl, cur)}`,
      cls: netPerf >= 0 ? "profit" : "loss",
    },
    {
      label: "最新交易日盈亏",
      value: `${latestDaily >= 0 ? "+" : ""}${fmtMoney(latestDaily, cur)}`,
      sub: `胜率 ${fmtPct(pnlSummary?.win_rate)} (${pnlSummary?.win_days || 0}盈 / ${pnlSummary?.loss_days || 0}亏)`,
      cls: latestDaily >= 0 ? "profit" : "loss",
    },
    {
      label: "区间最大回撤",
      value: fmtPct(dd),
      sub: pnlSummary?.best_day
        ? `最佳 ${pnlSummary.best_day.date}: +${fmtMoney(pnlSummary.best_day.daily_pnl)}`
        : "",
      cls: dd < 0 ? "loss" : "",
    },
  ];

  document.getElementById("kpiGrid").innerHTML = cards
    .map(
      (c) => `
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(c.label)}</div>
        <div class="kpi-value ${c.cls}">${escapeHtml(c.value)}</div>
        <div class="kpi-sub">${escapeHtml(c.sub)}</div>
      </div>`
    )
    .join("");
}

function renderDailyPnlChart(series) {
  const chart = getChart("dailyPnlChart");
  const profitColor = getCssVar("--profit") || "#10b981";
  const lossColor = getCssVar("--loss") || "#ef4444";
  const borderColor = getCssVar("--border") || "rgba(148,163,184,0.16)";
  const mobile = isMobile();

  const dates = series.map((d) => d.date);
  const dailyBars = series.map((d) => ({
    value: d.daily_pnl,
    itemStyle: {
      color: d.daily_pnl >= 0 ? profitColor : lossColor,
      borderRadius: d.daily_pnl >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3],
    },
  }));
  const cumLine = series.map((d) => d.cumulative_pnl);

  chart.setOption(
    {
      backgroundColor: "transparent",
      tooltip: { trigger: "axis", axisPointer: { type: "cross" } },
      legend: { data: ["每日盈亏", "累计盈亏"], top: 0 },
      grid: { left: 8, right: 8, top: 38, bottom: mobile ? 52 : 62, containLabel: true },
      dataZoom: [
        { type: "inside", start: 0, end: 100 },
        { type: "slider", start: 0, end: 100, bottom: 6, height: 18 },
      ],
      xAxis: { type: "category", data: dates },
      yAxis: [
        { type: "value", name: mobile ? "" : "每日", splitLine: { lineStyle: { color: borderColor } } },
        { type: "value", name: mobile ? "" : "累计", splitLine: { show: false } },
      ],
      series: [
        { name: "每日盈亏", type: "bar", data: dailyBars, yAxisIndex: 0 },
        {
          name: "累计盈亏",
          type: "line",
          data: cumLine,
          yAxisIndex: 1,
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2.2, color: "#6366f1" },
          areaStyle: {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
              { offset: 0, color: "rgba(99, 102, 241, 0.25)" },
              { offset: 1, color: "rgba(99, 102, 241, 0.0)" },
            ]),
          },
        },
      ],
    },
    true
  );
}

document.querySelectorAll("#pnlRangeGroup .seg-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#pnlRangeGroup .seg-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    loadDailyPnl(btn.dataset.range);
  });
});

// --- Tab 2: Asset Distribution ---
async function loadDistribution() {
  const dimension = document.getElementById("distDimension").value || "asset_class";
  const metric = document.getElementById("distMetric").value;
  try {
    const data = await api(
      `/api/analytics/distribution?dimension=${encodeURIComponent(dimension)}&metric=${encodeURIComponent(metric)}`
    );
    state.lastDistData = data;
    document.getElementById("distMeta").textContent = data.has_overlap
      ? "提示：当前多选维度中部分项目拥有多个值，存在跨组重叠统计"
      : `当前维度：${data.dimension_name} · 各分组占比合计 100%`;

    renderPieChart("distChart", data.items, "donut", data.total);
    document.querySelector("#distTable tbody").innerHTML = data.items
      .map(
        (r) => `
        <tr>
          <td>
            ${r.color ? `<span class="opt-dot" style="display:inline-block;margin-right:6px;background:${escapeHtml(r.color)}"></span>` : ""}
            ${escapeHtml(r.name)}
          </td>
          <td class="num">${fmtMoney(r.market_value)}</td>
          <td class="num">${fmtPct(r.percent)}</td>
          <td class="num"><span class="${r.net_performance >= 0 ? "pill-profit" : "pill-loss"}">${r.net_performance >= 0 ? "+" : ""}${fmtMoney(r.net_performance)}</span></td>
        </tr>`
      )
      .join("");
  } catch (err) {
    setStatus(`分布加载失败: ${err.message}`, true);
  }
}

document.getElementById("distDimension").addEventListener("change", loadDistribution);
document.getElementById("distMetric").addEventListener("change", loadDistribution);

function renderPieChart(domId, items, mode = "donut", totalValue = null) {
  const chart = getChart(domId);
  const positiveItems = items.filter((i) => Number(i.value) > 0);
  const mobile = isMobile();
  const surface = getCssVar("--surface") || "#111827";
  const textColor = getCssVar("--text") || "#f8fafc";
  const mutedColor = getCssVar("--muted") || "#94a3b8";

  const seriesData = positiveItems.map((i, idx) => ({
    name: i.name,
    value: i.value,
    itemStyle: { color: i.color || PALETTE[idx % PALETTE.length] },
  }));

  chart.setOption(
    {
      backgroundColor: "transparent",
      tooltip: { trigger: "item", formatter: "{b}: {c} ({d}%)" },
      legend: { type: "scroll", bottom: 0 },
      title:
        mode === "donut" && totalValue !== null
          ? {
              text: fmtMoney(totalValue),
              subtext: "合计",
              left: "center",
              top: mobile ? "36%" : "40%",
              textStyle: { fontSize: mobile ? 14 : 16, fontWeight: 700, color: textColor },
              subtextStyle: { fontSize: 11, color: mutedColor },
            }
          : undefined,
      series: [
        {
          type: "pie",
          radius: mode === "donut" ? ["48%", "72%"] : "70%",
          center: ["50%", mobile ? "42%" : "45%"],
          itemStyle: { borderRadius: 6, borderColor: surface, borderWidth: 2 },
          label: { show: !mobile, formatter: "{b}\n{d}%" },
          data: seriesData,
        },
      ],
    },
    true
  );
}

// --- Tab 3: Look-Through ---
async function loadLookthrough(forceRefresh = false) {
  const normalize = document.getElementById("ltNormalize").checked;
  const dimId = document.getElementById("ltDimFilter").value;
  const optId = document.getElementById("ltOptFilter").value;
  setStatus(forceRefresh ? "刷新同花顺扶摇穿透..." : "计算穿透持仓...");
  try {
    const params = new URLSearchParams({
      normalize_top_only: String(normalize),
      force_refresh: String(forceRefresh),
    });
    if (dimId && optId) {
      params.set("filter_dim_id", dimId);
      params.set("filter_option_id", optId);
    }

    const data = await api(`/api/analytics/lookthrough?${params.toString()}`);
    state.lastLtData = data;
    renderPieChart("ltChart", data.chart_items, "donut", data.total_value);

    document.querySelector("#ltTable tbody").innerHTML = data.all_items
      .slice(0, 100)
      .map(
        (r) => `
        <tr>
          <td>${escapeHtml(r.holding_name)}</td>
          <td><code>${escapeHtml(r.holding_symbol)}</code></td>
          <td class="num">${fmtMoney(r.value)}</td>
          <td class="num">${fmtPct(r.percent)}</td>
          <td>${escapeHtml((r.from_funds || []).join("、"))}</td>
        </tr>`
      )
      .join("");

    document.querySelector("#ltSourceTable tbody").innerHTML = data.fund_sources
      .map(
        (f) => `
        <tr>
          <td>${escapeHtml(f.name)}</td>
          <td><code>${escapeHtml(f.symbol)}</code></td>
          <td><code>${escapeHtml(f.thscode || "-")}</code></td>
          <td><span class="badge">${escapeHtml(f.source)}</span></td>
          <td class="num">${f.constituent_count}</td>
          <td class="num">${fmtPct(f.covered_weight_pct)}</td>
          <td class="num">${fmtMoney(f.value_in_base)}</td>
        </tr>`
      )
      .join("");
    setStatus("已同步");
  } catch (err) {
    setStatus(`穿透计算失败: ${err.message}`, true);
  }
}

document.getElementById("ltNormalize").addEventListener("change", () => loadLookthrough(false));
document.getElementById("ltRefreshBtn").addEventListener("click", () => loadLookthrough(true));

// --- Tab 4: Custom Chart Builder ---
function renderCustomChartVisual(data) {
  const chart = getChart("customChart");
  const profitColor = getCssVar("--profit") || "#10b981";
  const lossColor = getCssVar("--loss") || "#ef4444";
  const borderColor = getCssVar("--border") || "rgba(148,163,184,0.16)";

  if (data.chart_type === "pie" || data.chart_type === "donut") {
    renderPieChart("customChart", data.items, data.chart_type, data.total);
  } else if (data.chart_type === "bar") {
    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: { trigger: "axis" },
        grid: { left: 10, right: 12, top: 20, bottom: 20, containLabel: true },
        xAxis: { type: "category", data: data.items.map((i) => i.name), axisLabel: { rotate: 24 } },
        yAxis: { type: "value", splitLine: { lineStyle: { color: borderColor } } },
        series: [
          {
            type: "bar",
            data: data.items.map((i) => ({
              value: i.value,
              itemStyle: {
                color: i.value >= 0 ? (i.color || profitColor) : lossColor,
                borderRadius: i.value >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4],
              },
            })),
          },
        ],
      },
      true
    );
  } else if (data.chart_type === "treemap") {
    const pos = data.items.filter((i) => i.value > 0);
    chart.setOption(
      {
        backgroundColor: "transparent",
        tooltip: { formatter: "{b}: {c}" },
        series: [
          {
            type: "treemap",
            data: pos.map((i, idx) => ({
              name: i.name,
              value: i.value,
              itemStyle: { color: i.color || PALETTE[idx % PALETTE.length] },
            })),
            label: { show: true, formatter: "{b}\n{c}" },
          },
        ],
      },
      true
    );
  }
}

async function runCustomChart() {
  const fDim = document.getElementById("customFilterDim").value;
  const fOpt = document.getElementById("customFilterOpt").value;
  const filters = fDim && fOpt ? { [fDim]: [Number(fOpt)] } : {};

  const payload = {
    dimension: document.getElementById("customDimension").value || "asset_class",
    metric: document.getElementById("customMetric").value,
    chart_type: document.getElementById("customChartType").value,
    filters,
  };

  try {
    const data = await api("/api/analytics/custom-chart", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    state.lastCustomData = data;
    renderCustomChartVisual(data);

    document.querySelector("#customTable tbody").innerHTML = data.items
      .map(
        (r) => `
        <tr>
          <td>${escapeHtml(r.name)}</td>
          <td class="num">${fmtMoney(r.value)}</td>
          <td class="num">${fmtPct(r.percent)}</td>
          <td class="num">${fmtMoney(r.market_value)}</td>
          <td class="num"><span class="${r.net_performance_percent >= 0 ? "pill-profit" : "pill-loss"}">${r.net_performance_percent >= 0 ? "+" : ""}${fmtPct(r.net_performance_percent)}</span></td>
        </tr>`
      )
      .join("");
  } catch (err) {
    setStatus(`自定义图表失败: ${err.message}`, true);
  }
}

document.getElementById("customRunBtn").addEventListener("click", runCustomChart);

// --- Management Drawer: Key-Value Dimensions & Options CRUD ---
function renderDimensionsManager() {
  const list = state.dimensions.filter(
    (d) => state.dimFilter === "all" || d.scope === state.dimFilter
  );
  const el = document.getElementById("dimensionsList");
  if (!list.length) {
    el.innerHTML = '<p class="muted">暂无自定义维度，请在上方新建（例如：账户所属人、追踪标的、币种）。</p>';
    return;
  }

  el.innerHTML = list
    .map((d) => {
      const optsHtml = d.options.length
        ? d.options
            .map(
              (o) => `
              <span class="opt-chip">
                <span class="opt-dot" style="background:${escapeHtml(o.color)}"></span>
                <span>${escapeHtml(o.value)}</span>
                <span class="muted">(${o.usage_count})</span>
                <button class="opt-chip-btn" type="button" title="编辑选项" onclick="openEditOptModal(${o.id})">✏️</button>
                <button class="opt-chip-btn" type="button" title="删除选项" onclick="removeOption(${o.id})">×</button>
              </span>`
            )
            .join("")
        : '<span class="muted">尚未添加选项值</span>';

      return `
        <div class="dim-card">
          <div class="dim-card-head">
            <div>
              <div class="dim-title-row">
                <strong>${escapeHtml(d.name)}</strong>
                <span class="scope-badge ${d.scope}">${d.scope === "account" ? "账户维度" : "基金维度"}</span>
                <span class="badge">${d.selection_mode === "single" ? "单选" : "多选"}</span>
              </div>
              ${d.description ? `<p class="muted">${escapeHtml(d.description)}</p>` : ""}
            </div>
            <div class="btn-group">
              <button class="btn btn-xs btn-secondary" type="button" onclick="openEditDimModal(${d.id})">编辑</button>
              <button class="btn btn-xs btn-danger" type="button" onclick="removeDimension(${d.id})">删除</button>
            </div>
          </div>

          <div class="opt-list">${optsHtml}</div>

          <div class="add-opt-row">
            <input type="text" id="newOptVal-${d.id}" placeholder="新增选项值，如：标普500" />
            <input type="color" id="newOptColor-${d.id}" value="${PALETTE[d.options.length % PALETTE.length]}" />
            <button class="btn btn-sm btn-primary" type="button" onclick="addOption(${d.id})">添加值</button>
          </div>
        </div>`;
    })
    .join("");
}

document.querySelectorAll("[data-dim-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("[data-dim-filter]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.dimFilter = btn.dataset.dimFilter;
    renderDimensionsManager();
  });
});

document.getElementById("createDimForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("newDimName").value.trim();
  const scope = document.getElementById("newDimScope").value;
  const selection_mode = document.getElementById("newDimMode").value;
  const description = document.getElementById("newDimDesc").value.trim();
  if (!name) return;
  try {
    await api("/api/dimensions", {
      method: "POST",
      body: JSON.stringify({ name, scope, selection_mode, description }),
    });
    document.getElementById("newDimName").value = "";
    document.getElementById("newDimDesc").value = "";
    await refreshAll();
  } catch (err) {
    alert(err.message);
  }
});

window.openEditDimModal = function (dimId) {
  const dim = state.dimensions.find((d) => d.id === dimId);
  if (!dim) return;
  state.editingDimId = dimId;
  document.getElementById("editDimName").value = dim.name;
  document.getElementById("editDimMode").value = dim.selection_mode;
  document.getElementById("editDimDesc").value = dim.description || "";
  document.getElementById("editDimModal").classList.remove("hidden");
};

document.getElementById("closeEditDimModal").addEventListener("click", () => {
  document.getElementById("editDimModal").classList.add("hidden");
});

document.getElementById("saveEditDimBtn").addEventListener("click", async () => {
  if (!state.editingDimId) return;
  try {
    await api(`/api/dimensions/${state.editingDimId}`, {
      method: "PUT",
      body: JSON.stringify({
        name: document.getElementById("editDimName").value.trim(),
        selection_mode: document.getElementById("editDimMode").value,
        description: document.getElementById("editDimDesc").value.trim(),
      }),
    });
    document.getElementById("editDimModal").classList.add("hidden");
    await refreshAll();
  } catch (err) {
    alert(err.message);
  }
});

window.removeDimension = async function (dimId) {
  if (!confirm("确认删除该维度及其下所有选项和绑定关系？")) return;
  await api(`/api/dimensions/${dimId}`, { method: "DELETE" });
  await refreshAll();
};

window.addOption = async function (dimId) {
  const valInput = document.getElementById(`newOptVal-${dimId}`);
  const colorInput = document.getElementById(`newOptColor-${dimId}`);
  const value = valInput.value.trim();
  if (!value) return;
  try {
    await api(`/api/dimensions/${dimId}/options`, {
      method: "POST",
      body: JSON.stringify({ value, color: colorInput.value }),
    });
    valInput.value = "";
    await refreshAll();
  } catch (err) {
    alert(err.message);
  }
};

window.openEditOptModal = function (optId) {
  let target = null;
  for (const d of state.dimensions) {
    const found = d.options.find((o) => o.id === optId);
    if (found) {
      target = found;
      break;
    }
  }
  if (!target) return;
  state.editingOptId = optId;
  document.getElementById("editOptValue").value = target.value;
  document.getElementById("editOptColor").value = target.color || "#6366f1";
  document.getElementById("editOptDesc").value = target.description || "";
  document.getElementById("editOptModal").classList.remove("hidden");
};

document.getElementById("closeEditOptModal").addEventListener("click", () => {
  document.getElementById("editOptModal").classList.add("hidden");
});

document.getElementById("saveEditOptBtn").addEventListener("click", async () => {
  if (!state.editingOptId) return;
  try {
    await api(`/api/options/${state.editingOptId}`, {
      method: "PUT",
      body: JSON.stringify({
        value: document.getElementById("editOptValue").value.trim(),
        color: document.getElementById("editOptColor").value,
        description: document.getElementById("editOptDesc").value.trim(),
      }),
    });
    document.getElementById("editOptModal").classList.add("hidden");
    await refreshAll();
  } catch (err) {
    alert(err.message);
  }
});

window.removeOption = async function (optId) {
  if (!confirm("确认删除该选项值？已绑定的关联也会移除。")) return;
  await api(`/api/options/${optId}`, { method: "DELETE" });
  await refreshAll();
};

// --- Batch Selectors & Column-per-Dimension Tagging Tables ---
function renderBatchSelectors() {
  const accDims = getDimsByScope("account");
  const accDimSel = document.getElementById("batchAccDimSelect");
  accDimSel.innerHTML = accDims.length
    ? accDims.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join("")
    : '<option value="">请先建账户维度</option>';
  syncBatchOpts("batchAccDimSelect", "batchAccOptSelect");

  const symDims = getDimsByScope("symbol");
  const symDimSel = document.getElementById("batchSymDimSelect");
  symDimSel.innerHTML = symDims.length
    ? symDims.map((d) => `<option value="${d.id}">${escapeHtml(d.name)}</option>`).join("")
    : '<option value="">请先建基金维度</option>';
  syncBatchOpts("batchSymDimSelect", "batchSymOptSelect");
}

function syncBatchOpts(dimSelId, optSelId) {
  const dimId = Number(document.getElementById(dimSelId).value);
  const dim = state.dimensions.find((d) => d.id === dimId);
  const optSel = document.getElementById(optSelId);
  optSel.innerHTML =
    dim && dim.options.length
      ? dim.options.map((o) => `<option value="${o.id}">${escapeHtml(o.value)}</option>`).join("")
      : '<option value="">无选项值</option>';
}

document.getElementById("batchAccDimSelect").addEventListener("change", () =>
  syncBatchOpts("batchAccDimSelect", "batchAccOptSelect")
);
document.getElementById("batchSymDimSelect").addEventListener("change", () =>
  syncBatchOpts("batchSymDimSelect", "batchSymOptSelect")
);

function renderDimCell(entityType, entityId, dim, assignedList) {
  const activeIds = new Set((assignedList || []).map((o) => o.id));
  const idEsc = escapeHtml(entityId);
  if (dim.selection_mode === "single") {
    const currentId = assignedList && assignedList.length ? assignedList[0].id : "";
    return `
      <select class="cell-select" onchange="setSingleDimValue('${entityType}', ${dim.id}, '${idEsc}', this.value)">
        <option value="">-- 未设置 --</option>
        ${dim.options
          .map(
            (o) =>
              `<option value="${o.id}" ${o.id === currentId ? "selected" : ""}>${escapeHtml(o.value)}</option>`
          )
          .join("")}
      </select>`;
  }
  return `<div class="multi-pills">${
    dim.options.length
      ? dim.options
          .map((o) => {
            const isOn = activeIds.has(o.id);
            const style = isOn ? `background:${escapeHtml(o.color)}` : "";
            return `<button type="button" class="tag-toggle ${isOn ? "active" : ""}" style="${style}"
              onclick="toggleMultiDimValue('${entityType}', ${dim.id}, '${idEsc}', ${o.id})">${escapeHtml(o.value)}</button>`;
          })
          .join("")
      : '<span class="muted">无选项</span>'
  }</div>`;
}

function renderAccountDimsTable() {
  const accDims = getDimsByScope("account");
  const thead = document.querySelector("#accountDimsTable thead");
  thead.innerHTML = `
    <tr>
      <th style="width:34px"><input type="checkbox" id="selectAllAccounts" /></th>
      <th>账户名称</th>
      <th>币种</th>
      <th class="num">当前市值</th>
      ${accDims.map((d) => `<th>${escapeHtml(d.name)}</th>`).join("")}
    </tr>`;

  document.getElementById("selectAllAccounts").addEventListener("change", (e) => {
    document.querySelectorAll(".acc-check").forEach((cb) => (cb.checked = e.target.checked));
  });

  const q = state.accountSearch.trim().toLowerCase();
  const accounts = (state.snapshot?.accounts || []).filter(
    (a) => !q || a.name.toLowerCase().includes(q) || (a.currency || "").toLowerCase().includes(q)
  );

  document.querySelector("#accountDimsTable tbody").innerHTML = accounts
    .map(
      (acc) => `
      <tr>
        <td><input type="checkbox" class="acc-check" value="${escapeHtml(acc.id)}" /></td>
        <td><strong>${escapeHtml(acc.name)}</strong></td>
        <td>${escapeHtml(acc.currency)}</td>
        <td class="num">${fmtMoney(acc.value_in_base)}</td>
        ${accDims
          .map((d) => `<td>${renderDimCell("account", acc.id, d, acc.dimensions?.[String(d.id)])}</td>`)
          .join("")}
      </tr>`
    )
    .join("");
}

function renderSymbolDimsTable() {
  const symDims = getDimsByScope("symbol");
  const thead = document.querySelector("#symbolDimsTable thead");
  thead.innerHTML = `
    <tr>
      <th style="width:34px"><input type="checkbox" id="selectAllSymbols" /></th>
      <th>标的 / 基金</th>
      <th class="num">当前市值</th>
      ${symDims.map((d) => `<th>${escapeHtml(d.name)}</th>`).join("")}
      <th>thscode &amp; 穿透来源</th>
      <th>操作</th>
    </tr>`;

  document.getElementById("selectAllSymbols").addEventListener("change", (e) => {
    document.querySelectorAll(".sym-check").forEach((cb) => (cb.checked = e.target.checked));
  });

  const q = state.symbolSearch.trim().toLowerCase();
  const holdings = (state.snapshot?.holdings || []).filter(
    (h) =>
      !q ||
      h.name.toLowerCase().includes(q) ||
      h.symbol.toLowerCase().includes(q) ||
      (h.thscode || "").toLowerCase().includes(q)
  );

  document.querySelector("#symbolDimsTable tbody").innerHTML = holdings
    .map((h) => {
      const symEsc = escapeHtml(h.symbol);
      return `
        <tr>
          <td><input type="checkbox" class="sym-check" value="${symEsc}" /></td>
          <td><strong>${escapeHtml(h.name)}</strong><br><code class="muted">${symEsc}</code></td>
          <td class="num">${fmtMoney(h.value_in_base)}</td>
          ${symDims
            .map((d) => `<td>${renderDimCell("symbol", h.symbol, d, h.dimensions?.[String(d.id)])}</td>`)
            .join("")}
          <td>
            <div class="inline-form">
              <input type="text" id="thscode-${symEsc}" value="${escapeHtml(h.thscode || "")}" placeholder="如 025480.OF" style="width:108px" />
              <select id="ltsrc-${symEsc}">
                ${["auto", "fuyao", "ghostfolio", "manual", "none"]
                  .map((opt) => `<option value="${opt}" ${h.lookthrough_source === opt ? "selected" : ""}>${opt}</option>`)
                  .join("")}
              </select>
            </div>
          </td>
          <td>
            <div class="btn-group">
              <button class="btn btn-xs btn-primary" type="button" onclick="saveSymbolCfg('${symEsc}')">保存</button>
              <button class="btn btn-xs btn-secondary" type="button" onclick="openManualModal('${symEsc}')">权重</button>
            </div>
          </td>
        </tr>`;
    })
    .join("");
}

window.setSingleDimValue = async function (entityType, dimId, entityId, optIdStr) {
  const option_ids = optIdStr ? [Number(optIdStr)] : [];
  await api(`/api/entity-dimensions/${entityType}/${dimId}/${encodeURIComponent(entityId)}`, {
    method: "PUT",
    body: JSON.stringify({ option_ids }),
  });
  await refreshAll();
};

window.toggleMultiDimValue = async function (entityType, dimId, entityId, optId) {
  const list = entityType === "account" ? state.snapshot.accounts : state.snapshot.holdings;
  const key = entityType === "account" ? "id" : "symbol";
  const target = list.find((x) => x[key] === entityId);
  if (!target) return;
  const current = new Set((target.dimensions?.[String(dimId)] || []).map((o) => o.id));
  if (current.has(optId)) current.delete(optId);
  else current.add(optId);

  await api(`/api/entity-dimensions/${entityType}/${dimId}/${encodeURIComponent(entityId)}`, {
    method: "PUT",
    body: JSON.stringify({ option_ids: Array.from(current) }),
  });
  await refreshAll();
};

async function runBatchDim(entityType, checkCls, dimSelId, optSelId, action) {
  const ids = Array.from(document.querySelectorAll(`${checkCls}:checked`)).map((el) => el.value);
  const dimension_id = Number(document.getElementById(dimSelId).value);
  const option_id = Number(document.getElementById(optSelId).value) || null;
  if (!ids.length) {
    alert("请先勾选要批量操作的行");
    return;
  }
  if (!dimension_id) {
    alert("请先创建并选择维度");
    return;
  }
  if (action !== "clear" && !option_id) {
    alert("请先在该维度下添加选项值");
    return;
  }
  await api("/api/entity-dimensions/bulk", {
    method: "POST",
    body: JSON.stringify({ entity_type: entityType, entity_ids: ids, dimension_id, option_id, action }),
  });
  await refreshAll();
}

document.getElementById("batchAccSetBtn").addEventListener("click", () =>
  runBatchDim("account", ".acc-check", "batchAccDimSelect", "batchAccOptSelect", "set")
);
document.getElementById("batchAccClearBtn").addEventListener("click", () =>
  runBatchDim("account", ".acc-check", "batchAccDimSelect", "batchAccOptSelect", "clear")
);
document.getElementById("batchSymSetBtn").addEventListener("click", () =>
  runBatchDim("symbol", ".sym-check", "batchSymDimSelect", "batchSymOptSelect", "set")
);
document.getElementById("batchSymClearBtn").addEventListener("click", () =>
  runBatchDim("symbol", ".sym-check", "batchSymDimSelect", "batchSymOptSelect", "clear")
);

document.getElementById("accountSearchInput").addEventListener("input", (e) => {
  state.accountSearch = e.target.value;
  renderAccountDimsTable();
});
document.getElementById("symbolSearchInput").addEventListener("input", (e) => {
  state.symbolSearch = e.target.value;
  renderSymbolDimsTable();
});

// --- Symbol Config & Manual Holdings ---
window.saveSymbolCfg = async function (symbol) {
  const thscode = document.getElementById(`thscode-${symbol}`).value.trim();
  const lookthrough_source = document.getElementById(`ltsrc-${symbol}`).value;
  await api(`/api/symbols/${encodeURIComponent(symbol)}/config`, {
    method: "PUT",
    body: JSON.stringify({ thscode, lookthrough_source }),
  });
  setStatus(`已保存 ${symbol} 映射配置`);
  await loadBaseData();
};

window.openManualModal = async function (symbol) {
  state.manualModalSymbol = symbol;
  document.getElementById("manualModalTitle").textContent = `编辑 ${symbol} 手动穿透持仓`;
  const items = await api(`/api/symbols/${encodeURIComponent(symbol)}/manual-holdings`);
  document.getElementById("manualHoldingsText").value = items
    .map((i) => `${i.holding_symbol},${i.holding_name},${i.weight}`)
    .join("\n");
  document.getElementById("manualModal").classList.remove("hidden");
};

document.getElementById("closeManualModal").addEventListener("click", () => {
  document.getElementById("manualModal").classList.add("hidden");
});

document.getElementById("saveManualHoldingsBtn").addEventListener("click", async () => {
  const symbol = state.manualModalSymbol;
  if (!symbol) return;
  const lines = document
    .getElementById("manualHoldingsText")
    .value.split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const items = [];
  for (const line of lines) {
    const [hSym, hName, rawW] = line.split(",").map((s) => (s || "").trim());
    let w = parseFloat((rawW || "0").replace("%", ""));
    if (Number.isNaN(w) || w <= 0) continue;
    if (w > 1) w = w / 100.0;
    items.push({ holding_symbol: hSym || hName, holding_name: hName || hSym, weight: w });
  }

  await api(`/api/symbols/${encodeURIComponent(symbol)}/manual-holdings`, {
    method: "PUT",
    body: JSON.stringify({ items }),
  });
  document.getElementById("manualModal").classList.add("hidden");
  setStatus(`已保存 ${symbol} 手动权重 (${items.length} 条)`);
  await loadLookthrough(false);
});

// --- System & Cache ---
async function loadSystemStatus() {
  try {
    const s = await api("/api/system/status");
    const items = [
      { label: "Ghostfolio API", value: s.ghostfolio_base_url },
      {
        label: "PostgreSQL 只读连接",
        value: `${s.db_target} (${s.db_connected ? `正常 · ${s.db_account_count}账户` : "未连接"})`,
      },
      { label: "同花顺扶摇 API", value: s.fuyao_configured ? `已配置 (缓存 ${s.fuyao_cache_ttl_hours}h)` : "未配置" },
      { label: "本地标签库路径", value: s.sqlite_path },
    ];
    document.getElementById("systemStatusGrid").innerHTML = items
      .map(
        (i) => `
        <div class="card-sub">
          <div class="kpi-label">${escapeHtml(i.label)}</div>
          <div style="margin-top:4px;font-size:0.84rem;word-break:break-all">${escapeHtml(i.value)}</div>
        </div>`
      )
      .join("");
  } catch (err) {
    setStatus(`读取系统状态失败: ${err.message}`, true);
  }
}

document.getElementById("clearFuyaoCacheBtn").addEventListener("click", async () => {
  await api("/api/cache/clear?prefix=fuyao:", { method: "POST" });
  setStatus("已清理扶摇缓存");
  await loadLookthrough(false);
});

document.getElementById("clearAllCacheBtn").addEventListener("click", async () => {
  await api("/api/cache/clear", { method: "POST" });
  setStatus("已清理全部缓存");
  await refreshAll();
});

async function refreshAll() {
  await loadBaseData();
  await Promise.all([loadDailyPnl(), loadDistribution(), loadLookthrough(false), runCustomChart()]);
}

document.getElementById("refreshAllBtn").addEventListener("click", refreshAll);

// Init
applyTheme(state.theme);
refreshAll();
