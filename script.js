/**
 * script.js
 * Dashboard: Siklus Suku Bunga Fed, Tekanan Kredit & Saham Bank AS (2026)
 *
 * Urutan eksekusi:
 *   1. fetch bank_data.json
 *   2. Isi KPI cards (Fed rate, DGS10, FRED delinquency, NY Fed delinquency)
 *   3. Populasi dropdown peristiwa FOMC
 *   4. Render semua chart dengan filter default
 *   5. Event-listener filter & refresh chart
 *
 * Semua teks UI dalam Bahasa Indonesia.
 * Semua hubungan = korelasi, bukan kausalitas.
 */

/* ══════════════════════════════════════════════════════════════
   CONFIG – ubah di sini untuk menyesuaikan perilaku dashboard
   ══════════════════════════════════════════════════════════════ */
const CONFIG = {
  dataFile: "bank_data.json",

  /* Warna palette indigo/teal/violet */
  colors: {
    fedRate:       "#6366f1",   // indigo-500   – Fed target rate
    dgs10:         "#0d9488",   // teal-600     – 10Y Treasury
    mortgage30:    "#0891b2",   // cyan-600     – 30Y mortgage (MORTGAGE30US)
    consumerLoans: "#0d9488",   // teal-600     – DRCLACBS (Kredit Konsumen)
    fredMortgage:  "#0891b2",   // cyan-600     – DRSFRMACBS (KPR)
    creditCard:    "#7c3aed",   // violet-600   – DRCCLACBS (Kartu Kredit)
    nyfedAll:      "#7c3aed",   // violet-600   – NY Fed ALL
    nyfedMortgage: "#0d9488",   // teal-600
    nyfedAuto:     "#d97706",   // amber-600
    nyfedCC:       "#dc2626",   // red-600
    nyfedStudent:  "#2563eb",   // blue-600
    nyfedHeloc:    "#64748b",   // slate-500
    gspc:          "#334155",   // slate-700
    bac:           "#2563eb",   // blue-600
    jpm:           "#16a34a",   // green-600
    wfc:           "#d97706",   // amber-600
    citi:          "#dc2626",   // red-600
    eventLine:     "rgba(249,115,22,0.75)", // orange-400
    gridLine:      "rgba(203,213,225,0.5)", // slate-300/50
  },

  /* Label-label seri yang benar (sesuai series ID aktual) */
  labels: {
    DFEDTARU:    "Target Fed Funds Rate – Batas Atas (DFEDTARU)",
    DGS10:       "Imbal Hasil Treasury 10 Tahun (DGS10)",
    MORTGAGE30US: "Suku Bunga KPR 30 Tahun (MORTGAGE30US)",
    DRCLACBS:    "Kredit Konsumen (DRCLACBS)",
    DRSFRMACBS:  "KPR Rumah Tinggal (DRSFRMACBS)",
    DRCCLACBS:   "Kartu Kredit (DRCCLACBS)",
    nyfedAll:    "Semua Jenis Kredit RT (NY Fed)",
    nyfedMort:   "KPR (NY Fed)",
    nyfedAuto:   "Otomotif (NY Fed)",
    nyfedCC:     "Kartu Kredit (NY Fed)",
    nyfedStu:    "Pinjaman Mahasiswa (NY Fed)",
    nyfedHeloc:  "HELOC (NY Fed)",
    GSPC:        "S&P 500 (^GSPC)",
    BAC:         "Bank of America (BAC)",
    C:           "Citigroup (C)",
    JPM:         "JPMorgan Chase (JPM)",
    WFC:         "Wells Fargo (WFC)",
  },

  defaultDateStart: "2021-11-01",
  defaultDateEnd:   "2026-11-30",
  defaultWindow:    5,
  fontFamily: "-apple-system, 'Segoe UI', system-ui, sans-serif",
};

/* ══════════════════════════════════════════════════════════════
   GLOBAL STATE
   ══════════════════════════════════════════════════════════════ */
let DB = null;
let chartRates       = null;
let chartFredDelinq  = null;
let chartNyfedDelinq = null;
let chartEventWindow = null;

/* ══════════════════════════════════════════════════════════════
   UTILITY FUNCTIONS
   ══════════════════════════════════════════════════════════════ */

function fmt(v, digits = 2) {
  if (v == null || isNaN(v)) return "N/A";
  return v.toFixed(digits);
}

