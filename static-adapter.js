/* Z-7 Research — Static GitHub Pages Data Adapter (docs/ only)
 * Intercepts /api/* requests and resolves them to relative ./static_data/*.json
 * files generated from reproducible SIMULATED market data (seed 20261227).
 * Never makes localhost API calls or exposes raw NSE price series.
 */
(function () {
  "use strict";

  const origFetch = window.fetch.bind(window);

  window.fetch = function (input, init) {
    const rawUrl = typeof input === "string" ? input : input && input.url ? input.url : "";
    let pathname = "";
    let search = "";

    try {
      const parsed = new URL(rawUrl, window.location.href);
      pathname = parsed.pathname;
      search = parsed.search;
    } catch (e) {
      return origFetch(input, init);
    }

    if (pathname.endsWith("/api/config") || pathname === "/api/config") {
      return origFetch("./static_data/config.json", init);
    }

    if (pathname.endsWith("/api/bundle") || pathname === "/api/bundle") {
      const sp = new URLSearchParams(search);
      const split = (sp.get("split") || "dev").toLowerCase() === "test" ? "test" : "dev";
      return origFetch(`./static_data/bundle_${split}.json`, init);
    }

    if (pathname.endsWith("/api/symbol") || pathname === "/api/symbol") {
      const sp = new URLSearchParams(search);
      const sym = (sp.get("symbol") || "ALPHA.SIM").replace(/[^A-Za-z0-9_]/g, "_");
      return origFetch(`./static_data/symbol_${sym}.json`, init);
    }

    if (pathname.endsWith("/api/health") || pathname === "/api/health") {
      return Promise.resolve(
        new Response(
          JSON.stringify({ status: "ok", mode: "static_public_demo_simulated" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );
    }

    return origFetch(input, init);
  };

  // Populate the clearly separated "Original NSE Research Results" aggregate view
  function fmtINR(v) {
    const sign = v < 0 ? "-" : "";
    return sign + "₹" + Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtSigned(v, suffix = "") {
    return `${v > 0 ? "+" : ""}${Number(v).toFixed(2)}${suffix}`;
  }
  function valCls(v) {
    return v > 0 ? "val-pos" : v < 0 ? "val-neg" : "";
  }

  async function renderOriginalNseView() {
    const host = document.getElementById("nse-results-mount");
    if (!host) return;
    try {
      const resp = await origFetch("./static_data/original_nse_summary.json");
      const data = await resp.json();
      const dS = data.summary.dev.strategy;
      const dB = data.summary.dev.benchmark;
      const tS = data.summary.test.strategy;
      const tB = data.summary.test.benchmark;

      const rows = [
        ["Period (actual NSE bars)", dS.period, dB.period, tS.period, tB.period, ""],
        ["Initial Capital", fmtINR(dS.initial_capital), fmtINR(dB.initial_capital), fmtINR(tS.initial_capital), fmtINR(tB.initial_capital), ""],
        ["Final Equity", fmtINR(dS.final_equity), fmtINR(dB.final_equity), fmtINR(tS.final_equity), fmtINR(tB.final_equity), ""],
        ["Net P&L", fmtINR(dS.net_profit), fmtINR(dB.net_profit), fmtINR(tS.net_profit), fmtINR(tB.net_profit), "pnl"],
        ["Total Return", fmtSigned(dS.total_return_pct, "%"), fmtSigned(dB.total_return_pct, "%"), fmtSigned(tS.total_return_pct, "%"), fmtSigned(tB.total_return_pct, "%"), "ret"],
        ["Excess vs Buy & Hold", fmtSigned(dS.total_return_pct - dB.total_return_pct, " pp"), "baseline", fmtSigned(tS.total_return_pct - tB.total_return_pct, " pp"), "baseline", ""],
        ["Max Drawdown", `-${dS.max_drawdown_pct.toFixed(2)}%`, `-${dB.max_drawdown_pct.toFixed(2)}%`, `-${tS.max_drawdown_pct.toFixed(2)}%`, `-${tB.max_drawdown_pct.toFixed(2)}%`, "dd"],
        ["Sharpe Ratio (Rf=6%)", dS.sharpe_ratio.toFixed(2), dB.sharpe_ratio.toFixed(2), tS.sharpe_ratio.toFixed(2), tB.sharpe_ratio.toFixed(2), ""],
        ["Closed Trades / Winners", `${dS.total_trades} / ${dS.winning_trades}`, "5 (buy once)", `${tS.total_trades} / ${tS.winning_trades}`, "5 (buy once)", ""],
        ["Win Rate", `${dS.win_rate_pct.toFixed(2)}%`, "N/A", `${tS.win_rate_pct.toFixed(2)}%`, "N/A", ""],
        ["Stop-Loss Exits (Gap)", `${dS.stop_exits} (${dS.gap_stop_exits} gap)`, "N/A", `${tS.stop_exits} (${tS.gap_stop_exits} gap)`, "N/A", ""],
        ["Fees / Slippage", `${fmtINR(dS.total_fees)} / ${fmtINR(dS.total_slippage)}`, `${fmtINR(dB.total_fees)} / ${fmtINR(dB.total_slippage)}`, `${fmtINR(tS.total_fees)} / ${fmtINR(tS.total_slippage)}`, `${fmtINR(tB.total_fees)} / ${fmtINR(tB.total_slippage)}`, ""],
        ["Monthly Target Hits (2%/mo)", `${dS.months_target_hit}/${dS.months_total} (${dS.target_hit_rate_pct.toFixed(1)}%)`, `${dB.months_target_hit}/${dB.months_total}`, `${tS.months_target_hit}/${tS.months_total} (${tS.target_hit_rate_pct.toFixed(1)}%)`, `${tB.months_target_hit}/${tB.months_total}`, ""],
        ["Drawdown Breaker (12%)", `Yes (${dS.drawdown_halt_date})`, "None", "No", "None", ""],
      ];

      const summaryRowsHtml = rows
        .map(([label, a, b, c, d, mode]) => {
          const ca = mode === "pnl" ? valCls(dS.net_profit) : mode === "ret" ? valCls(dS.total_return_pct) : mode === "dd" ? "val-neg" : "";
          const cb = mode === "pnl" ? valCls(dB.net_profit) : mode === "ret" ? valCls(dB.total_return_pct) : mode === "dd" ? "val-neg" : "";
          const cc = mode === "pnl" ? valCls(tS.net_profit) : mode === "ret" ? valCls(tS.total_return_pct) : mode === "dd" ? "val-neg" : "";
          const cd = mode === "pnl" ? valCls(tB.net_profit) : mode === "ret" ? valCls(tB.total_return_pct) : mode === "dd" ? "val-neg" : "";
          return `<tr>
            <td class="col-left"><strong>${label}</strong></td>
            <td class="col-right ${ca}">${a}</td>
            <td class="col-right ${cb}">${b}</td>
            <td class="col-right ${cc}">${c}</td>
            <td class="col-right ${cd}">${d}</td>
          </tr>`;
        })
        .join("");

      const ablRowsHtml = data.ablation_dev
        .map((a) => {
          const isFull = a.dropped_factor === "none";
          return `<tr style="${isFull ? "background: var(--surface-selected);" : ""}">
            <td class="col-left"><strong>${a.variant}</strong></td>
            <td class="col-left val-muted">${a.dropped_factor}</td>
            <td class="col-right ${valCls(a.net_profit)}">${fmtINR(a.net_profit)}</td>
            <td class="col-right ${valCls(a.return_pct)}">${fmtSigned(a.return_pct, "%")}</td>
            <td class="col-right ${isFull ? "val-muted" : valCls(a.delta_return_pct)}">${isFull ? "baseline" : fmtSigned(a.delta_return_pct, " pp")}</td>
            <td class="col-right val-neg">-${a.max_dd_pct.toFixed(2)}%</td>
            <td class="col-right ${valCls(a.sharpe)}">${a.sharpe.toFixed(2)}</td>
            <td class="col-right">${a.win_rate_pct.toFixed(2)}%</td>
            <td class="col-right">${a.trades}</td>
          </tr>`;
        })
        .join("");

      host.innerHTML = `
        <div class="panel">
          <div class="panel-header">
            <span class="panel-title">Original Official NSE Aggregate Results (NOT Simulated Demo Data)</span>
            <span class="panel-meta">No Raw NSE Price Series Redistributed</span>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th class="col-left">Metric</th>
                  <th class="col-right">Dev (Z-7)</th>
                  <th class="col-right">Dev (Buy &amp; Hold)</th>
                  <th class="col-right">Final Test (Z-7)</th>
                  <th class="col-right">Final Test (Buy &amp; Hold)</th>
                </tr>
              </thead>
              <tbody>${summaryRowsHtml}</tbody>
            </table>
          </div>
          <div class="panel-footnote">
            <strong>Source:</strong> ${data.source}. Universe: ${data.universe.join(", ")}. Corporate actions adjusted: ${data.corporate_actions.join("; ")}. Raw and normalized NSE CSVs are excluded from this public demonstration to comply with exchange redistribution terms.
          </div>
        </div>
        <div class="panel">
          <div class="panel-header">
            <span class="panel-title">Original NSE Factor Ablation — Leave-One-Out</span>
            <span class="panel-meta">Development Split Only (2022-09-01 to 2025-06-30)</span>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th class="col-left">Variant</th>
                  <th class="col-left">Dropped</th>
                  <th class="col-right">Net P&amp;L</th>
                  <th class="col-right">Return %</th>
                  <th class="col-right">Δ vs Full</th>
                  <th class="col-right">Max DD</th>
                  <th class="col-right">Sharpe</th>
                  <th class="col-right">Win Rate</th>
                  <th class="col-right">Trades</th>
                </tr>
              </thead>
              <tbody>${ablRowsHtml}</tbody>
            </table>
          </div>
        </div>
      `;
    } catch (err) {
      host.innerHTML = `<p class="empty-state">Unable to load aggregate NSE summary: ${err.message}</p>`;
    }
  }

  // Apple-style frosted glass welcome sheet (public simulated demo only)
  function mountDemoNotice() {
    if (sessionStorage.getItem("z7-demo-notice-dismissed") === "1") return;

    const style = document.createElement("style");
    style.id = "z7-demo-notice-style";
    style.textContent = `
      .z7-notice-backdrop {
        position: fixed; inset: 0; z-index: 9000;
        display: flex; align-items: center; justify-content: center;
        padding: 24px;
        background: rgba(15, 23, 42, 0.24);
        backdrop-filter: blur(14px) saturate(140%);
        -webkit-backdrop-filter: blur(14px) saturate(140%);
        opacity: 0; transition: opacity 0.32s cubic-bezier(0.22, 1, 0.36, 1);
      }
      [data-theme="dark"] .z7-notice-backdrop {
        background: rgba(8, 11, 16, 0.46);
      }
      .z7-notice-backdrop.open { opacity: 1; }
      .z7-notice-card {
        width: 100%; max-width: 440px;
        padding: 28px 28px 22px;
        border-radius: 14px;
        background: rgba(255, 255, 255, 0.78);
        border: 1px solid rgba(15, 23, 42, 0.10);
        box-shadow: 0 24px 60px rgba(15, 23, 42, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.75);
        backdrop-filter: blur(24px) saturate(180%);
        -webkit-backdrop-filter: blur(24px) saturate(180%);
        color: #0f172a;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", sans-serif;
        transform: translateY(10px) scale(0.985);
        transition: transform 0.36s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.3s ease;
      }
      [data-theme="dark"] .z7-notice-card {
        background: rgba(21, 26, 34, 0.78);
        border-color: rgba(255, 255, 255, 0.11);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.08);
        color: #f1f5f9;
      }
      .z7-notice-backdrop.open .z7-notice-card {
        transform: translateY(0) scale(1);
      }
      .z7-notice-kicker {
        font-size: 11px; font-weight: 600; letter-spacing: 0.06em;
        text-transform: uppercase; color: #1e40af; margin-bottom: 6px;
      }
      [data-theme="dark"] .z7-notice-kicker { color: #60a5fa; }
      .z7-notice-title {
        margin: 0 0 10px; font-size: 20px; font-weight: 650;
        letter-spacing: -0.02em; line-height: 1.25;
      }
      .z7-notice-body {
        margin: 0 0 16px; font-size: 13px; line-height: 1.55;
        color: #334155;
      }
      [data-theme="dark"] .z7-notice-body { color: #b4bfcf; }
      .z7-notice-meta {
        display: flex; flex-direction: column; gap: 6px;
        padding: 10px 12px; margin-bottom: 20px;
        border-radius: 8px;
        background: rgba(15, 23, 42, 0.04);
        border: 1px solid rgba(15, 23, 42, 0.07);
        font-size: 11.5px; color: #475569;
        font-variant-numeric: tabular-nums;
      }
      [data-theme="dark"] .z7-notice-meta {
        background: rgba(255, 255, 255, 0.04);
        border-color: rgba(255, 255, 255, 0.08);
        color: #9aa7ba;
      }
      .z7-notice-meta div {
        display: flex; justify-content: space-between; gap: 12px;
      }
      .z7-notice-meta strong {
        color: #0f172a; font-weight: 600;
      }
      [data-theme="dark"] .z7-notice-meta strong { color: #e5e9f0; }
      .z7-notice-actions {
        display: flex; gap: 8px; justify-content: flex-end;
      }
      .z7-notice-btn {
        border: none; border-radius: 8px;
        padding: 8px 16px; font-family: inherit;
        font-size: 12.5px; font-weight: 600; cursor: pointer;
        transition: opacity 0.15s ease, background 0.15s ease;
      }
      .z7-notice-btn-secondary {
        background: rgba(15, 23, 42, 0.06); color: #0f172a;
      }
      .z7-notice-btn-secondary:hover { background: rgba(15, 23, 42, 0.11); }
      [data-theme="dark"] .z7-notice-btn-secondary {
        background: rgba(255, 255, 255, 0.08); color: #e5e9f0;
      }
      [data-theme="dark"] .z7-notice-btn-secondary:hover { background: rgba(255, 255, 255, 0.14); }
      .z7-notice-btn-primary {
        background: #0f172a; color: #ffffff;
      }
      .z7-notice-btn-primary:hover { opacity: 0.88; }
      [data-theme="dark"] .z7-notice-btn-primary {
        background: #e5e9f0; color: #0f172a;
      }
    `;
    document.head.appendChild(style);

    const backdrop = document.createElement("div");
    backdrop.className = "z7-notice-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-labelledby", "z7-notice-title");
    backdrop.innerHTML = `
      <div class="z7-notice-card">
        <div class="z7-notice-kicker">Z-7 Research · Public Demo</div>
        <h2 id="z7-notice-title" class="z7-notice-title">Simulated Market Data</h2>
        <p class="z7-notice-body">
          This interactive demo runs on reproducible <strong>synthetic OHLCV data</strong> using fictional tickers so no restricted exchange price series are redistributed publicly.
        </p>
        <div class="z7-notice-meta">
          <div><span>Instruments</span><strong>ALPHA – EPSILON (Simulated)</strong></div>
          <div><span>Generator Seed</span><strong>20261227 · 2022–2026</strong></div>
          <div><span>Real NSE Results</span><strong>NSE Results tab (Aggregate only)</strong></div>
        </div>
        <div class="z7-notice-actions">
          <button type="button" class="z7-notice-btn z7-notice-btn-secondary" id="z7-notice-nse">View NSE Results</button>
          <button type="button" class="z7-notice-btn z7-notice-btn-primary" id="z7-notice-enter">Enter Terminal</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    requestAnimationFrame(() => backdrop.classList.add("open"));

    const dismiss = () => {
      sessionStorage.setItem("z7-demo-notice-dismissed", "1");
      backdrop.classList.remove("open");
      setTimeout(() => backdrop.remove(), 340);
    };

    backdrop.querySelector("#z7-notice-enter").addEventListener("click", dismiss);
    backdrop.querySelector("#z7-notice-nse").addEventListener("click", () => {
      dismiss();
      const tab = document.querySelector('.nav-tab[data-view="nse-results"]');
      if (tab) tab.click();
    });
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) dismiss();
    });
    document.addEventListener("keydown", function onEsc(e) {
      if (e.key === "Escape") {
        dismiss();
        document.removeEventListener("keydown", onEsc);
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    renderOriginalNseView();
    mountDemoNotice();
    // Wire the static-only "NSE Results" tab without modifying web/app.js
    const nseBtn = document.querySelector('.nav-tab[data-view="nse-results"]');
    if (nseBtn) {
      nseBtn.addEventListener("click", () => {
        document.querySelectorAll(".nav-tab").forEach((b) => {
          const active = b === nseBtn;
          b.classList.toggle("active", active);
          b.setAttribute("aria-selected", active ? "true" : "false");
        });
        document.querySelectorAll(".workspace").forEach((s) => {
          s.classList.toggle("active", s.id === "view-nse-results");
        });
      });
    }
  });
})();
