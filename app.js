/* Z-7 Research — Frontend Controller (Five-Factor Trading Engine)
 * Strict data integrity: consumes authoritative values directly from the
 * Phase 1 Python engine API (/api/config, /api/bundle, /api/symbol).
 * No live prices, no mock data, no strategy recalculation in JavaScript.
 */

(function () {
  "use strict";

  const FACTOR_LABELS = {
    trend: "Trend Alignment",
    momentum: "Price Momentum",
    volatility: "Volatility Regime",
    volume: "Volume Pressure",
    rejection: "Candle-Rejection Imbalance",
  };

  const FACTOR_FORMULAS = {
    trend: {
      formula: "tanh((0.4·(EMA20−EMA50)/EMA50 + 0.4·(EMA50−EMA100)/EMA100 + 0.2·(Close−EMA20)/EMA20) / 0.04)",
      rationale: "Captures multi-horizon trend alignment across ~1, 2.5, and 5 trading months while saturating smoothly into [-1, +1].",
    },
    momentum: {
      formula: "tanh(((0.4·ROC10 + 0.6·ROC20) / (max(ATR14/Close, 1e-4)·√15)) / 1.5)",
      rationale: "Normalizes blended 10-day and 20-day price return by recent volatility so high-beta and low-beta stocks compare fairly.",
    },
    volatility: {
      formula: "1 − 2 · rolling_pct_rank(σ20, 120)",
      rationale: "Long-only equities favor calm volatility regimes (positive) and avoid stressed, expanding-volatility sell-offs (negative).",
    },
    volume: {
      formula: "sum(CLV · Volume, 10) / sum(Volume, 10), where CLV = ((C−L)−(H−C))/(H−L)",
      rationale: "10-day Chaikin Money Flow measuring whether volume is concentrating near session highs (accumulation) or lows (distribution).",
    },
    rejection: {
      formula: "EMA5((lower_wick − upper_wick) / (High − Low))",
      rationale: "Custom price-action factor measuring relative buying rejection (lower wicks) versus selling rejection (upper wicks).",
    },
  };

  const CHART_THEMES = {
    light: {
      bg: "#FFFFFF",
      text: "#475569",
      grid: "#EEF1F5",
      border: "#DFE4EC",
      crosshair: "#94A3B8",
      crosshairLabel: "#0F172A",
      upColor: "#16A34A",
      downColor: "#DC2626",
      borderUp: "#15803D",
      borderDown: "#B91C1C",
      wickUp: "#15803D",
      wickDown: "#B91C1C",
      volUp: "rgba(22, 163, 74, 0.28)",
      volDown: "rgba(220, 38, 38, 0.28)",
      markerBuy: "#15803D",
      markerSell: "#B91C1C",
      ema20: "#1E40AF",
      ema50: "#64748B",
      ema100: "#B45309",
      eqStrat: "#1E40AF",
      eqBench: "#64748B",
      ddStratLine: "#B91C1C",
      ddStratTop: "rgba(185, 28, 28, 0.05)",
      ddStratBottom: "rgba(185, 28, 28, 0.18)",
      ddBench: "#94A3B8",
      ddLimit: "#B45309",
      moUp: "rgba(22, 163, 74, 0.72)",
      moDown: "rgba(220, 38, 38, 0.72)",
    },
    dark: {
      bg: "#0F1318",
      text: "#9AA7BA",
      grid: "#1C232F",
      border: "#2A3342",
      crosshair: "#5C6B80",
      crosshairLabel: "#2A3444",
      upColor: "#2EA043",
      downColor: "#D64545",
      borderUp: "#3FB950",
      borderDown: "#F06262",
      wickUp: "#3FB950",
      wickDown: "#F06262",
      volUp: "rgba(46, 160, 67, 0.34)",
      volDown: "rgba(214, 69, 69, 0.34)",
      markerBuy: "#3FB950",
      markerSell: "#F06262",
      ema20: "#5B8FF9",
      ema50: "#8D9BB0",
      ema100: "#D99B26",
      eqStrat: "#5B8FF9",
      eqBench: "#8D9BB0",
      ddStratLine: "#F06262",
      ddStratTop: "rgba(240, 98, 98, 0.06)",
      ddStratBottom: "rgba(240, 98, 98, 0.22)",
      ddBench: "#6B778A",
      ddLimit: "#D99B26",
      moUp: "rgba(46, 160, 67, 0.78)",
      moDown: "rgba(214, 69, 69, 0.78)",
    },
  };

  function resolveTheme(pref) {
    if (pref === "system") {
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
    }
    return pref === "dark" ? "dark" : "light";
  }

  function currentThemeName() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  function chartPalette() {
    return CHART_THEMES[currentThemeName()];
  }

  const state = {
    view: "terminal",
    split: "dev",
    symbol: "ALPHA.SIM",
    rangeMode: "split",
    bottomTab: "positions",
    replayIndex: 0,
    replayTimer: null,
    themePref: "light",
    config: null,
    bundles: {},
    symbolBars: {},
    ledgerSort: { key: "entry_date", dir: "desc" },
    selectedTradeId: null,
    charts: {
      price: null,
      candleSeries: null,
      volumeSeries: null,
      ema20Series: null,
      ema50Series: null,
      ema100Series: null,
      equity: null,
      eqStratSeries: null,
      eqBenchSeries: null,
      drawdown: null,
      ddStratSeries: null,
      ddBenchSeries: null,
      ddLimitSeries: null,
      monthly: null,
      monthlySeries: null,
    },
    resizeObserver: null,
    crosshairActive: false,
  };

  // ==================== Formatters ====================
  function fmtINR(v, digits = 2) {
    if (v === null || v === undefined || Number.isNaN(v)) return "—";
    const sign = v < 0 ? "-" : "";
    return sign + "₹" + Math.abs(v).toLocaleString("en-IN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function fmtNum(v, digits = 2) {
    if (v === null || v === undefined || Number.isNaN(v)) return "—";
    return Number(v).toLocaleString("en-IN", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function fmtSigned(v, digits = 2, suffix = "") {
    if (v === null || v === undefined || Number.isNaN(v)) return "—";
    const n = Number(v);
    const sign = n > 0 ? "+" : "";
    return `${sign}${n.toFixed(digits)}${suffix}`;
  }

  function fmtVol(v) {
    if (v === null || v === undefined || Number.isNaN(v)) return "—";
    if (v >= 1e7) return (v / 1e7).toFixed(2) + " Cr";
    if (v >= 1e5) return (v / 1e5).toFixed(2) + " L";
    if (v >= 1e3) return (v / 1e3).toFixed(1) + " K";
    return String(v);
  }

  function valClass(v) {
    if (v === null || v === undefined || Number.isNaN(v) || v === 0) return "";
    return v > 0 ? "val-pos" : "val-neg";
  }

  function signalClass(dec) {
    if (dec === "BUY") return "signal-buy";
    if (dec === "SELL") return "signal-sell";
    return "signal-flat";
  }

  function shortSym(sym) {
    return (sym || "").replace(".NS", "").replace(".SIM", "");
  }

  const EXEC_NOTE_LABELS = {
    NONE: "No order queued",
    QUEUED_BUY_NEXT_OPEN: "Buy queued for next session open",
    QUEUED_SELL_NEXT_OPEN: "Sell queued for next session open",
    SKIPPED_ALREADY_HELD: "Skipped (position already open)",
    BLOCKED_DRAWDOWN_HALT: "Blocked by 12% drawdown breaker",
    NO_POSITION_TO_SELL: "No open position to exit",
  };

  const EXIT_REASON_LABELS = {
    SIGNAL_SELL: "Sell Signal Exit",
    STOP_LOSS_INTRADAY: "Stop-Loss (Intraday)",
    STOP_LOSS_GAP_OPEN: "Stop-Loss (Gap Open)",
    ENTRY: "Buy Entry Fill",
    OPEN_ENTRY: "Open Position Entry",
  };

  function formatExecNote(code) {
    const key = String(code || "NONE");
    return EXEC_NOTE_LABELS[key] || key;
  }

  function formatExitReason(code) {
    const key = String(code || "");
    return EXIT_REASON_LABELS[key] || key;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function setStatus(msg, isError = false) {
    const el = document.getElementById("global-status");
    if (!msg) {
      el.classList.add("hidden");
      el.textContent = "";
      return;
    }
    el.textContent = msg;
    el.classList.remove("hidden");
    el.classList.toggle("error", isError);
  }

  // ==================== API Layer ====================
  async function fetchJson(url) {
    const resp = await fetch(url);
    if (!resp.ok) {
      const txt = await resp.text();
      throw new Error(`HTTP ${resp.status}: ${txt}`);
    }
    return resp.json();
  }

  async function ensureBundle(split) {
    if (!state.bundles[split]) {
      setStatus(`Loading ${split === "dev" ? "Development" : "Final Test"} split bundle...`);
      state.bundles[split] = await fetchJson(`/api/bundle?split=${encodeURIComponent(split)}`);
      setStatus("");
    }
    return state.bundles[split];
  }

  async function ensureAllSymbols() {
    const syms = state.config.universe.map((u) => u.symbol);
    await Promise.all(
      syms.map(async (sym) => {
        if (!state.symbolBars[sym]) {
          const payload = await fetchJson(`/api/symbol?symbol=${encodeURIComponent(sym)}`);
          state.symbolBars[sym] = payload.bars;
        }
      })
    );
  }

  function currentBundle() {
    return state.bundles[state.split];
  }

  function currentReplayDate() {
    const bundle = currentBundle();
    if (!bundle || !bundle.dates.length) return null;
    const idx = Math.max(0, Math.min(state.replayIndex, bundle.dates.length - 1));
    return bundle.dates[idx];
  }

  function getBarOnOrBefore(sym, dateStr) {
    const bars = state.symbolBars[sym] || [];
    let match = null;
    for (let i = 0; i < bars.length; i++) {
      if (bars[i].date <= dateStr) {
        match = bars[i];
      } else {
        break;
      }
    }
    return match;
  }

  // ==================== Chart Initialization ====================
  function baseChartOptions(height) {
    const p = chartPalette();
    return {
      height,
      layout: {
        background: { type: "solid", color: p.bg },
        textColor: p.text,
        fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: p.grid },
        horzLines: { color: p.grid },
      },
      rightPriceScale: {
        borderColor: p.border,
        scaleMargins: { top: 0.08, bottom: 0.08 },
      },
      timeScale: {
        borderColor: p.border,
        timeVisible: false,
        rightOffset: 4,
      },
      crosshair: {
        mode: LightweightCharts.CrosshairMode.Normal,
        vertLine: { color: p.crosshair, width: 1, style: LightweightCharts.LineStyle.Dashed, labelBackgroundColor: p.crosshairLabel },
        horzLine: { color: p.crosshair, width: 1, style: LightweightCharts.LineStyle.Dashed, labelBackgroundColor: p.crosshairLabel },
      },
    };
  }

  function applyChartThemeOptions(chart) {
    if (!chart) return;
    const p = chartPalette();
    chart.applyOptions({
      layout: {
        background: { type: "solid", color: p.bg },
        textColor: p.text,
      },
      grid: {
        vertLines: { color: p.grid },
        horzLines: { color: p.grid },
      },
      rightPriceScale: { borderColor: p.border },
      timeScale: { borderColor: p.border },
      crosshair: {
        vertLine: { color: p.crosshair, labelBackgroundColor: p.crosshairLabel },
        horzLine: { color: p.crosshair, labelBackgroundColor: p.crosshairLabel },
      },
    });
  }

  function refreshAllChartsTheme() {
    const p = chartPalette();

    if (state.charts.price) {
      applyChartThemeOptions(state.charts.price);
      state.charts.candleSeries.applyOptions({
        upColor: p.upColor,
        downColor: p.downColor,
        borderUpColor: p.borderUp,
        borderDownColor: p.borderDown,
        wickUpColor: p.wickUp,
        wickDownColor: p.wickDown,
      });
      state.charts.ema20Series.applyOptions({ color: p.ema20 });
      state.charts.ema50Series.applyOptions({ color: p.ema50 });
      state.charts.ema100Series.applyOptions({ color: p.ema100 });
      // Update volume bar tints & marker colors without changing zoom/pan
      renderPriceChart({ preserveZoom: true });
    }

    if (state.charts.equity) {
      applyChartThemeOptions(state.charts.equity);
      state.charts.eqStratSeries.applyOptions({ color: p.eqStrat });
      state.charts.eqBenchSeries.applyOptions({ color: p.eqBench });
    }

    if (state.charts.drawdown) {
      applyChartThemeOptions(state.charts.drawdown);
      state.charts.ddStratSeries.applyOptions({
        lineColor: p.ddStratLine,
        topColor: p.ddStratTop,
        bottomColor: p.ddStratBottom,
      });
      state.charts.ddBenchSeries.applyOptions({ color: p.ddBench });
      state.charts.ddLimitSeries.applyOptions({ color: p.ddLimit });
    }

    if (state.charts.monthly) {
      applyChartThemeOptions(state.charts.monthly);
      const bundle = currentBundle();
      if (bundle) {
        state.charts.monthlySeries.setData(
          bundle.monthly_returns.map((m) => ({
            time: `${m.month}-01`,
            value: m.return_pct,
            color: m.return_pct >= 0 ? p.moUp : p.moDown,
          }))
        );
      }
    }
  }

  function initPriceChart() {
    const container = document.getElementById("price-chart-container");
    if (state.charts.price) return;

    const p = chartPalette();
    const opts = baseChartOptions(container.clientHeight || 360);
    opts.rightPriceScale.scaleMargins = { top: 0.07, bottom: 0.24 };

    const chart = LightweightCharts.createChart(container, opts);
    const candleSeries = chart.addCandlestickSeries({
      upColor: p.upColor,
      downColor: p.downColor,
      borderUpColor: p.borderUp,
      borderDownColor: p.borderDown,
      wickUpColor: p.wickUp,
      wickDownColor: p.wickDown,
    });

    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "vol",
    });
    chart.priceScale("vol").applyOptions({
      scaleMargins: { top: 0.80, bottom: 0.0 },
      borderVisible: false,
    });

    const ema20Series = chart.addLineSeries({
      color: p.ema20,
      lineWidth: 1.5,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema50Series = chart.addLineSeries({
      color: p.ema50,
      lineWidth: 1.25,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema100Series = chart.addLineSeries({
      color: p.ema100,
      lineWidth: 1.25,
      lineStyle: LightweightCharts.LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    chart.subscribeCrosshairMove((param) => {
      const replayDate = currentReplayDate();
      if (!param || !param.time) {
        state.crosshairActive = false;
        const bar = getBarOnOrBefore(state.symbol, replayDate);
        updateOhlcvHeader(bar, false);
        updateExecHoverBar(replayDate);
        return;
      }
      state.crosshairActive = true;
      const dateStr = typeof param.time === "string" ? param.time : null;
      if (dateStr) {
        const bars = state.symbolBars[state.symbol] || [];
        const found = bars.find((b) => b.date === dateStr);
        if (found) updateOhlcvHeader(found, dateStr !== replayDate);
        updateExecHoverBar(dateStr);
      }
    });

    state.charts.price = chart;
    state.charts.candleSeries = candleSeries;
    state.charts.volumeSeries = volumeSeries;
    state.charts.ema20Series = ema20Series;
    state.charts.ema50Series = ema50Series;
    state.charts.ema100Series = ema100Series;

    const ro = new ResizeObserver(() => {
      if (container.clientWidth > 0 && container.clientHeight > 0) {
        chart.applyOptions({ width: container.clientWidth, height: container.clientHeight });
      }
      resizeBacktestCharts();
    });
    ro.observe(container);
    ro.observe(document.body);
    state.resizeObserver = ro;
  }

  function initBacktestCharts() {
    if (state.charts.equity) return;
    const p = chartPalette();

    const eqEl = document.getElementById("equity-chart-container");
    const eqChart = LightweightCharts.createChart(eqEl, baseChartOptions(260));
    state.charts.equity = eqChart;
    state.charts.eqStratSeries = eqChart.addLineSeries({
      color: p.eqStrat,
      lineWidth: 2,
      title: "Z-7",
      priceLineVisible: false,
    });
    state.charts.eqBenchSeries = eqChart.addLineSeries({
      color: p.eqBench,
      lineWidth: 1.5,
      lineStyle: LightweightCharts.LineStyle.Dashed,
      title: "B&H",
      priceLineVisible: false,
    });

    const ddEl = document.getElementById("drawdown-chart-container");
    const ddOpts = baseChartOptions(260);
    ddOpts.localization = { priceFormatter: (v) => `${v.toFixed(1)}%` };
    const ddChart = LightweightCharts.createChart(ddEl, ddOpts);
    state.charts.drawdown = ddChart;
    state.charts.ddStratSeries = ddChart.addAreaSeries({
      lineColor: p.ddStratLine,
      topColor: p.ddStratTop,
      bottomColor: p.ddStratBottom,
      lineWidth: 1.75,
      priceLineVisible: false,
    });
    state.charts.ddBenchSeries = ddChart.addLineSeries({
      color: p.ddBench,
      lineWidth: 1.25,
      priceLineVisible: false,
    });
    state.charts.ddLimitSeries = ddChart.addLineSeries({
      color: p.ddLimit,
      lineWidth: 1.25,
      lineStyle: LightweightCharts.LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: true,
    });

    const moEl = document.getElementById("monthly-chart-container");
    const moOpts = baseChartOptions(250);
    moOpts.localization = { priceFormatter: (v) => `${v.toFixed(1)}%` };
    const moChart = LightweightCharts.createChart(moEl, moOpts);
    state.charts.monthly = moChart;
    state.charts.monthlySeries = moChart.addHistogramSeries({
      priceFormat: { type: "custom", formatter: (v) => `${v.toFixed(2)}%` },
      priceLineVisible: false,
    });
  }

  function resizeBacktestCharts() {
    const pairs = [
      ["equity", "equity-chart-container"],
      ["drawdown", "drawdown-chart-container"],
      ["monthly", "monthly-chart-container"],
    ];
    for (const [key, id] of pairs) {
      const ch = state.charts[key];
      const el = document.getElementById(id);
      if (ch && el && el.clientWidth > 0 && el.clientHeight > 0) {
        ch.applyOptions({ width: el.clientWidth, height: el.clientHeight });
      }
    }
  }

  // ==================== Rendering: TERMINAL ====================
  function updateExecHoverBar(dateStr) {
    const el = document.getElementById("chart-exec-hover");
    if (!el) return;
    const bundle = currentBundle();
    const replayDate = currentReplayDate();
    if (!bundle || !dateStr || dateStr > replayDate) {
      el.classList.add("hidden");
      el.textContent = "";
      return;
    }
    const matches = bundle.executions.filter(
      (ex) => ex.symbol === state.symbol && ex.exec_date === dateStr
    );
    if (!matches.length) {
      el.classList.add("hidden");
      el.textContent = "";
      return;
    }
    el.classList.remove("hidden");
    el.innerHTML = matches
      .map((ex) => {
        const label = formatExitReason(ex.tag);
        const sideCls = ex.side === "BUY" ? "signal-buy" : "signal-sell";
        const pnlPart = ex.pnl !== null
          ? ` · P&L <strong class="${valClass(ex.pnl)}">${fmtINR(ex.pnl)} (${fmtSigned(ex.return_pct, 2, "%")})</strong>`
          : "";
        return `<span class="tabular"><strong class="${sideCls}">${ex.side}</strong> ${escapeHtml(label)} · ${ex.shares} sh @ ${fmtNum(ex.fill_price)} (Signal ${escapeHtml(ex.signal_date)} → Fill ${escapeHtml(ex.exec_date)} · Fees ${fmtINR(ex.fees)})${pnlPart}</span>`;
      })
      .join(" &nbsp;|&nbsp; ");
  }

  function updateOhlcvHeader(bar, isHover = false) {
    const tagEl = document.getElementById("hdr-date-tag");
    if (!bar) {
      if (tagEl) {
        tagEl.textContent = "Session —";
        tagEl.classList.remove("is-hover");
      }
      ["hdr-open", "hdr-high", "hdr-low", "hdr-close", "hdr-chg", "hdr-vol"].forEach((id) => {
        document.getElementById(id).textContent = "—";
      });
      return;
    }
    if (tagEl) {
      tagEl.textContent = isHover ? `Hover: ${bar.date}` : `Replay: ${bar.date}`;
      tagEl.classList.toggle("is-hover", Boolean(isHover));
    }
    document.getElementById("hdr-open").textContent = fmtNum(bar.open);
    document.getElementById("hdr-high").textContent = fmtNum(bar.high);
    document.getElementById("hdr-low").textContent = fmtNum(bar.low);
    document.getElementById("hdr-close").textContent = fmtNum(bar.close);
    const chgEl = document.getElementById("hdr-chg");
    chgEl.textContent = fmtSigned(bar.pct_change, 2, "%");
    chgEl.className = valClass(bar.pct_change);
    document.getElementById("hdr-vol").textContent = fmtVol(bar.volume);
  }

  function renderWatchlist() {
    const body = document.getElementById("watchlist-body");
    const bundle = currentBundle();
    const replayDate = currentReplayDate();
    const dayDecisions = bundle.decisions_by_date[replayDate] || {};

    document.getElementById("wl-date").textContent = replayDate || "—";
    document.getElementById("wl-role").textContent =
      state.split === "dev" ? "Development (In-Sample)" : "Final Test (Unseen)";
    const actualEl = document.getElementById("wl-actual-range");
    if (actualEl && bundle.dates.length) {
      actualEl.textContent = `${bundle.dates[0]} → ${bundle.dates[bundle.dates.length - 1]}`;
      actualEl.title = `Configured cutoff: ${bundle.start_date} to ${bundle.end_date} (${bundle.dates.length} actual NSE trading sessions)`;
    }

    body.innerHTML = state.config.universe
      .map((item) => {
        const bar = getBarOnOrBefore(item.symbol, replayDate);
        const dec = dayDecisions[item.symbol];
        const sig = dec ? dec.decision : "STAY OUT";
        const selected = item.symbol === state.symbol ? "selected" : "";
        return `
          <tr class="${selected}" data-sym="${escapeHtml(item.symbol)}">
            <td class="col-left">
              <span class="wl-sym">${escapeHtml(item.short)}</span>
              <span class="wl-sub">${escapeHtml(item.sector.split("/")[0].trim())}</span>
            </td>
            <td class="col-right tabular">${bar ? fmtNum(bar.close) : "—"}</td>
            <td class="col-right tabular ${bar ? valClass(bar.pct_change) : ""}">${bar ? fmtSigned(bar.pct_change, 2, "%") : "—"}</td>
            <td class="col-right"><span class="signal-text ${signalClass(sig)}" style="font-size:10px;">${escapeHtml(sig)}</span></td>
          </tr>
        `;
      })
      .join("");

    body.querySelectorAll("tr").forEach((tr) => {
      tr.addEventListener("click", () => {
        state.symbol = tr.getAttribute("data-sym");
        renderTerminal();
      });
    });
  }

  function renderPriceChart(options = {}) {
    initPriceChart();
    const p = chartPalette();
    const preserveZoom = Boolean(options.preserveZoom);
    const savedRange = preserveZoom ? state.charts.price.timeScale().getVisibleLogicalRange() : null;
    const bundle = currentBundle();
    const replayDate = currentReplayDate();
    const meta = state.config.universe.find((u) => u.symbol === state.symbol);

    document.getElementById("chart-symbol").textContent = meta ? meta.short : shortSym(state.symbol);
    document.getElementById("chart-name").textContent = meta ? meta.name : "";
    document.getElementById("chart-sector").textContent = meta ? `· ${meta.sector}` : "";

    // Strictly hide future bars beyond the selected replay date
    const allBars = (state.symbolBars[state.symbol] || []).filter((b) => b.date <= replayDate);

    let visibleBars = allBars;
    if (state.rangeMode === "split") {
      visibleBars = allBars.filter((b) => b.date >= bundle.start_date);
    } else if (state.rangeMode !== "all") {
      const count = Number(state.rangeMode);
      visibleBars = allBars.slice(-count);
    }

    const candles = visibleBars.map((b) => ({
      time: b.date,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
    }));
    const vols = visibleBars.map((b) => ({
      time: b.date,
      value: b.volume,
      color: b.close >= b.open ? p.volUp : p.volDown,
    }));

    const showEma20 = document.getElementById("toggle-ema20").checked;
    const showEma50 = document.getElementById("toggle-ema50").checked;
    const showEma100 = document.getElementById("toggle-ema100").checked;
    const showMarkers = document.getElementById("toggle-markers").checked;

    state.charts.candleSeries.setData(candles);
    state.charts.volumeSeries.setData(vols);
    state.charts.ema20Series.setData(
      showEma20 ? visibleBars.filter((b) => b.ema_fast !== null).map((b) => ({ time: b.date, value: b.ema_fast })) : []
    );
    state.charts.ema50Series.setData(
      showEma50 ? visibleBars.filter((b) => b.ema_mid !== null).map((b) => ({ time: b.date, value: b.ema_mid })) : []
    );
    state.charts.ema100Series.setData(
      showEma100 ? visibleBars.filter((b) => b.ema_slow !== null).map((b) => ({ time: b.date, value: b.ema_slow })) : []
    );

    if (showMarkers && visibleBars.length) {
      const minDate = visibleBars[0].date;
      const markers = bundle.executions
        .filter((ex) => ex.symbol === state.symbol && ex.exec_date >= minDate && ex.exec_date <= replayDate)
        .map((ex) => {
          const isBuy = ex.side === "BUY";
          const shortTag =
            ex.tag === "STOP_LOSS_GAP_OPEN"
              ? "G"
              : ex.tag === "STOP_LOSS_INTRADAY"
              ? "ST"
              : isBuy
              ? "B"
              : "S";
          return {
            time: ex.exec_date,
            position: isBuy ? "belowBar" : "aboveBar",
            color: isBuy ? p.markerBuy : p.markerSell,
            shape: isBuy ? "arrowUp" : "arrowDown",
            text: shortTag,
          };
        });
      state.charts.candleSeries.setMarkers(markers);
    } else {
      state.charts.candleSeries.setMarkers([]);
    }

    if (preserveZoom && savedRange) {
      state.charts.price.timeScale().setVisibleLogicalRange(savedRange);
    } else {
      state.charts.price.timeScale().fitContent();
    }
    if (!state.crosshairActive && visibleBars.length) {
      updateOhlcvHeader(visibleBars[visibleBars.length - 1], false);
      updateExecHoverBar(replayDate);
    }
  }

  function renderDecisionPanel() {
    const bundle = currentBundle();
    const replayDate = currentReplayDate();
    const dec = (bundle.decisions_by_date[replayDate] || {})[state.symbol];
    const bar = getBarOnOrBefore(state.symbol, replayDate);
    const snapshot = bundle.daily_snapshots[state.replayIndex];
    const heldPos = snapshot ? snapshot.open_positions.find((p) => p.symbol === state.symbol) : null;

    document.getElementById("dec-date").textContent = replayDate || "—";

    const badge = document.getElementById("dec-badge");
    const scoreEl = document.getElementById("dec-score");
    const marker = document.getElementById("score-marker");
    const factorList = document.getElementById("factor-list");
    const reasonEl = document.getElementById("dec-reason");

    if (!dec) {
      badge.textContent = "UNAVAILABLE";
      badge.className = "signal-text signal-flat";
      scoreEl.textContent = "—";
      marker.style.left = "50%";
      factorList.innerHTML = `<p class="empty-state">No decision record for ${escapeHtml(replayDate || "")}.</p>`;
      reasonEl.textContent = "—";
      return;
    }

    badge.textContent = dec.decision;
    badge.className = `signal-text ${signalClass(dec.decision)}`;
    const comp = dec.composite_score;
    scoreEl.textContent = comp !== null ? fmtSigned(comp, 3) : "—";
    scoreEl.className = `dec-score tabular ${comp !== null ? valClass(comp) : ""}`;

    const pctPos = comp !== null ? Math.max(0, Math.min(100, ((comp + 1) / 2) * 100)) : 50;
    marker.style.left = `${pctPos}%`;

    const weights = state.config.decision.weights;
    factorList.innerHTML = state.config.factor_names
      .map((name) => {
        const score = dec.scores[name];
        const contrib = dec.contributions[name];
        const w = weights[name];
        // Scale contribution bar relative to max possible magnitude for that factor (weight * 1.0)
        // so diverging bars show both relative strength and signed direction clearly.
        const maxContrib = 0.35; // visual scale reference across factors
        const widthPct = contrib !== null ? Math.min(50, (Math.abs(contrib) / maxContrib) * 50) : 0;
        const leftPct = contrib !== null && contrib >= 0 ? 50 : 50 - widthPct;
        const fillCls = contrib !== null && contrib >= 0 ? "pos" : "neg";
        return `
          <div class="factor-row">
            <div class="factor-top">
              <span class="factor-name">${escapeHtml(FACTOR_LABELS[name] || name)}</span>
              <span class="factor-nums tabular">
                s=${score !== null ? fmtSigned(score, 2) : "—"} · w=${w.toFixed(2)}
                <strong class="${contrib !== null ? valClass(contrib) : ""}">${contrib !== null ? fmtSigned(contrib, 3) : "—"}</strong>
              </span>
            </div>
            <div class="factor-bar-track" title="${escapeHtml(FACTOR_LABELS[name])}: weighted contribution ${contrib !== null ? fmtSigned(contrib, 4) : "—"}">
              <div class="factor-bar-zero"></div>
              <div class="factor-bar-fill ${fillCls}" style="left:${leftPct}%; width:${widthPct}%;"></div>
            </div>
          </div>
        `;
      })
      .join("");

    reasonEl.textContent = dec.reason;
    const execNoteEl = document.getElementById("ctx-exec-note");
    execNoteEl.textContent = formatExecNote(dec.execution_note);
    execNoteEl.title = `Engine code: ${dec.execution_note || "NONE"}`;
    document.getElementById("ctx-position").textContent = heldPos
      ? `${heldPos.shares} sh @ ${fmtNum(heldPos.entry_fill_price)}`
      : "Flat";
    document.getElementById("ctx-stop").textContent = heldPos ? fmtINR(heldPos.stop_price) : "—";
    const riskEl = document.getElementById("ctx-risk-state");
    if (snapshot && snapshot.drawdown_halted) {
      riskEl.textContent = "HALTED (≥12% DD)";
      riskEl.className = "val-neg";
    } else {
      riskEl.textContent = "Normal (Active)";
      riskEl.className = "val-pos";
    }
    document.getElementById("ctx-atr").textContent = bar && bar.atr !== null ? fmtINR(bar.atr) : "—";
  }

  function renderBottomPortfolio() {
    const bundle = currentBundle();
    const replayDate = currentReplayDate();
    const snap = bundle.daily_snapshots[state.replayIndex];
    if (!snap) return;

    document.getElementById("pf-equity").textContent = fmtINR(snap.equity);
    document.getElementById("pf-cash").textContent = fmtINR(snap.cash);
    document.getElementById("pf-invested").textContent = fmtINR(snap.invested);

    const relEl = document.getElementById("pf-realized");
    relEl.textContent = fmtINR(snap.realized_pnl);
    relEl.className = `pstrip-val tabular ${valClass(snap.realized_pnl)}`;

    const unrelEl = document.getElementById("pf-unrealized");
    unrelEl.textContent = fmtINR(snap.unrealized_pnl);
    unrelEl.className = `pstrip-val tabular ${valClass(snap.unrealized_pnl)}`;

    const ddEl = document.getElementById("pf-drawdown");
    ddEl.textContent = `-${snap.drawdown_pct.toFixed(2)}%`;
    ddEl.className = `pstrip-val tabular ${snap.drawdown_pct > 0 ? "val-neg" : ""}`;

    const haltEl = document.getElementById("pf-halt");
    if (snap.drawdown_halted) {
      haltEl.textContent = "HALTED";
      haltEl.className = "pstrip-val val-neg";
    } else {
      haltEl.textContent = "ACTIVE";
      haltEl.className = "pstrip-val val-pos";
    }

    // Open Positions table
    const posList = snap.open_positions || [];
    document.getElementById("count-positions").textContent = String(posList.length);
    const posBody = document.getElementById("positions-body");
    if (!posList.length) {
      posBody.innerHTML = `<tr><td colspan="10" class="empty-state">No open positions on ${escapeHtml(replayDate)}.</td></tr>`;
    } else {
      posBody.innerHTML = posList
        .map(
          (p) => `
          <tr>
            <td class="col-left"><strong>${escapeHtml(shortSym(p.symbol))}</strong></td>
            <td class="col-left tabular">${escapeHtml(p.signal_date)}</td>
            <td class="col-left tabular">${escapeHtml(p.entry_date)}</td>
            <td class="col-right">${p.shares}</td>
            <td class="col-right">${fmtNum(p.entry_fill_price)}</td>
            <td class="col-right">${fmtNum(p.last_close)}</td>
            <td class="col-right">${fmtNum(p.stop_price)}</td>
            <td class="col-right">${fmtINR(p.market_value)}</td>
            <td class="col-right ${valClass(p.unrealized_pnl)}">${fmtINR(p.unrealized_pnl)}</td>
            <td class="col-right ${valClass(p.unrealized_pct)}">${fmtSigned(p.unrealized_pct, 2, "%")}</td>
          </tr>
        `
        )
        .join("");
    }

    // Recent Executions strictly up to selected replay date
    const execs = bundle.executions.filter((e) => e.exec_date <= replayDate).slice().reverse();
    document.getElementById("count-executions").textContent = String(execs.length);
    const execBody = document.getElementById("executions-body");
    if (!execs.length) {
      execBody.innerHTML = `<tr><td colspan="10" class="empty-state">No executions up to ${escapeHtml(replayDate)}.</td></tr>`;
    } else {
      execBody.innerHTML = execs
        .slice(0, 40)
        .map(
          (e) => `
          <tr>
            <td class="col-left tabular">${escapeHtml(e.exec_date)}</td>
            <td class="col-left tabular">${escapeHtml(e.signal_date)}</td>
            <td class="col-left"><strong>${escapeHtml(shortSym(e.symbol))}</strong></td>
            <td class="col-left"><span class="signal-text ${e.side === "BUY" ? "signal-buy" : "signal-sell"}" style="font-size:10px;">${e.side}</span></td>
            <td class="col-right">${e.shares}</td>
            <td class="col-right">${fmtNum(e.raw_price)}</td>
            <td class="col-right">${fmtNum(e.fill_price)}</td>
            <td class="col-right">${fmtINR(e.fees)}</td>
            <td class="col-right ${e.pnl !== null ? valClass(e.pnl) : "val-muted"}">${e.pnl !== null ? fmtINR(e.pnl) : "—"}</td>
            <td class="col-left val-muted" title="Engine code: ${escapeHtml(e.tag)}">${escapeHtml(formatExitReason(e.tag))}</td>
          </tr>
        `
        )
        .join("");
    }
  }

  function syncReplayControls() {
    const bundle = currentBundle();
    const maxIdx = Math.max(0, bundle.dates.length - 1);
    const slider = document.getElementById("replay-slider");
    slider.min = "0";
    slider.max = String(maxIdx);
    slider.value = String(state.replayIndex);

    const dateInput = document.getElementById("replay-date-input");
    dateInput.min = bundle.dates[0] || "";
    dateInput.max = bundle.dates[maxIdx] || "";
    dateInput.value = currentReplayDate() || "";
  }

  function renderTerminal() {
    syncReplayControls();
    renderWatchlist();
    renderPriceChart();
    renderDecisionPanel();
    renderBottomPortfolio();
  }

  // ==================== Rendering: BACKTEST ====================
  function renderBacktest() {
    initBacktestCharts();
    const bundle = currentBundle();
    const s = bundle.strategy;
    const b = bundle.benchmark;

    document.getElementById("bt-subtitle").textContent =
      `${bundle.label} · Actual sessions: ${s.period} (${bundle.dates.length} sessions) · Configured cutoff: ${bundle.start_date} to ${bundle.end_date} · Initial Capital ${fmtINR(s.initial_capital)}`;
    document.getElementById("bt-role-note").textContent =
      state.split === "dev"
        ? "Development Split (Research & Ablation)"
        : "Final Unseen Test Split (Zero Parameter Tuning)";

    const strip = document.getElementById("bt-metrics-strip");
    const cells = [
      ["Initial Capital", fmtINR(s.initial_capital, 0), "NSE Delivery"],
      ["Ending Equity", fmtINR(s.final_equity, 2), `B&H: ${fmtINR(b.final_equity, 0)}`, valClass(s.net_profit)],
      ["Net P&L", fmtINR(s.net_profit, 2), `Fees+Slip: ${fmtINR(s.total_fees + s.total_slippage, 0)}`, valClass(s.net_profit)],
      ["Total Return", fmtSigned(s.total_return_pct, 2, "%"), `B&H: ${fmtSigned(b.total_return_pct, 2, "%")}`, valClass(s.total_return_pct)],
      ["Max Drawdown", `-${s.max_drawdown_pct.toFixed(2)}%`, `B&H: -${b.max_drawdown_pct.toFixed(2)}%`, "val-neg"],
      ["Win Rate", `${s.win_rate_pct.toFixed(2)}%`, `${s.winning_trades}/${s.total_trades} winners`, ""],
      ["Sharpe (Rf=6%)", s.sharpe_ratio.toFixed(2), `B&H: ${b.sharpe_ratio.toFixed(2)}`, valClass(s.sharpe_ratio)],
      ["Closed Trades", String(s.total_trades), `Stops: ${s.stop_exits} (${s.gap_stop_exits} gap)`, ""],
    ];
    strip.innerHTML = cells
      .map(
        ([label, val, sub, cls]) => `
        <div class="metric-cell">
          <span class="metric-label">${escapeHtml(label)}</span>
          <span class="metric-val ${cls || ""}">${escapeHtml(val)}</span>
          <span class="metric-sub">${escapeHtml(sub)}</span>
        </div>
      `
      )
      .join("");

    // Equity & Drawdown Series
    const eqCurve = bundle.equity_curve;
    state.charts.eqStratSeries.setData(eqCurve.map((p) => ({ time: p.date, value: p.strategy_equity })));
    state.charts.eqBenchSeries.setData(eqCurve.map((p) => ({ time: p.date, value: p.benchmark_equity })));
    state.charts.equity.timeScale().fitContent();

    const limitPct = -(state.config.risk.max_portfolio_drawdown_pct * 100);
    state.charts.ddStratSeries.setData(eqCurve.map((p) => ({ time: p.date, value: -p.strategy_drawdown_pct })));
    state.charts.ddBenchSeries.setData(eqCurve.map((p) => ({ time: p.date, value: -p.benchmark_drawdown_pct })));
    state.charts.ddLimitSeries.setData(eqCurve.map((p) => ({ time: p.date, value: limitPct })));
    state.charts.drawdown.timeScale().fitContent();

    const ddNote = document.getElementById("bt-dd-note");
    ddNote.textContent = s.drawdown_halt_triggered
      ? `Breaker activated on ${s.drawdown_halt_date} (new BUY entries halted). A drawdown threshold is a risk control, not a guaranteed maximum possible loss.`
      : `Breaker did not activate in this period. A drawdown threshold is a risk control, not a guaranteed maximum possible loss.`;

    // Monthly Returns chart + table
    const months = bundle.monthly_returns;
    const hitCount = months.filter((m) => m.target_hit).length;
    document.getElementById("bt-monthly-summary").textContent =
      `Target Hit: ${hitCount}/${months.length} months (${months.length ? ((hitCount / months.length) * 100).toFixed(1) : "0.0"}%) · Missed: ${months.length - hitCount}`;

    const p = chartPalette();
    state.charts.monthlySeries.setData(
      months.map((m) => ({
        time: `${m.month}-01`,
        value: m.return_pct,
        color: m.return_pct >= 0 ? p.moUp : p.moDown,
      }))
    );
    state.charts.monthly.timeScale().fitContent();

    document.getElementById("monthly-table-body").innerHTML = months
      .map(
        (m) => `
        <tr>
          <td class="col-left tabular">${escapeHtml(m.month)}</td>
          <td class="col-right">${fmtINR(m.start_equity, 0)}</td>
          <td class="col-right">${fmtINR(m.end_equity, 0)}</td>
          <td class="col-right ${valClass(m.monthly_pnl)}">${fmtINR(m.monthly_pnl, 2)}</td>
          <td class="col-right ${valClass(m.return_pct)}">${fmtSigned(m.return_pct, 2, "%")}</td>
          <td class="col-right ${m.target_hit ? "val-pos" : "val-muted"}">${m.target_hit ? "HIT" : "MISS"}</td>
        </tr>
      `
      )
      .join("");

    // Leave-One-Out Factor Ablation (Development Split Only)
    document.getElementById("ablation-body").innerHTML = bundle.ablation_dev
      .map((a) => {
        const isFull = a.dropped_factor === "none";
        return `
          <tr style="${isFull ? "background: var(--surface-selected);" : ""}">
            <td class="col-left"><strong>${escapeHtml(a.variant)}</strong></td>
            <td class="col-left val-muted">${escapeHtml(a.dropped_factor)}</td>
            <td class="col-right ${valClass(a.net_profit)}">${fmtINR(a.net_profit, 2)}</td>
            <td class="col-right ${valClass(a.return_pct)}">${fmtSigned(a.return_pct, 2, "%")}</td>
            <td class="col-right ${isFull ? "val-muted" : valClass(a.delta_return_pct)}">${isFull ? "baseline" : fmtSigned(a.delta_return_pct, 2, "%")}</td>
            <td class="col-right val-neg">-${Number(a.max_dd_pct).toFixed(2)}%</td>
            <td class="col-right ${valClass(a.sharpe)}">${Number(a.sharpe).toFixed(2)}</td>
            <td class="col-right">${Number(a.win_rate_pct).toFixed(2)}%</td>
            <td class="col-right">${a.trades}</td>
          </tr>
        `;
      })
      .join("");

    resizeBacktestCharts();
  }

  // ==================== Rendering: TRADE LEDGER ====================
  function getFilteredTrades() {
    const bundle = currentBundle();
    const q = (document.getElementById("ledger-search").value || "").trim().toLowerCase();
    const sym = document.getElementById("ledger-symbol").value;
    const outcome = document.getElementById("ledger-outcome").value;
    const exitFilter = document.getElementById("ledger-exit").value;
    const fromDt = document.getElementById("ledger-from").value;
    const toDt = document.getElementById("ledger-to").value;

    let rows = bundle.trades.filter((t) => {
      if (sym && t.symbol !== sym) return false;
      if (outcome === "win" && t.net_pnl <= 0) return false;
      if (outcome === "loss" && t.net_pnl > 0) return false;
      if (exitFilter && t.exit_reason !== exitFilter) return false;
      if (fromDt && t.entry_date < fromDt) return false;
      if (toDt && t.entry_date > toDt) return false;
      if (q) {
        const hay = `${t.symbol} ${t.entry_reason} ${t.exit_reason} ${t.signal_date} ${t.entry_date} ${t.exit_date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const { key, dir } = state.ledgerSort;
    rows = rows.slice().sort((a, b) => {
      const av = a[key];
      const bv = b[key];
      let cmp = 0;
      if (typeof av === "number" && typeof bv === "number") {
        cmp = av - bv;
      } else {
        cmp = String(av || "").localeCompare(String(bv || ""));
      }
      return dir === "asc" ? cmp : -cmp;
    });
    return rows;
  }

  function renderTradeDetail(trade) {
    const body = document.getElementById("ledger-detail-body");
    const jumpBtn = document.getElementById("jump-to-terminal");
    if (!trade) {
      jumpBtn.classList.add("hidden");
      body.innerHTML = `<p class="empty-state">Select a trade row to inspect entry decision factors, fills, costs, and exit rationale.</p>`;
      return;
    }

    jumpBtn.classList.remove("hidden");
    jumpBtn.onclick = () => {
      state.symbol = trade.symbol;
      const bundle = currentBundle();
      const idx = bundle.dates.indexOf(trade.signal_date);
      state.replayIndex = idx >= 0 ? idx : bundle.dates.indexOf(trade.entry_date);
      if (state.replayIndex < 0) state.replayIndex = bundle.dates.length - 1;
      switchView("terminal");
    };

    const factorRows = state.config.factor_names
      .map((n) => {
        const sc = trade.entry_factor_scores?.[n];
        const co = trade.entry_factor_contributions?.[n];
        return `
          <tr>
            <td class="col-left">${escapeHtml(FACTOR_LABELS[n] || n)}</td>
            <td class="col-right">${sc !== null && sc !== undefined ? fmtSigned(sc, 3) : "—"}</td>
            <td class="col-right ${co !== null && co !== undefined ? valClass(co) : ""}">${co !== null && co !== undefined ? fmtSigned(co, 3) : "—"}</td>
          </tr>
        `;
      })
      .join("");

    body.innerHTML = `
      <div>
        <div class="decision-row">
          <strong>${escapeHtml(shortSym(trade.symbol))} · ${trade.shares} shares</strong>
          <span class="${valClass(trade.net_pnl)} tabular"><strong>${fmtINR(trade.net_pnl)} (${fmtSigned(trade.return_pct, 2, "%")})</strong></span>
        </div>
        <dl class="kv-grid" style="margin-top:8px;">
          <div><dt>Signal Date (Close)</dt><dd class="tabular">${escapeHtml(trade.signal_date)}</dd></div>
          <div><dt>Entry Date (Open)</dt><dd class="tabular">${escapeHtml(trade.entry_date)}</dd></div>
          <div><dt>Exit Date</dt><dd class="tabular">${escapeHtml(trade.exit_date)} (${trade.holding_days}d)</dd></div>
          <div><dt>Entry Open / Fill</dt><dd class="tabular">${fmtNum(trade.raw_entry_price)} / ${fmtNum(trade.entry_fill_price)}</dd></div>
          <div><dt>Initial Stop-Loss</dt><dd class="tabular">${fmtINR(trade.stop_price)}</dd></div>
          <div><dt>Exit Raw / Fill</dt><dd class="tabular">${fmtNum(trade.raw_exit_price)} / ${fmtNum(trade.exit_fill_price)}</dd></div>
          <div><dt>Total Fees / Slippage</dt><dd class="tabular">${fmtINR(trade.total_fees)} / ${fmtINR(trade.total_slippage)}</dd></div>
          <div><dt>Exit Reason</dt><dd title="Engine code: ${escapeHtml(trade.exit_reason)}">${escapeHtml(formatExitReason(trade.exit_reason))}</dd></div>
        </dl>
      </div>
      <div>
        <div class="subhead">Entry Factor Breakdown (Score ${fmtSigned(trade.entry_score, 3)})</div>
        <table class="data-table">
          <thead><tr><th class="col-left">Factor</th><th class="col-right">Score</th><th class="col-right">Contrib.</th></tr></thead>
          <tbody>${factorRows}</tbody>
        </table>
      </div>
      <div>
        <div class="subhead">Entry Decision Reason</div>
        <p class="dec-reason">${escapeHtml(trade.entry_reason)}</p>
      </div>
      ${trade.exit_factor_reason ? `<div><div class="subhead">Exit Signal Reason</div><p class="dec-reason">${escapeHtml(trade.exit_factor_reason)}</p></div>` : ""}
    `;
  }

  function syncLedgerDateBounds() {
    const bundle = currentBundle();
    const fromEl = document.getElementById("ledger-from");
    const toEl = document.getElementById("ledger-to");
    const minDt = bundle.dates[0] || bundle.start_date;
    const maxDt = bundle.dates[bundle.dates.length - 1] || bundle.end_date;
    fromEl.min = minDt;
    fromEl.max = maxDt;
    toEl.min = minDt;
    toEl.max = maxDt;
  }

  function renderLedger() {
    const bundle = currentBundle();
    syncLedgerDateBounds();
    const actualRange = bundle.dates.length
      ? `${bundle.dates[0]} to ${bundle.dates[bundle.dates.length - 1]}`
      : `${bundle.start_date} to ${bundle.end_date}`;
    document.getElementById("ledger-subtitle").textContent =
      `${bundle.label} · Actual sessions: ${actualRange} (configured cutoff: ${bundle.start_date} to ${bundle.end_date})`;

    const fromDt = document.getElementById("ledger-from").value;
    const toDt = document.getElementById("ledger-to").value;
    const body = document.getElementById("ledger-body");
    if (fromDt && toDt && fromDt > toDt) {
      document.getElementById("ledger-count").textContent = "0 trades";
      body.innerHTML = `<tr><td colspan="11" class="empty-state">Invalid date range: start date (${escapeHtml(fromDt)}) is after end date (${escapeHtml(toDt)}). Adjust the range or click Reset.</td></tr>`;
      renderTradeDetail(null);
      return;
    }

    const rows = getFilteredTrades();
    document.getElementById("ledger-count").textContent = `${rows.length} trade${rows.length === 1 ? "" : "s"}`;

    if (!rows.length) {
      const rangeNote = (fromDt || toDt)
        ? ` within entry dates ${escapeHtml(fromDt || "start")} to ${escapeHtml(toDt || "end")}`
        : "";
      body.innerHTML = `<tr><td colspan="11" class="empty-state">No closed trades match the current filters${rangeNote}. Try widening the date range or clicking Reset.</td></tr>`;
      renderTradeDetail(null);
      return;
    }

    body.innerHTML = rows
      .map(
        (t) => `
        <tr data-id="${t.id}" class="${t.id === state.selectedTradeId ? "selected" : ""}">
          <td class="col-left"><strong>${escapeHtml(shortSym(t.symbol))}</strong></td>
          <td class="col-left tabular">${escapeHtml(t.signal_date)}</td>
          <td class="col-left tabular">${escapeHtml(t.entry_date)}</td>
          <td class="col-left tabular">${escapeHtml(t.exit_date)}</td>
          <td class="col-right">${t.shares}</td>
          <td class="col-right">${fmtNum(t.entry_fill_price)}</td>
          <td class="col-right">${fmtNum(t.exit_fill_price)}</td>
          <td class="col-right">${fmtINR(t.total_fees)}</td>
          <td class="col-right ${valClass(t.net_pnl)}">${fmtINR(t.net_pnl)}</td>
          <td class="col-right ${valClass(t.return_pct)}">${fmtSigned(t.return_pct, 2, "%")}</td>
          <td class="col-left ${t.exit_reason === "STOP_LOSS_GAP_OPEN" ? "val-neg" : "val-muted"}" title="Engine code: ${escapeHtml(t.exit_reason)}">${escapeHtml(formatExitReason(t.exit_reason))}</td>
        </tr>
      `
      )
      .join("");

    body.querySelectorAll("tr").forEach((tr) => {
      tr.addEventListener("click", () => {
        state.selectedTradeId = Number(tr.getAttribute("data-id"));
        renderLedger();
      });
    });

    const selected = rows.find((r) => r.id === state.selectedTradeId) || rows[0];
    state.selectedTradeId = selected.id;
    renderTradeDetail(selected);
  }

  function exportLedgerCsv() {
    const rows = getFilteredTrades();
    if (!rows.length) return;
    const headers = [
      "symbol", "signal_date", "entry_date", "exit_date", "holding_days",
      "shares", "raw_entry_price", "entry_fill_price", "stop_price",
      "raw_exit_price", "exit_fill_price", "total_fees", "total_slippage",
      "net_pnl", "return_pct", "exit_reason", "entry_score", "entry_reason",
    ];
    const csvLines = [headers.join(",")];
    rows.forEach((r) => {
      csvLines.push(
        headers
          .map((h) => {
            const val = String(r[h] ?? "").replace(/"/g, '""');
            return val.includes(",") || val.includes('"') ? `"${val}"` : val;
          })
          .join(",")
      );
    });
    const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `z7_trades_${state.split}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ==================== Rendering: RISK ====================
  function renderRisk() {
    const cfg = state.config;
    const r = cfg.risk;
    const c = cfg.costs;
    const bundle = currentBundle();
    const s = bundle.strategy;

    document.getElementById("risk-subtitle").textContent =
      `Active policies vs observed outcomes — ${bundle.label}`;
    document.getElementById("risk-outcome-period").textContent =
      `Actual: ${s.period} (Cutoff: ${bundle.end_date})`;

    document.getElementById("risk-policy-body").innerHTML = [
      ["Initial Simulated Capital", fmtINR(r.initial_capital, 0), "Standard retail NSE research account."],
      ["Risk per Trade", `${(r.risk_per_trade_pct * 100).toFixed(2)}%`, "Share count scaled to keep stop loss near 1% of current equity."],
      ["Max Exposure per Position", `${(r.max_position_exposure_pct * 100).toFixed(2)}%`, "Caps single-name concentration (allows up to 4 concurrent names)."],
      ["Stop-Loss Rule", `max(${r.atr_stop_multiplier.toFixed(1)}×ATR14, ${(r.min_stop_pct * 100).toFixed(1)}%)`, "Adapts to volatility with a 3% minimum noise buffer."],
      ["Portfolio Drawdown Breaker", `${(r.max_portfolio_drawdown_pct * 100).toFixed(2)}%`, "Halts new BUY entries when peak-to-trough drawdown hits limit."],
      ["Monthly Profit Target", `${(r.monthly_profit_target_pct * 100).toFixed(2)}% / mo`, "Reported benchmark against every calendar month."],
    ]
      .map(
        ([k, v, n]) => `<tr><td class="col-left"><strong>${k}</strong></td><td class="col-right tabular">${v}</td><td class="col-left val-muted">${n}</td></tr>`
      )
      .join("");

    document.getElementById("risk-outcome-body").innerHTML = [
      ["Observed Max Drawdown", `-${s.max_drawdown_pct.toFixed(2)}%`, `Buy & Hold max drawdown: -${bundle.benchmark.max_drawdown_pct.toFixed(2)}%.`, "val-neg"],
      ["Drawdown Breaker Triggered", s.drawdown_halt_triggered ? `Yes (${s.drawdown_halt_date})` : "No", s.drawdown_halt_triggered ? "Halted new BUY entries after breach." : "Equity stayed within 12% limit.", s.drawdown_halt_triggered ? "val-neg" : "val-pos"],
      ["Stop-Loss Exits", String(s.stop_exits), `Out of ${s.total_trades} closed trades.`, ""],
      ["Overnight Gap-Down Stops", String(s.gap_stop_exits), "Filled at Open price rather than theoretical stop.", s.gap_stop_exits > 0 ? "val-neg" : ""],
      ["Total Transaction Fees", fmtINR(s.total_fees, 2), "STT, NSE txn, SEBI, stamp duty, GST, DP sell charge.", ""],
      ["Total Estimated Slippage", fmtINR(s.total_slippage, 2), `${(c.slippage_pct * 100).toFixed(2)}% unfavorable per side.`, ""],
      ["Monthly Target Achievement", `${s.months_target_hit} / ${s.months_total} (${s.target_hit_rate_pct.toFixed(1)}%)`, `Months returning ≥ ${(r.monthly_profit_target_pct * 100).toFixed(1)}%.`, ""],
    ]
      .map(
        ([k, v, n, cls]) => `<tr><td class="col-left"><strong>${k}</strong></td><td class="col-right tabular ${cls}">${v}</td><td class="col-left val-muted">${n}</td></tr>`
      )
      .join("");

    document.getElementById("cost-schedule-body").innerHTML = [
      ["Brokerage", `${(c.brokerage_pct * 100).toFixed(3)}%`, "Delivery equity (discount broker)"],
      ["STT", `${(c.stt_buy_pct * 100).toFixed(3)}%`, "Buy AND Sell turnover"],
      ["Exchange Txn Charge (NSE)", `${(c.exchange_txn_pct * 100).toFixed(5)}%`, "Both sides"],
      ["SEBI Turnover Fee", `${(c.sebi_fee_pct * 100).toFixed(4)}%`, "Both sides"],
      ["Stamp Duty", `${(c.stamp_duty_buy_pct * 100).toFixed(3)}%`, "Buy side only"],
      ["GST", `${(c.gst_rate * 100).toFixed(0)}%`, "Brokerage + Exchange + SEBI"],
      ["DP Charge", fmtINR(c.dp_charge_sell, 2), "Flat per Sell order"],
      ["Estimated Slippage", `${(c.slippage_pct * 100).toFixed(2)}% (5 bps)`, "Unfavorable per side"],
    ]
      .map(
        ([k, v, a]) => `<tr><td class="col-left"><strong>${k}</strong></td><td class="col-right tabular">${v}</td><td class="col-left val-muted">${a}</td></tr>`
      )
      .join("");
  }

  // ==================== Rendering: METHODOLOGY ====================
  function renderMethodology() {
    const cfg = state.config;
    document.getElementById("method-factors-body").innerHTML = cfg.factor_names
      .map((name) => {
        const info = FACTOR_FORMULAS[name];
        const w = cfg.decision.weights[name];
        return `
          <tr>
            <td class="col-left"><strong>${escapeHtml(FACTOR_LABELS[name])}</strong></td>
            <td class="col-right tabular">${w.toFixed(2)}</td>
            <td class="col-left"><code>${escapeHtml(info.formula)}</code></td>
            <td class="col-left val-muted">${escapeHtml(info.rationale)}</td>
          </tr>
        `;
      })
      .join("");

    const meta = cfg.data_metadata || {};
    const syms = meta.symbols || {};
    const sampleSym = Object.keys(syms)[0];
    const sample = sampleSym ? syms[sampleSym] : null;
    document.getElementById("method-provenance").innerHTML = `
      <p><strong>Source:</strong> ${escapeHtml(meta.source || "Yahoo Finance v8 chart API (adjusted OHLC)")}.</p>
      <p><strong>Market:</strong> ${escapeHtml(meta.market || "NSE India (equities, .NS)")}. ${sample ? `${sample.rows} daily bars per symbol (${sample.first_date} to ${sample.last_date}).` : ""}</p>
      <p><strong>Development split:</strong> Configured cutoff <code>${cfg.splits.dev.start}</code> to <code>${cfg.splits.dev.end}</code> (post warm-up; used for research and leave-one-out ablation). Actual trading sessions end on the last valid NSE bar inside that cutoff.</p>
      <p><strong>Final unseen test split:</strong> Configured cutoff <code>${cfg.splits.test.start}</code> to <code>${cfg.splits.test.end}</code> (strictly untouched — zero parameter optimization performed on this period). Actual last available NSE session in cached data: <code>${sample ? sample.last_date : "—"}</code>.</p>
    `;
  }

  // ==================== Theme Management ====================
  function updateThemeMenuUI(pref) {
    const labelMap = { light: "Light", dark: "Dark", system: "System" };
    const lbl = document.getElementById("theme-toggle-label");
    if (lbl) lbl.textContent = labelMap[pref] || "Light";
    document.querySelectorAll(".theme-menu-item").forEach((item) => {
      const isActive = item.getAttribute("data-theme-pref") === pref;
      item.classList.toggle("active", isActive);
      item.setAttribute("aria-checked", isActive ? "true" : "false");
    });
  }

  function applyTheme(pref, persist = true) {
    const valid = pref === "dark" || pref === "system" ? pref : "light";
    state.themePref = valid;
    const resolved = resolveTheme(valid);
    document.documentElement.setAttribute("data-theme", resolved);
    document.documentElement.setAttribute("data-theme-pref", valid);
    if (persist) {
      try {
        localStorage.setItem("z7-theme", valid);
      } catch (e) {
        // Ignore storage failures in restricted browsing modes
      }
    }
    updateThemeMenuUI(valid);
    refreshAllChartsTheme();
  }

  function initThemeControls() {
    let saved = "light";
    try {
      saved = localStorage.getItem("z7-theme") || "light";
    } catch (e) {
      saved = "light";
    }
    state.themePref = saved === "dark" || saved === "system" ? saved : "light";
    updateThemeMenuUI(state.themePref);

    const btn = document.getElementById("theme-toggle-btn");
    const menu = document.getElementById("theme-menu");

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = menu.classList.contains("hidden");
      menu.classList.toggle("hidden", !willOpen);
      btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });

    menu.querySelectorAll(".theme-menu-item").forEach((item) => {
      item.addEventListener("click", () => {
        applyTheme(item.getAttribute("data-theme-pref"), true);
        menu.classList.add("hidden");
        btn.setAttribute("aria-expanded", "false");
      });
    });

    document.addEventListener("click", () => {
      if (!menu.classList.contains("hidden")) {
        menu.classList.add("hidden");
        btn.setAttribute("aria-expanded", "false");
      }
    });

    if (window.matchMedia) {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      const onChange = () => {
        if (state.themePref === "system") {
          applyTheme("system", false);
        }
      };
      if (mq.addEventListener) mq.addEventListener("change", onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  }

  // ==================== Navigation & Replay Controls ====================
  function stopReplay() {
    if (state.replayTimer) {
      clearInterval(state.replayTimer);
      state.replayTimer = null;
      document.getElementById("replay-play").textContent = "Play";
    }
  }

  function switchView(viewName) {
    stopReplay();
    state.view = viewName;

    document.querySelectorAll(".nav-tab").forEach((btn) => {
      const active = btn.getAttribute("data-view") === viewName;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });

    document.querySelectorAll(".workspace").forEach((sec) => {
      sec.classList.toggle("active", sec.id === `view-${viewName}`);
    });

    if (viewName === "terminal") renderTerminal();
    if (viewName === "backtest") renderBacktest();
    if (viewName === "ledger") renderLedger();
    if (viewName === "risk") renderRisk();
    if (viewName === "methodology") renderMethodology();
  }

  async function switchSplit(splitKey) {
    stopReplay();
    state.split = splitKey;
    document.querySelectorAll(".split-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-split") === splitKey);
    });
    const bundle = await ensureBundle(splitKey);
    state.replayIndex = Math.max(0, bundle.dates.length - 1);
    state.selectedTradeId = null;
    // Clear stale date filters from the previous split so they don't hide trades
    const fromEl = document.getElementById("ledger-from");
    const toEl = document.getElementById("ledger-to");
    if (fromEl) fromEl.value = "";
    if (toEl) toEl.value = "";

    if (state.view === "terminal") renderTerminal();
    if (state.view === "backtest") renderBacktest();
    if (state.view === "ledger") renderLedger();
    if (state.view === "risk") renderRisk();
  }

  function bindEvents() {
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.getAttribute("data-view")));
    });

    document.querySelectorAll(".split-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchSplit(btn.getAttribute("data-split")));
    });

    document.querySelectorAll("[data-range]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.rangeMode = btn.getAttribute("data-range");
        document.querySelectorAll("[data-range]").forEach((b) => b.classList.toggle("active", b === btn));
        renderPriceChart();
      });
    });

    ["toggle-ema20", "toggle-ema50", "toggle-ema100", "toggle-markers"].forEach((id) => {
      document.getElementById(id).addEventListener("change", () => renderPriceChart());
    });

    document.querySelectorAll("[data-bottom-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.bottomTab = btn.getAttribute("data-bottom-tab");
        document.querySelectorAll("[data-bottom-tab]").forEach((b) => b.classList.toggle("active", b === btn));
        document.getElementById("bottom-positions-table").classList.toggle("hidden", state.bottomTab !== "positions");
        document.getElementById("bottom-executions-table").classList.toggle("hidden", state.bottomTab !== "executions");
      });
    });

    // Replay controls
    document.getElementById("replay-slider").addEventListener("input", (e) => {
      stopReplay();
      state.replayIndex = Number(e.target.value);
      renderTerminal();
    });

    document.getElementById("replay-date-input").addEventListener("change", (e) => {
      stopReplay();
      const target = e.target.value;
      const dates = currentBundle().dates;
      let idx = dates.length - 1;
      for (let i = 0; i < dates.length; i++) {
        if (dates[i] >= target) {
          idx = i;
          break;
        }
      }
      state.replayIndex = idx;
      renderTerminal();
    });

    document.getElementById("replay-prev").addEventListener("click", () => {
      stopReplay();
      state.replayIndex = Math.max(0, state.replayIndex - 1);
      renderTerminal();
    });

    document.getElementById("replay-next").addEventListener("click", () => {
      stopReplay();
      const maxIdx = currentBundle().dates.length - 1;
      state.replayIndex = Math.min(maxIdx, state.replayIndex + 1);
      renderTerminal();
    });

    document.getElementById("replay-end").addEventListener("click", () => {
      stopReplay();
      state.replayIndex = currentBundle().dates.length - 1;
      renderTerminal();
    });

    document.getElementById("replay-play").addEventListener("click", () => {
      if (state.replayTimer) {
        stopReplay();
        return;
      }
      const maxIdx = currentBundle().dates.length - 1;
      if (state.replayIndex >= maxIdx) state.replayIndex = 0;
      document.getElementById("replay-play").textContent = "Pause";
      state.replayTimer = setInterval(() => {
        if (state.replayIndex >= maxIdx) {
          stopReplay();
          return;
        }
        state.replayIndex += 1;
        renderTerminal();
      }, 180);
    });

    // Trade Ledger filters & sort
    ["ledger-search", "ledger-symbol", "ledger-outcome", "ledger-exit", "ledger-from", "ledger-to"].forEach((id) => {
      document.getElementById(id).addEventListener("input", () => renderLedger());
      document.getElementById(id).addEventListener("change", () => renderLedger());
    });

    document.getElementById("ledger-reset").addEventListener("click", () => {
      document.getElementById("ledger-search").value = "";
      document.getElementById("ledger-symbol").value = "";
      document.getElementById("ledger-outcome").value = "";
      document.getElementById("ledger-exit").value = "";
      document.getElementById("ledger-from").value = "";
      document.getElementById("ledger-to").value = "";
      renderLedger();
    });

    document.getElementById("ledger-export-csv").addEventListener("click", exportLedgerCsv);

    document.querySelectorAll(".ledger-table thead th.sortable").forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.getAttribute("data-sort");
        if (state.ledgerSort.key === key) {
          state.ledgerSort.dir = state.ledgerSort.dir === "asc" ? "desc" : "asc";
        } else {
          state.ledgerSort.key = key;
          state.ledgerSort.dir = "asc";
        }
        renderLedger();
      });
    });
  }

  // ==================== Bootstrap ====================
  async function bootstrap() {
    try {
      setStatus("Loading Z-7 Research configuration and cached NSE market data...");
      state.config = await fetchJson("/api/config");

      // Populate instrument filter dropdown
      const symSelect = document.getElementById("ledger-symbol");
      state.config.universe.forEach((u) => {
        const opt = document.createElement("option");
        opt.value = u.symbol;
        opt.textContent = u.short;
        symSelect.appendChild(opt);
      });

      await Promise.all([ensureAllSymbols(), ensureBundle("dev")]);
      state.replayIndex = Math.max(0, state.bundles.dev.dates.length - 1);

      bindEvents();
      initThemeControls();
      renderMethodology();
      renderTerminal();
      setStatus("");
    } catch (err) {
      console.error("Z-7 Research initialization failed:", err);
      setStatus(`Failed to initialize terminal: ${err.message}`, true);
    }
  }

  document.addEventListener("DOMContentLoaded", bootstrap);
})();