function fmtPct(v) {
  if (v == null || isNaN(v)) return { text: "N/A", cls: "pct-zero" };
  const text = (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
  const cls  = v > 0.001 ? "pct-pos" : v < -0.001 ? "pct-neg" : "pct-zero";
  return { text, cls };
}

function filterByDateRange(arr, start, end) {
  return arr.filter(r => r.date >= start && r.date <= end);
}

function findClosestIndex(rows, targetDate) {
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].date >= targetDate) return i;
  }
  return -1;
}

function getWindowIndices(rows, eventDate, windowDays) {
  const idx = findClosestIndex(rows, eventDate);
  if (idx < 0) return null;
  return {
    startIdx: Math.max(0, idx - windowDays),
    endIdx:   Math.min(rows.length - 1, idx + windowDays),
    eventIdx: idx
  };
}

function indexedSeries(rows, startIdx, endIdx, eventIdx) {
  const baseClose = rows[eventIdx].close;
  if (!baseClose || baseClose === 0) return null;
  const result = [];
  for (let i = startIdx; i <= endIdx; i++) {
    result.push(parseFloat(((rows[i].close / baseClose) * 100).toFixed(4)));
  }
  return result;
}

function buildRelativeLabels(startIdx, endIdx, eventIdx) {
  const labels = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const offset = i - eventIdx;
    labels.push(offset === 0 ? "0 (Peristiwa)" : (offset > 0 ? "+" + offset : "" + offset));
  }
  return labels;
}

/* ══════════════════════════════════════════════════════════════
   CHART.JS GLOBAL DEFAULTS
   ══════════════════════════════════════════════════════════════ */
function applyChartDefaults() {
  Chart.defaults.font.family = CONFIG.fontFamily;
  Chart.defaults.font.size   = 11;
  Chart.defaults.color       = "#64748b";
  Chart.defaults.plugins.tooltip.padding        = 10;
  Chart.defaults.plugins.tooltip.cornerRadius   = 6;
  Chart.defaults.plugins.tooltip.titleFont      = { weight: "bold" };
  Chart.defaults.plugins.legend.labels.padding  = 14;
  Chart.defaults.plugins.legend.labels.usePointStyle      = true;
  Chart.defaults.plugins.legend.labels.pointStyleWidth    = 10;
}

/* ══════════════════════════════════════════════════════════════
   VERTICAL EVENT-LINE PLUGINS
   ══════════════════════════════════════════════════════════════ */

/** Draws vertical event lines by matching date strings in a numeric x-axis. */
function makeEventLinesPlugin(eventDates) {
  return {
    id: "fedEventLines",
    afterDraw(chart) {
      const { ctx, chartArea, scales } = chart;
      if (!scales.x || !chartArea) return;
      ctx.save();
      ctx.strokeStyle = CONFIG.colors.eventLine;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      const labels = chart.data.labels;
      eventDates.forEach(dateStr => {
        const idx = labels ? labels.indexOf(dateStr) : -1;
        if (idx < 0) return;
        const xPixel = scales.x.getPixelForValue(idx);
        ctx.beginPath();
        ctx.moveTo(xPixel, chartArea.top);
        ctx.lineTo(xPixel, chartArea.bottom);
        ctx.stroke();
      });
      ctx.setLineDash([]);
      ctx.restore();
    }
  };
}

/** Draws vertical event lines by matching label strings on a categorical x-axis. */
function makeLabelEventLinesPlugin(eventLabels, allLabels) {
  return {
    id: "fedEventLinesLabel",
    afterDraw(chart) {
      const { ctx, chartArea, scales } = chart;
      if (!scales.x || !chartArea) return;
      ctx.save();
      ctx.strokeStyle = CONFIG.colors.eventLine;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      eventLabels.forEach(label => {
        const idx = allLabels.indexOf(label);
        if (idx < 0) return;
        const xPixel = scales.x.getPixelForValue(idx);
        ctx.beginPath();
        ctx.moveTo(xPixel, chartArea.top);
        ctx.lineTo(xPixel, chartArea.bottom);
        ctx.stroke();
      });
      ctx.setLineDash([]);
      ctx.restore();
    }
  };
}

/* ══════════════════════════════════════════════════════════════
   KPI CARDS
   ══════════════════════════════════════════════════════════════ */
