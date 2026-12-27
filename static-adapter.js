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

  // Refined welcome modal (public simulated demo only — once per browser session)
  function mountDemoNotice() {
    if (sessionStorage.getItem("z7-welcome-seen") === "1") return;

    const style = document.createElement("style");
    style.id = "z7-welcome-style";
    style.textContent = `
      .z7-wl-backdrop {
        position: fixed; inset: 0; z-index: 9000;
        display: flex; align-items: center; justify-content: center;
        padding: 24px;
        background: rgba(15, 23, 42, 0.22);
        backdrop-filter: blur(6px);
        -webkit-backdrop-filter: blur(6px);
        opacity: 0;
        transition: opacity 200ms ease;
      }
      [data-theme="dark"] .z7-wl-backdrop {
        background: rgba(8, 11, 16, 0.48);
      }
      .z7-wl-backdrop.open { opacity: 1; }

      .z7-wl-modal {
        width: 100%; max-width: 440px;
        padding: 32px;
        border-radius: 10px;
        background: #ffffff;
        border: 1px solid #dfe4ec;
        box-shadow: 0 20px 50px rgba(15, 23, 42, 0.14);
        color: #1e293b;
        font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        opacity: 0;
        transform: translateY(6px);
        transition: opacity 200ms ease, transform 200ms ease;
      }
      [data-theme="dark"] .z7-wl-modal {
        background: #151a22;
        border-color: #2a3342;
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.50);
        color: #cbd5e1;
      }
      .z7-wl-backdrop.open .z7-wl-modal {
        opacity: 1;
        transform: translateY(0);
      }

      .z7-wl-title {
        margin: 0 0 18px;
        font-family: Georgia, "Iowan Old Style", "Palatino Linotype", Palatino, serif;
        font-size: 22px;
        font-weight: 400;
        line-height: 1.25;
        letter-spacing: -0.015em;
        color: #0f172a;
      }
      [data-theme="dark"] .z7-wl-title { color: #f1f5f9; }

      .z7-wl-body {
        margin: 0 0 14px;
        font-size: 13.5px;
        font-weight: 400;
        line-height: 1.62;
        color: #334155;
      }
      [data-theme="dark"] .z7-wl-body { color: #b4bfcf; }

      .z7-wl-body strong {
        font-weight: 500;
        color: #0f172a;
      }
      [data-theme="dark"] .z7-wl-body strong { color: #e5e9f0; }

      .z7-wl-signoff {
        margin: 18px 0 26px;
        font-family: Georgia, "Iowan Old Style", "Palatino Linotype", Palatino, serif;
        font-style: italic;
        font-size: 13.5px;
        line-height: 1.55;
        color: #475569;
      }
      [data-theme="dark"] .z7-wl-signoff { color: #94a3b8; }

      .z7-wl-actions {
        display: flex;
        justify-content: flex-end;
      }

      .z7-wl-ok {
        border: 1px solid #0f172a;
        background: #0f172a;
        color: #ffffff;
        border-radius: 6px;
        padding: 8px 24px;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 500;
        letter-spacing: 0.01em;
        cursor: pointer;
        transition: background 150ms ease, border-color 150ms ease;
      }
      .z7-wl-ok:hover { background: #1e293b; border-color: #1e293b; }
      [data-theme="dark"] .z7-wl-ok {
        background: #1e3a8a;
        border-color: #2b4fb5;
        color: #f8fafc;
      }
      [data-theme="dark"] .z7-wl-ok:hover {
        background: #2548ad;
        border-color: #3b63d1;
      }
    `;
    document.head.appendChild(style);

    const backdrop = document.createElement("div");
    backdrop.className = "z7-wl-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-labelledby", "z7-wl-title");
    backdrop.innerHTML = `
      <div class="z7-wl-modal">
        <h2 id="z7-wl-title" class="z7-wl-title">Welcome to Z-7 Research.</h2>
        <p class="z7-wl-body">I built Z-7 to make trading decisions easier to understand, not just easier to execute.</p>
        <p class="z7-wl-body">This demo uses simulated market data. You can explore the original historical backtest results under <strong>NSE Results</strong>.</p>
        <p class="z7-wl-signoff">I hope you enjoy exploring it as much as I enjoyed building it.</p>
        <div class="z7-wl-actions">
          <button type="button" class="z7-wl-ok" id="z7-wl-ok-btn">OK</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    requestAnimationFrame(() => backdrop.classList.add("open"));

    let closed = false;
    const dismiss = () => {
      if (closed) return;
      closed = true;
      sessionStorage.setItem("z7-welcome-seen", "1");
      backdrop.classList.remove("open");
      document.removeEventListener("keydown", onKey);
      setTimeout(() => backdrop.remove(), 220);
    };

    const onKey = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        dismiss();
      }
    };

    const btn = backdrop.querySelector("#z7-wl-ok-btn");
    btn.addEventListener("click", dismiss);
    document.addEventListener("keydown", onKey);
    setTimeout(() => btn.focus(), 60);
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
