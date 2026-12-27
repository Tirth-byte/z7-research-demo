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

  // Institutional floating research environment notification (non-blocking, once per session)
  function mountDemoNotice() {
    if (sessionStorage.getItem("z7-env-notice-ok") === "1") return;

    const style = document.createElement("style");
    style.id = "z7-env-notice-style";
    style.textContent = `
      .z7-env-notice {
        position: fixed; right: 20px; bottom: 20px; z-index: 9000;
        width: 380px; max-width: calc(100vw - 32px);
        background: #ffffff;
        border: 1px solid #cbd5e1;
        border-top: 2px solid #0f172a;
        border-radius: 6px;
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
        padding: 16px 18px 14px;
        color: #0f172a;
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        opacity: 0; transform: translateY(8px);
        transition: opacity 200ms ease, transform 200ms ease;
      }
      [data-theme="dark"] .z7-env-notice {
        background: #151a22;
        border-color: #2d3748;
        border-top-color: #4f83f0;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
        color: #e5e9f0;
      }
      .z7-env-notice.open {
        opacity: 1; transform: translateY(0);
      }
      .z7-env-wordmark {
        font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em;
        text-transform: uppercase; color: #0f172a;
        padding-bottom: 8px; margin-bottom: 10px;
        border-bottom: 1px solid #e2e8f0;
        display: flex; align-items: baseline; gap: 6px;
      }
      .z7-env-wordmark span {
        font-weight: 500; color: #64748b; letter-spacing: 0.06em;
      }
      [data-theme="dark"] .z7-env-wordmark {
        color: #f1f5f9; border-bottom-color: #252d3a;
      }
      [data-theme="dark"] .z7-env-wordmark span { color: #8b98ab; }
      .z7-env-title {
        margin: 0 0 6px; font-size: 13px; font-weight: 600;
        letter-spacing: -0.01em;
      }
      .z7-env-body {
        margin: 0 0 14px; font-size: 12px; line-height: 1.5;
        color: #334155;
      }
      [data-theme="dark"] .z7-env-body { color: #b4bfcf; }
      .z7-env-foot {
        display: flex; justify-content: flex-end;
      }
      .z7-env-ok {
        border: 1px solid #0f172a;
        background: #0f172a; color: #ffffff;
        border-radius: 4px; padding: 6px 18px;
        font-family: inherit; font-size: 11.5px; font-weight: 600;
        letter-spacing: 0.02em; cursor: pointer;
        transition: background 150ms ease, border-color 150ms ease;
      }
      .z7-env-ok:hover { background: #1e293b; border-color: #1e293b; }
      [data-theme="dark"] .z7-env-ok {
        background: #1e40af; border-color: #2b52c9; color: #ffffff;
      }
      [data-theme="dark"] .z7-env-ok:hover {
        background: #254cc2; border-color: #3b63d9;
      }
    `;
    document.head.appendChild(style);

    const panel = document.createElement("aside");
    panel.className = "z7-env-notice";
    panel.setAttribute("role", "status");
    panel.setAttribute("aria-live", "polite");
    panel.innerHTML = `
      <div class="z7-env-wordmark">Z-7 <span>Research</span></div>
      <div class="z7-env-title">Public Demo · Simulated Market Data</div>
      <p class="z7-env-body">
        This interactive environment runs on reproducible synthetic OHLCV data (seed 20261227) using fictional tickers (ALPHA–EPSILON). Original aggregate official NSE backtest results are available separately under the <strong>NSE Results</strong> tab.
      </p>
      <div class="z7-env-foot">
        <button type="button" class="z7-env-ok" id="z7-env-ok-btn">OK</button>
      </div>
    `;
    document.body.appendChild(panel);
    requestAnimationFrame(() => panel.classList.add("open"));

    panel.querySelector("#z7-env-ok-btn").addEventListener("click", () => {
      sessionStorage.setItem("z7-env-notice-ok", "1");
      panel.classList.remove("open");
      setTimeout(() => panel.remove(), 220);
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