function populateKPIs() {
  const fedRate = DB.fed_rate;
  const dgs10   = DB.dgs10;
  const mort30  = DB.mortgage30us;
  const fredDlq = DB.fred_delinquency;
  const nyfed   = DB.nyfed_household;
  const loanType = document.getElementById("loanType").value;

  // KPI 1 – Fed rate
  document.getElementById("kpi-fed").textContent =
    fedRate.latest_value != null ? fmt(fedRate.latest_value, 2) + "%" : "N/A";
  document.getElementById("kpi-fed-date").textContent =
    "Batas atas per " + fedRate.last_period;

  // KPI 2 – DGS10
  if (dgs10 && dgs10.available) {
    document.getElementById("kpi-dgs10").textContent =
      dgs10.latest_value != null ? fmt(dgs10.latest_value, 2) + "%" : "N/A";
    document.getElementById("kpi-dgs10-date").textContent = "Per " + dgs10.last_period;
  }

  // KPI 3 – 30Y mortgage rate
  if (mort30 && mort30.available) {
    document.getElementById("kpi-mort30").textContent =
      mort30.latest_value != null ? fmt(mort30.latest_value, 2) + "%" : "N/A";
    document.getElementById("kpi-mort30-date").textContent = "Per " + mort30.last_period;
  }

  // KPI 4 – FRED delinquency (matches selected loan type)
  const seriesMap = {
    consumer_loans: fredDlq.series.consumer_loans,
    mortgage:       fredDlq.series.mortgage,
    credit_card:    fredDlq.series.credit_card,
  };
  const sel = seriesMap[loanType] || fredDlq.series.consumer_loans;
  document.getElementById("kpi-fred-delinq").textContent =
    sel.latest_value != null ? fmt(sel.latest_value, 2) + "%" : "N/A";
  document.getElementById("kpi-fred-delinq-period").textContent =
    (sel.label || "") + " \u00b7 " + (sel.last_period || "N/A");
  document.getElementById("kpi-fred-delinq-source").textContent =
    "Sumber: FRED \u00b7 " + (sel.series_id || "");

  // KPI 5 & 6 – NY Fed
  if (nyfed && nyfed.available && nyfed.latest_values) {
    const lv = nyfed.latest_values;
    document.getElementById("kpi-nyfed-all").textContent =
      lv.all != null ? fmt(lv.all, 2) + "%" : "N/A";
    document.getElementById("kpi-nyfed-period").textContent =
      "Semua jenis \u00b7 " + (nyfed.last_period || "N/A");
    document.getElementById("kpi-nyfed-cc").textContent =
      lv.credit_card != null ? fmt(lv.credit_card, 2) + "%" : "N/A";
    document.getElementById("kpi-nyfed-cc-period").textContent =
      "Kartu Kredit \u00b7 " + (nyfed.last_period || "N/A");
  }
}

/* ══════════════════════════════════════════════════════════════
   POPULATE FOMC EVENT DROPDOWN
   ══════════════════════════════════════════════════════════════ */
function populateFedEventDropdown() {
  const sel  = document.getElementById("fedEvent");
  const evts = DB.fed_events.events;
  while (sel.options.length > 1) sel.remove(1);
  evts.forEach(ev => {
    const opt = document.createElement("option");
    opt.value = ev.date;
    const sign = ev.change_bps > 0 ? "+" : "";
    opt.textContent = `${ev.date}  (${sign}${ev.change_bps} bps, ${ev.rate_after}%)`;
    sel.appendChild(opt);
  });
}

/* ══════════════════════════════════════════════════════════════
   CHART 1: Fed Target Rate + DGS10 (10Y yield)
   Fed event vertical lines included. 30Y not available.
   ══════════════════════════════════════════════════════════════ */
function renderRatesChart(startDate, endDate) {
  const fedData   = filterByDateRange(DB.fed_rate.data, startDate, endDate);
  const dgs10Data = DB.dgs10 && DB.dgs10.available
    ? filterByDateRange(DB.dgs10.data, startDate, endDate) : [];
  const mort30Data = DB.mortgage30us && DB.mortgage30us.available
    ? filterByDateRange(DB.mortgage30us.data, startDate, endDate) : [];

  // Use Fed rate dates as the unified label backbone (daily)
  const labels = fedData.map(r => r.date);

  // Map DGS10 onto daily label axis (null for holidays)
  const dgs10Map = {};
  dgs10Data.forEach(r => { dgs10Map[r.date] = r.value; });
  const dgs10Values = labels.map(d => dgs10Map[d] != null ? dgs10Map[d] : null);

  // Map MORTGAGE30US (weekly) onto daily label axis (null for non-Thursday days)
  const mort30Map = {};
  mort30Data.forEach(r => { mort30Map[r.date] = r.value; });
  const mort30Values = labels.map(d => mort30Map[d] != null ? mort30Map[d] : null);

  // Fed event dates in range
  const evtDates = DB.fed_events.events
    .filter(e => e.date >= startDate && e.date <= endDate)
    .map(e => e.date);

  const datasets = [
    {
      label: CONFIG.labels.DFEDTARU,
      data: fedData.map(r => r.value),
      borderColor: CONFIG.colors.fedRate,
      backgroundColor: "rgba(99,102,241,0.08)",
      borderWidth: 2,
      fill: true,
      tension: 0,
      pointRadius: 0,
      pointHoverRadius: 4,
      yAxisID: "y",
    },
  ];

  if (dgs10Data.length > 0) {
    datasets.push({
      label: CONFIG.labels.DGS10,
      data: dgs10Values,
      borderColor: CONFIG.colors.dgs10,
      backgroundColor: "rgba(13,148,136,0.05)",
      borderWidth: 2,
      fill: false,
      tension: 0,
      pointRadius: 0,
      pointHoverRadius: 4,
      spanGaps: true,
      yAxisID: "y",
    });
  }

  if (mort30Data.length > 0) {
    datasets.push({
      label: CONFIG.labels.MORTGAGE30US,
      data: mort30Values,
      borderColor: CONFIG.colors.mortgage30,
      borderWidth: 2,
      fill: false,
      tension: 0.3,
      pointRadius: 0,
      pointHoverRadius: 4,
      spanGaps: true,   // weekly data has 6 null days between each point
      yAxisID: "y",
    });
  }

  if (chartRates) chartRates.destroy();
  chartRates = new Chart(
    document.getElementById("chartRates"),
    {
      type: "line",
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: true, position: "top" },
          tooltip: {
            callbacks: {
              label: ctx => {
                if (ctx.parsed.y == null) return null;
                return ` ${ctx.dataset.label}: ${ctx.parsed.y.toFixed(2)}%`;
              },
              afterBody: (items) => {
                const date = items[0]?.label;
                const ev   = DB.fed_events.events.find(e => e.date === date);
                if (!ev) return [];
                return [
                  "── Peristiwa FOMC ──",
                  `Perubahan: ${ev.change_bps > 0 ? "+" : ""}${ev.change_bps} bps`,
                  `${ev.rate_before}% \u2192 ${ev.rate_after}%`,
                ];
              }
            }
          }
        },
        scales: {
          x: {
            ticks: {
              maxTicksLimit: 12,
              maxRotation: 30,
              callback: (val, idx) => {
                const d = labels[idx];
                return d ? d.slice(0, 7) : "";
              }
            },
            grid: { color: CONFIG.colors.gridLine }
          },
          y: {
            title: { display: true, text: "% (Suku Bunga)" },
            ticks: { callback: v => v.toFixed(2) + "%" },
            grid: { color: CONFIG.colors.gridLine }
          }
        }
      },
      plugins: [makeEventLinesPlugin(evtDates)]
    }
  );
}

/* ══════════════════════════════════════════════════════════════
   CHART 2: FRED Bank Delinquency (quarterly) — Section A
   All 3 available FRED series + Fed rate overlay on secondary axis.
   ══════════════════════════════════════════════════════════════ */
function renderFredDelinqChart(startDate, endDate) {
  const consumerData = filterByDateRange(DB.fred_delinquency.series.consumer_loans.data, startDate, endDate);
  const mortData     = filterByDateRange(DB.fred_delinquency.series.mortgage.data,       startDate, endDate);
  const ccData       = filterByDateRange(DB.fred_delinquency.series.credit_card.data,    startDate, endDate);

  const labels = consumerData.map(r => r.quarter || r.date);

  const el = document.getElementById("fredLastPeriod");
  if (el) el.textContent = DB.fred_delinquency.series.consumer_loans.last_period || "N/A";

  // Fed rate overlay (decimated to quarterly)
  const fedOverlay = consumerData.map(r => {
    const row = DB.fed_rate.data.find(d => d.date >= r.date);
    return row ? row.value : null;
  });

  // Fed event dates -> quarterly labels
  const evtDates  = DB.fed_events.events.filter(e => e.date >= startDate && e.date <= endDate).map(e => e.date);
  const evtLabels = evtDates.map(evtD => {
    const hit = consumerData.find(r => r.date >= evtD);
    return hit ? (hit.quarter || hit.date) : null;
  }).filter(Boolean);

  const datasets = [
    {
      label: CONFIG.labels.DRCLACBS,
      data: consumerData.map(r => r.value),
      borderColor: CONFIG.colors.consumerLoans,
      backgroundColor: "rgba(13,148,136,0.1)",
      borderWidth: 2,
      fill: false,
      tension: 0.3,
      pointRadius: 3,
      yAxisID: "y",
    },
    {
      label: CONFIG.labels.DRSFRMACBS,
      data: mortData.map(r => r.value),
      borderColor: CONFIG.colors.fredMortgage,
      backgroundColor: "rgba(8,145,178,0.08)",
      borderWidth: 2,
      fill: false,
      tension: 0.3,
      pointRadius: 3,
      yAxisID: "y",
    },
    {
      label: CONFIG.labels.DRCCLACBS,
      data: ccData.map(r => r.value),
      borderColor: CONFIG.colors.creditCard,
      backgroundColor: "rgba(124,58,237,0.08)",
      borderWidth: 2,
      fill: false,
      tension: 0.3,
      pointRadius: 3,
      yAxisID: "y",
    },
    {
      label: CONFIG.labels.DFEDTARU + " (overlay, sumbu kanan)",
      data: fedOverlay,
      borderColor: CONFIG.colors.fedRate,
      borderWidth: 1.5,
      borderDash: [5, 3],
      fill: false,
      tension: 0,
      pointRadius: 0,
      yAxisID: "y2",
    }
  ];

  if (chartFredDelinq) chartFredDelinq.destroy();
  chartFredDelinq = new Chart(
    document.getElementById("chartFredDelinq"),
    {
      type: "line",
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: true, position: "top" },
          tooltip: {
            callbacks: {
              label: ctx => {
                const y = ctx.parsed.y;
                if (y == null) return null;
                return ` ${ctx.dataset.label}: ${y.toFixed(2)}%`;
              }
            }
          }
        },
        scales: {
          x: { ticks: { maxRotation: 30, maxTicksLimit: 14 }, grid: { color: CONFIG.colors.gridLine } },
          y: {
            title:    { display: true, text: "Tingkat Tunggakan FRED (%, \u226530 hari)" },
            position: "left",
            ticks:    { callback: v => v.toFixed(1) + "%" },
            grid:     { color: CONFIG.colors.gridLine }
          },
          y2: {
            title:    { display: true, text: "Target Fed Rate (%)" },
            position: "right",
            ticks:    { callback: v => v.toFixed(2) + "%" },
            grid:     { drawOnChartArea: false }
          }
        }
      },
      plugins: [makeLabelEventLinesPlugin(evtLabels, labels)]
    }
  );
}

/* ══════════════════════════════════════════════════════════════
   CHART 3: NY Fed Household Delinquency — Section B
   Separate chart, separate axes — never merged with FRED data.
   ══════════════════════════════════════════════════════════════ */
function renderNyfedDelinqChart(startDate, endDate) {
  const nyfed = DB.nyfed_household;
  if (!nyfed || !nyfed.available) return;

  // Which series are checked
  const checked = Array.from(document.querySelectorAll(".nyfed-cb:checked")).map(cb => cb.value);

  const rawData = filterByDateRange(nyfed.data, startDate, endDate);
  const labels  = rawData.map(r => r.quarter || r.date);

  const el = document.getElementById("nyfedLastPeriod");
  if (el) el.textContent = nyfed.last_period || "N/A";

  // Map of series key -> display config
  const seriesDef = [
    { key: "all",          label: CONFIG.labels.nyfedAll,   color: CONFIG.colors.nyfedAll },
    { key: "mortgage",     label: CONFIG.labels.nyfedMort,  color: CONFIG.colors.nyfedMortgage },
    { key: "auto",         label: CONFIG.labels.nyfedAuto,  color: CONFIG.colors.nyfedAuto },
    { key: "credit_card",  label: CONFIG.labels.nyfedCC,    color: CONFIG.colors.nyfedCC },
    { key: "student_loan", label: CONFIG.labels.nyfedStu,   color: CONFIG.colors.nyfedStudent },
    { key: "heloc",        label: CONFIG.labels.nyfedHeloc, color: CONFIG.colors.nyfedHeloc },
  ];

  // Fed rate overlay (quarterly alignment)
  const fedOverlay = rawData.map(r => {
    const row = DB.fed_rate.data.find(d => d.date >= r.date);
    return row ? row.value : null;
  });

  // Fed event dates -> quarterly labels (closest quarter on or after)
  const evtDates  = DB.fed_events.events.filter(e => e.date >= startDate && e.date <= endDate).map(e => e.date);
  const evtLabels = evtDates.map(evtD => {
    const hit = rawData.find(r => r.date >= evtD);
    return hit ? (hit.quarter || hit.date) : null;
  }).filter(Boolean);

  const datasets = seriesDef
    .filter(s => checked.includes(s.key))
    .map(s => ({
      label: s.label,
      data: rawData.map(r => r[s.key]),
      borderColor: s.color,
      backgroundColor: s.color.replace(")", ",0.07)").replace("rgb", "rgba"),
      borderWidth: 2,
      fill: false,
      tension: 0.3,
      pointRadius: 3,
      spanGaps: true,
      yAxisID: "y",
    }));

  // Add Fed overlay
  datasets.push({
    label: CONFIG.labels.DFEDTARU + " (overlay, sumbu kanan)",
    data: fedOverlay,
    borderColor: CONFIG.colors.fedRate,
    borderWidth: 1.5,
    borderDash: [5, 3],
    fill: false,
    tension: 0,
    pointRadius: 0,
    yAxisID: "y2",
  });

  if (chartNyfedDelinq) chartNyfedDelinq.destroy();
  chartNyfedDelinq = new Chart(
    document.getElementById("chartNyfedDelinq"),
    {
      type: "line",
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: true, position: "top" },
          tooltip: {
            callbacks: {
              label: ctx => {
                const y = ctx.parsed.y;
                if (y == null) return null;
                return ` ${ctx.dataset.label}: ${y.toFixed(2)}%`;
              }
            }
          }
        },
        scales: {
          x: { ticks: { maxRotation: 30, maxTicksLimit: 14 }, grid: { color: CONFIG.colors.gridLine } },
          y: {
            title:    { display: true, text: "Tunggakan NY Fed (%, \u226590 hari)" },
            position: "left",
            ticks:    { callback: v => v.toFixed(1) + "%" },
            grid:     { color: CONFIG.colors.gridLine }
          },
          y2: {
            title:    { display: true, text: "Target Fed Rate (%)" },
            position: "right",
            ticks:    { callback: v => v.toFixed(2) + "%" },
            grid:     { drawOnChartArea: false }
          }
        }
      },
      plugins: [makeLabelEventLinesPlugin(evtLabels, labels)]
    }
  );
}

/* ══════════════════════════════════════════════════════════════
   CHART 4: Event Window – Cumulative % Change of Bank Stocks
   ══════════════════════════════════════════════════════════════ */
function renderEventWindowChart(eventDate, windowDays) {
  const noteEl = document.getElementById("eventWindowNote");

  if (!eventDate) {
    if (chartEventWindow) chartEventWindow.destroy();
    chartEventWindow = null;
    if (noteEl) {
      noteEl.textContent = "Pilih peristiwa FOMC di panel filter untuk melihat grafik event window.";
      noteEl.classList.remove("hidden");
    }
    return;
  }

  const eq    = DB.equities.tickers;
  const gspcR = eq.GSPC.data;
  const bacR  = eq.BAC.data;
  const cR    = eq.C.data;
  const jpmR  = eq.JPM.data;
  const wfcR  = eq.WFC.data;

  const ref = getWindowIndices(gspcR, eventDate, windowDays);
  if (!ref) {
    if (noteEl) {
      noteEl.textContent = `Tanggal peristiwa ${eventDate} di luar rentang data saham.`;
      noteEl.classList.remove("hidden");
    }
    return;
  }
  if (noteEl) noteEl.classList.add("hidden");

  const { startIdx, endIdx, eventIdx } = ref;
  const ev = DB.fed_events.events.find(e => e.date === eventDate);
  const sign = ev && ev.change_bps > 0 ? "+" : "";
  const evLabel = ev ? `${eventDate} (${sign}${ev.change_bps} bps, ${ev.rate_after}%)` : eventDate;
  const relLabels = buildRelativeLabels(startIdx, endIdx, eventIdx);

  function ts(rows) { return indexedSeries(rows, startIdx, endIdx, eventIdx); }

  const datasets = [
    { label: CONFIG.labels.GSPC, data: ts(gspcR), borderColor: CONFIG.colors.gspc,  borderWidth: 2, fill: false, tension: 0.2, pointRadius: 2 },
    { label: CONFIG.labels.BAC,  data: ts(bacR),  borderColor: CONFIG.colors.bac,   borderWidth: 2, fill: false, tension: 0.2, pointRadius: 2 },
    { label: CONFIG.labels.JPM,  data: ts(jpmR),  borderColor: CONFIG.colors.jpm,   borderWidth: 2, fill: false, tension: 0.2, pointRadius: 2 },
    { label: CONFIG.labels.WFC,  data: ts(wfcR),  borderColor: CONFIG.colors.wfc,   borderWidth: 2, fill: false, tension: 0.2, pointRadius: 2 },
    { label: CONFIG.labels.C,    data: ts(cR),    borderColor: CONFIG.colors.citi,  borderWidth: 2, fill: false, tension: 0.2, pointRadius: 2 },
  ].filter(d => d.data !== null);

  const eventDayPlugin = {
    id: "eventDayLine",
    afterDraw(chart) {
      const { ctx, chartArea, scales } = chart;
      if (!scales.x || !chartArea) return;
      const zeroPosIdx = relLabels.indexOf("0 (Peristiwa)");
      if (zeroPosIdx < 0) return;
      const xPixel = scales.x.getPixelForValue(zeroPosIdx);
      ctx.save();
      ctx.strokeStyle = CONFIG.colors.eventLine;
      ctx.lineWidth   = 2;
      ctx.setLineDash([6, 3]);
      ctx.beginPath();
      ctx.moveTo(xPixel, chartArea.top);
      ctx.lineTo(xPixel, chartArea.bottom);
      ctx.stroke();
      ctx.fillStyle = CONFIG.colors.eventLine;
      ctx.font      = "bold 10px " + CONFIG.fontFamily;
      ctx.textAlign = "left";
      ctx.fillText("FOMC", xPixel + 4, chartArea.top + 14);
      ctx.setLineDash([]);
      ctx.restore();
    }
  };

  if (chartEventWindow) chartEventWindow.destroy();
  chartEventWindow = new Chart(
    document.getElementById("chartEventWindow"),
    {
      type: "line",
      data: { labels: relLabels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          title: {
            display: true,
            text: `Peristiwa FOMC: ${evLabel} \u00b7 Jendela: \u00b1${windowDays} hari perdagangan`,
            font: { size: 11 }, color: "#475569", padding: { bottom: 6 }
          },
          legend: { display: true, position: "top" },
          tooltip: {
            callbacks: {
              label: ctx => {
                const v = ctx.parsed.y;
                if (v == null) return null;
                const pct = (v - 100).toFixed(2);
                return ` ${ctx.dataset.label}: ${v.toFixed(2)} (${pct >= 0 ? "+" : ""}${pct}%)`;
              }
            }
          }
        },
        scales: {
          x: { ticks: { maxRotation: 30 }, grid: { color: CONFIG.colors.gridLine } },
          y: {
            title: { display: true, text: "Indeks (100 = hari peristiwa)" },
            ticks: { callback: v => v.toFixed(1) },
            grid:  { color: CONFIG.colors.gridLine }
          }
        }
      },
      plugins: [eventDayPlugin]
    }
  );
}

/* ══════════════════════════════════════════════════════════════
   TABLE: % change for all FOMC events (or selected one)
   ══════════════════════════════════════════════════════════════ */
function renderEventTable(selectedEventDate, windowDays) {
  const tbody = document.getElementById("eventTableBody");
  tbody.innerHTML = "";
  const events = DB.fed_events.events;
  const eq     = DB.equities.tickers;
  const eventsToShow = selectedEventDate
    ? events.filter(e => e.date === selectedEventDate)
    : events;

  if (eventsToShow.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="text-center py-6 text-slate-400 italic">Tidak ada data.</td></tr>`;
    return;
  }

  eventsToShow.forEach(ev => {
    function computeChange(rows) {
      const ref = getWindowIndices(rows, ev.date, windowDays);
      if (!ref) return null;
      const before = rows[ref.startIdx].close;
      const after  = rows[ref.endIdx].close;
      return before && before !== 0 ? ((after - before) / before) * 100 : null;
    }
    const ch = {
      gspc: computeChange(eq.GSPC.data),
      bac:  computeChange(eq.BAC.data),
      c:    computeChange(eq.C.data),
      jpm:  computeChange(eq.JPM.data),
      wfc:  computeChange(eq.WFC.data),
    };
    const sign  = ev.change_bps > 0 ? "+" : "";
    const badge = ev.change_bps > 0
      ? `<span class="badge-up">NAIK</span>`
      : `<span class="badge-down">TURUN</span>`;
    function cell(val) {
      const { text, cls } = fmtPct(val);
      return `<td class="table-td ${cls}">${text}</td>`;
    }
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td class="table-td font-medium">${ev.date}</td>
      <td class="table-td">${sign}${ev.change_bps} bps (${ev.rate_before}% \u2192 ${ev.rate_after}%)</td>
      <td class="table-td">${badge}</td>
      ${cell(ch.gspc)}${cell(ch.bac)}${cell(ch.c)}${cell(ch.jpm)}${cell(ch.wfc)}
    `;
    tbody.appendChild(tr);
  });

  const noteRow = document.createElement("tr");
  noteRow.innerHTML = `<td colspan="8" class="text-xs text-slate-400 italic px-3 py-2">
    *Perubahan % dihitung dari ${windowDays} hari perdagangan sebelum hingga ${windowDays} hari sesudah tanggal peristiwa.
    Semua hubungan bersifat korelasi. Tidak ada saran investasi.
  </td>`;
  tbody.appendChild(noteRow);
}

/* ══════════════════════════════════════════════════════════════
   INJECT .table-td style (not in Tailwind purge-safe scope)
   ══════════════════════════════════════════════════════════════ */
(function injectTableCellStyle() {
  const s = document.createElement("style");
  s.textContent = `.table-td { padding:0.4rem 0.75rem; border-bottom:1px solid #f1f5f9; font-size:0.8rem; color:#334155; white-space:nowrap; }`;
  document.head.appendChild(s);
})();

/* ══════════════════════════════════════════════════════════════
   READ FILTERS
   ══════════════════════════════════════════════════════════════ */
function readFilters() {
  const start  = document.getElementById("dateStart").value  || CONFIG.defaultDateStart;
  const end    = document.getElementById("dateEnd").value    || CONFIG.defaultDateEnd;
  const event  = document.getElementById("fedEvent").value   || "";
  const winEl  = document.querySelector("input[name='eventWindow']:checked");
  const win    = winEl ? parseInt(winEl.value, 10) : CONFIG.defaultWindow;
  const loan   = document.getElementById("loanType").value   || "consumer_loans";
  return { start, end, event, win, loan };
}

/* ══════════════════════════════════════════════════════════════
   FULL REFRESH
   ══════════════════════════════════════════════════════════════ */
function refresh() {
  const f = readFilters();
  populateKPIs();
  renderRatesChart(f.start, f.end);
  renderFredDelinqChart(f.start, f.end);
  renderNyfedDelinqChart(f.start, f.end);
  renderEventWindowChart(f.event, f.win);
  renderEventTable(f.event, f.win);
}

/* ══════════════════════════════════════════════════════════════
   INITIALISE
   ══════════════════════════════════════════════════════════════ */
async function init() {
  const overlay = document.createElement("div");
  overlay.id = "loadingOverlay";
  overlay.textContent = "Memuat data\u2026";
  document.body.appendChild(overlay);

  try {
    applyChartDefaults();

    const resp = await fetch(CONFIG.dataFile);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} saat memuat ${CONFIG.dataFile}`);
    DB = await resp.json();

    // Set date range from Fed rate data
    document.getElementById("dateStart").value = DB.fed_rate.date_range.start;
    document.getElementById("dateEnd").value   = DB.fed_rate.date_range.end;

    populateFedEventDropdown();

    // Default event selector to the latest FOMC event (most recent in data)
    const fedEventSel = document.getElementById("fedEvent");
    const evts = DB.fed_events.events;
    if (evts && evts.length > 0) {
      fedEventSel.value = evts[evts.length - 1].date;
    }

    // Default event window radio to ±5 trading days
    const radio5 = document.querySelector("input[name='eventWindow'][value='5']");
    if (radio5) radio5.checked = true;

    // Wire up controls
    document.getElementById("applyFilters").addEventListener("click", refresh);
    document.getElementById("loanType").addEventListener("change", () => { populateKPIs(); });

    // NY Fed loan type checkboxes re-render chart B on change
    document.querySelectorAll(".nyfed-cb").forEach(cb => {
      cb.addEventListener("change", () => {
        const f = readFilters();
        renderNyfedDelinqChart(f.start, f.end);
      });
    });

    refresh();

  } catch (err) {
    overlay.innerHTML =
      `<div style="text-align:center;color:#dc2626;padding:2rem">
        <strong>Gagal memuat data</strong><br/>
        <code style="font-size:0.85rem">${err.message}</code><br/><br/>
        Pastikan Anda membuka file melalui VS Code Live Server,<br/>
        dan <code>bank_data.json</code> ada di folder yang sama dengan <code>index.html</code>.
      </div>`;
    return;
  }

  document.body.removeChild(overlay);
}

document.addEventListener("DOMContentLoaded", init);
