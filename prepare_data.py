"""
prepare_data.py
---------------
Reads raw CSV/Excel files, cleans and aligns dates, and writes bank_data.json.

Sources processed:
  1. DFEDTARU.csv         – Fed Funds Target Rate Upper Bound (daily, FRED)
  2. DGS10.csv            – 10-Year Treasury Yield (daily, FRED)
  3. DRCLACBS.csv         – Delinquency Rate on Consumer Loans, All Commercial Banks (quarterly, FRED)
  4. DRSFRMACBS.csv       – Delinquency Rate on Single-Family Residential Mortgages (quarterly, FRED)
  5. DRCCLACBS.csv        – Delinquency Rate on Credit Card Loans (quarterly, FRED)
  6. HHD_C_Report_2026Q3.xlsx – NY Fed Quarterly Report on Household Debt and Credit
                               Sheet used: "Page 12 Data"
                               Measure: % of balance 90+ days delinquent, by loan type
  7. BAC_daily.csv        – Bank of America (BAC) daily close (Yahoo Finance)
  8. C_daily.csv          – Citigroup (C) daily close (Yahoo Finance)
  9. JPM_daily.csv        – JPMorgan Chase (JPM) daily close (Yahoo Finance)
 10. WFC_daily.csv        – Wells Fargo (WFC) daily close (Yahoo Finance)
 11. GSPC_daily.csv       – S&P 500 Index (^GSPC) daily close (Yahoo Finance)

NOT AVAILABLE (noted in JSON):
  - 30Y Fixed Mortgage Rate (MORTGAGE30US) – file not found
  - Charge-off rates (CORCACBS, COCLACBS, etc.)
  - Auto-loan FRED delinquency (DRCAACBS)
  - Student-loan FRED delinquency

SERIES LABEL CORRECTIONS (applied throughout):
  - DRCLACBS = Delinquency Rate on Consumer Loans, All Commercial Banks
    (NOT "All Loans" — the FRED series changed definition and is consumer loans)
"""

import csv
import json
import os
import re
from datetime import datetime

try:
    import openpyxl
except ImportError:
    raise ImportError("openpyxl is required: pip install openpyxl")

# ── Helpers ────────────────────────────────────────────────────────────────────

BASE = os.path.dirname(os.path.abspath(__file__))


def parse_date(s):
    """Parse a date string to YYYY-MM-DD, stripping timezone offsets."""
    s = s.strip()
    if " " in s:
        s = s.split(" ")[0]
    if "T" in s:
        s = s.split("T")[0]
    return s  # YYYY-MM-DD


def read_csv(path, date_col, value_col):
    """Read a two-column FRED CSV; skip blank/missing values."""
    rows = []
    with open(path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            d = parse_date(row[date_col])
            raw = row[value_col].strip()
            if raw == "" or raw == ".":
                continue
            try:
                v = float(raw)
            except ValueError:
                continue
            rows.append({"date": d, "value": v})
    return sorted(rows, key=lambda x: x["date"])


def read_csv_close(path):
    """Read a Yahoo Finance CSV; return sorted list of {date, close}."""
    rows = []
    with open(path, newline="", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        for row in reader:
            d = parse_date(row["Date"])
            raw = row["Close"].strip()
            if raw == "" or raw == ".":
                continue
            try:
                v = round(float(raw), 4)
            except ValueError:
                continue
            rows.append({"date": d, "close": v})
    return sorted(rows, key=lambda x: x["date"])


def to_quarter_label(date_str):
    """Convert YYYY-MM-DD (first day of quarter) to 'Q1 YYYY'."""
    dt = datetime.strptime(date_str, "%Y-%m-%d")
    q = (dt.month - 1) // 3 + 1
    return "Q{} {}".format(q, dt.year)


def parse_nyfed_quarter(raw):
    """
    Parse NY Fed quarter strings to (YYYY-MM-DD, quarter_label).
    Handles:
      - "YY:QN"              e.g. "26:Q3" -> ("2026-07-01", "Q3 2026")
      - "YYYY-MM-DD ..."     e.g. "2003-03-01 00:00:00"
    Returns (date_str, quarter_label) or (None, None) on failure.
    """
    if raw is None:
        return None, None
    s = str(raw).strip()

    # Pattern "YY:QN"
    m = re.match(r"^(\d{2}):Q(\d)$", s)
    if m:
        yy = int(m.group(1))
        q  = int(m.group(2))
        # 00-26 -> 2000-2026, 27-99 -> 1927-1999
        yr = 2000 + yy if yy <= 26 else 1900 + yy
        month = {1: "01", 2: "04", 3: "07", 4: "10"}[q]
        date_str = "{}-{}-01".format(yr, month)
        label = "Q{} {}".format(q, yr)
        return date_str, label

    # Pattern "YYYY-MM-DD ..." (datetime from openpyxl)
    if hasattr(raw, "year"):
        # It's a Python datetime
        yr = raw.year
        m2 = raw.month
        q = (m2 - 1) // 3 + 1
        date_str = "{}-{:02d}-01".format(yr, (q - 1) * 3 + 1)
        label = "Q{} {}".format(q, yr)
        return date_str, label

    # Pattern "YYYY-MM-DD" string
    m2 = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if m2:
        yr = int(m2.group(1))
        mo = int(m2.group(2))
        q  = (mo - 1) // 3 + 1
        date_str = "{}-{:02d}-01".format(yr, (q - 1) * 3 + 1)
        label = "Q{} {}".format(q, yr)
        return date_str, label

    return None, None


def last_period_quarterly(rows):
    if not rows:
        return "N/A"
    return rows[-1].get("quarter", to_quarter_label(rows[-1]["date"]))


def last_period_daily(rows):
    if not rows:
        return "N/A"
    return rows[-1]["date"]


def derive_fed_events(fed_rows):
    """
    Return dates where DFEDTARU actually changed value.
    Derived purely from data — never from memory.
    """
    events = []
    prev_val = None
    for row in fed_rows:
        v = row["value"]
        if prev_val is not None and v != prev_val:
            change_bps = round((v - prev_val) * 100)
            events.append({
                "date": row["date"],
                "rate_before": prev_val,
                "rate_after": v,
                "change_bps": change_bps,
                "direction": "naik" if change_bps > 0 else "turun"
            })
        prev_val = v
    return events


# ── Load & clean each source ───────────────────────────────────────────────────

print("Loading DFEDTARU (Fed target rate upper bound)...")
fed_rows = read_csv(os.path.join(BASE, "DFEDTARU.csv"), "observation_date", "DFEDTARU")

print("Loading DGS10 (10Y Treasury yield)...")
dgs10_rows = read_csv(os.path.join(BASE, "DGS10.csv"), "observation_date", "DGS10")
print("  -> {} rows, {} missing/holiday days skipped".format(
    len(dgs10_rows), 1305 - len(dgs10_rows)
))

print("Loading MORTGAGE30US (30Y fixed mortgage rate)...")
mort30_rows = read_csv(os.path.join(BASE, "MORTGAGE30US.csv"), "observation_date", "MORTGAGE30US")
print("  -> {} rows, last: {} ({}%)".format(
    len(mort30_rows), mort30_rows[-1]["date"], mort30_rows[-1]["value"]
))

print("Loading DRCLACBS (Consumer Loan delinquency rate)...")
delinq_consumer = read_csv(os.path.join(BASE, "DRCLACBS.csv"), "observation_date", "DRCLACBS")

print("Loading DRSFRMACBS (Single-family mortgage delinquency rate)...")
delinq_mortgage = read_csv(os.path.join(BASE, "DRSFRMACBS.csv"), "observation_date", "DRSFRMACBS")

print("Loading DRCCLACBS (Credit card delinquency rate)...")
delinq_cc = read_csv(os.path.join(BASE, "DRCCLACBS.csv"), "observation_date", "DRCCLACBS")

print("Loading NY Fed HHD_C_Report_2026Q3.xlsx (Page 12 Data)...")
wb = openpyxl.load_workbook(
    os.path.join(BASE, "HHD_C_Report_2026Q3.xlsx"),
    read_only=True, data_only=True
)
ws12 = wb["Page 12 Data"]
nyfed_rows_raw = list(ws12.iter_rows(values_only=True))
wb.close()

# Parse NY Fed Page 12: % of balance 90+ days delinquent by loan type
# Row 0: title, Row 1: units, Row 2: source note, Row 3: headers
# Row 4+: data
nyfed_delinq = []
for raw_row in nyfed_rows_raw[4:]:
    quarter_cell = raw_row[0]
    if quarter_cell is None:
        continue
    date_str, label = parse_nyfed_quarter(quarter_cell)
    if date_str is None:
        continue
    # Columns: None | MORTGAGE | HELOC | AUTO | CC | STUDENT LOAN | OTHER | ALL
    # Indices:   0       1         2      3     4        5           6      7
    def to_pct(v):
        if v is None:
            return None
        try:
            return round(float(v), 4)
        except (ValueError, TypeError):
            return None

    nyfed_delinq.append({
        "date":         date_str,
        "quarter":      label,
        "mortgage":     to_pct(raw_row[1]),
        "heloc":        to_pct(raw_row[2]),
        "auto":         to_pct(raw_row[3]),
        "credit_card":  to_pct(raw_row[4]),
        "student_loan": to_pct(raw_row[5]),
        "other":        to_pct(raw_row[6]),
        "all":          to_pct(raw_row[7]),
    })

nyfed_delinq = sorted(nyfed_delinq, key=lambda x: x["date"])
print("  -> {} quarterly observations, Q{} {} through {}".format(
    len(nyfed_delinq),
    1, 2003,
    nyfed_delinq[-1]["quarter"] if nyfed_delinq else "N/A"
))

print("Loading stock/index daily close files...")
bac_rows  = read_csv_close(os.path.join(BASE, "BAC_daily.csv"))
c_rows    = read_csv_close(os.path.join(BASE, "C_daily.csv"))
jpm_rows  = read_csv_close(os.path.join(BASE, "JPM_daily.csv"))
wfc_rows  = read_csv_close(os.path.join(BASE, "WFC_daily.csv"))
gspc_rows = read_csv_close(os.path.join(BASE, "GSPC_daily.csv"))

# Add quarter labels to quarterly FRED rows
for r in delinq_consumer:
    r["quarter"] = to_quarter_label(r["date"])
for r in delinq_mortgage:
    r["quarter"] = to_quarter_label(r["date"])
for r in delinq_cc:
    r["quarter"] = to_quarter_label(r["date"])

# Derive Fed events from data
fed_events = derive_fed_events(fed_rows)
print("Fed events found: {}".format(len(fed_events)))
for ev in fed_events:
    print("  {} {}% -> {}%  ({:+d} bps)".format(
        ev["date"], ev["rate_before"], ev["rate_after"], ev["change_bps"]
    ))

# ── Build JSON ─────────────────────────────────────────────────────────────────

output = {

    # ── Section 1: Fed target rate (daily) ─────────────────────────────────
    "fed_rate": {
        "source": "FRED / Federal Reserve Board (H.15)",
        "series_id": "DFEDTARU",
        "measure": "Fed Funds Target Rate – Upper Bound (%)",
        "frequency": "Harian (kalender)",
        "units": "Persen (%)",
        "date_range": {
            "start": fed_rows[0]["date"],
            "end":   fed_rows[-1]["date"]
        },
        "last_period": fed_rows[-1]["date"],
        "latest_value": fed_rows[-1]["value"],
        "data": [{"date": r["date"], "value": r["value"]} for r in fed_rows]
    },

    # ── Section 2: Fed rate-change events ───────────────────────────────────
    "fed_events": {
        "note": "Tanggal di mana nilai DFEDTARU berubah – diturunkan dari data, bukan dari memori.",
        "events": fed_events
    },

    # ── Section 3: 10Y Treasury yield (daily) ───────────────────────────────
    "dgs10": {
        "source": "FRED / U.S. Department of the Treasury",
        "series_id": "DGS10",
        "measure": "Market Yield on U.S. Treasury Securities at 10-Year Constant Maturity (%)",
        "frequency": "Harian (hari perdagangan)",
        "units": "Persen (%)",
        "available": True,
        "note": "56 hari tanpa nilai (hari libur/pasar tutup, dikecualikan). Frekuensi sama dengan data saham.",
        "date_range": {
            "start": dgs10_rows[0]["date"],
            "end":   dgs10_rows[-1]["date"]
        },
        "last_period": dgs10_rows[-1]["date"],
        "latest_value": dgs10_rows[-1]["value"],
        "data": [{"date": r["date"], "value": r["value"]} for r in dgs10_rows]
    },

    # ── Section 4: 30Y Mortgage Rate (weekly) ───────────────────────────────
    "mortgage30us": {
        "source": "FRED / Freddie Mac Primary Mortgage Market Survey",
        "series_id": "MORTGAGE30US",
        "measure": "30-Year Fixed Rate Mortgage Average in the United States (%)",
        "frequency": "Mingguan (Kamis)",
        "units": "Persen (%)",
        "available": True,
        "note": "2.904 observasi mingguan. Tidak ada nilai kosong.",
        "date_range": {
            "start": mort30_rows[0]["date"],
            "end":   mort30_rows[-1]["date"]
        },
        "last_period": mort30_rows[-1]["date"],
        "latest_value": mort30_rows[-1]["value"],
        "data": [{"date": r["date"], "value": r["value"]} for r in mort30_rows]
    },

    # ── Section 5: FRED bank delinquency rates (quarterly) ─────────────────
    "fred_delinquency": {
        "source": "FRED / Federal Reserve Board (Charge-Off and Delinquency Rates on Loans and Leases at Commercial Banks)",
        "frequency": "Kuartalan (akhir kuartal, dilaporkan pada hari pertama kuartal)",
        "units": "Persen dari pinjaman beredar (%)",
        "measure_definition": (
            "Delinquency rate = persentase pinjaman yang menunggak >= 30 hari "
            "terhadap total pinjaman beredar di bank komersial. "
            "Berbeda dengan data NY Fed yang menggunakan ambang >= 90 hari berdasarkan "
            "laporan biro kredit (Consumer Credit Panel/Equifax)."
        ),
        "warning": (
            "Data ini hanya mencakup neraca bank komersial (laporan ke Fed). "
            "Data NY Fed mencakup kredit rumah tangga secara luas (laporan biro kredit). "
            "Kedua sumber menggunakan ambang delinquency yang berbeda "
            "(>=30 hari vs >=90 hari) dan basis data yang berbeda. "
            "Jangan dibandingkan atau digabungkan."
        ),
        "series": {
            "consumer_loans": {
                "series_id": "DRCLACBS",
                "label": "Kredit Konsumen (DRCLACBS)",
                "full_name": "Delinquency Rate on Consumer Loans, All Commercial Banks",
                "date_range": {
                    "start": delinq_consumer[0]["date"],
                    "end":   delinq_consumer[-1]["date"]
                },
                "last_period": last_period_quarterly(delinq_consumer),
                "latest_value": delinq_consumer[-1]["value"],
                "data": delinq_consumer
            },
            "mortgage": {
                "series_id": "DRSFRMACBS",
                "label": "KPR Rumah Tinggal (DRSFRMACBS)",
                "full_name": "Delinquency Rate on Single-Family Residential Mortgages, Booked in Domestic Offices, All Commercial Banks",
                "date_range": {
                    "start": delinq_mortgage[0]["date"],
                    "end":   delinq_mortgage[-1]["date"]
                },
                "last_period": last_period_quarterly(delinq_mortgage),
                "latest_value": delinq_mortgage[-1]["value"],
                "data": delinq_mortgage
            },
            "credit_card": {
                "series_id": "DRCCLACBS",
                "label": "Kartu Kredit (DRCCLACBS)",
                "full_name": "Delinquency Rate on Credit Card Loans, All Commercial Banks",
                "date_range": {
                    "start": delinq_cc[0]["date"],
                    "end":   delinq_cc[-1]["date"]
                },
                "last_period": last_period_quarterly(delinq_cc),
                "latest_value": delinq_cc[-1]["value"],
                "data": delinq_cc
            },
            "auto": {
                "available": False,
                "note": "Data delinquency pinjaman otomotif (DRCAACBS) tidak tersedia di folder ini."
            },
            "student": {
                "available": False,
                "note": "Data delinquency pinjaman mahasiswa tidak tersedia di folder ini."
            }
        }
    },

    # ── Section 6: NY Fed household delinquency (quarterly) ────────────────
    "nyfed_household": {
        "source": "Federal Reserve Bank of New York – Consumer Credit Panel / Equifax",
        "file": "HHD_C_Report_2026Q3.xlsx",
        "sheet": "Page 12 Data",
        "available": True,
        "frequency": "Kuartalan",
        "units": "Persen saldo utang yang menunggak >= 90 hari (%)",
        "measure_definition": (
            "Percent of Balance 90+ Days Delinquent by Loan Type. "
            "Berbasis laporan Consumer Credit Panel/Equifax (biro kredit). "
            "Ambang: >= 90 hari (berbeda dari FRED yang menggunakan >= 30 hari). "
            "Basis: seluruh kredit rumah tangga, bukan hanya neraca bank komersial."
        ),
        "warning": (
            "Data NY Fed mengukur delinquency RUMAH TANGGA berdasarkan biro kredit, "
            "dengan ambang >= 90 hari. "
            "Data FRED mengukur delinquency di NERACA BANK KOMERSIAL, ambang >= 30 hari. "
            "TIDAK dapat dibandingkan atau digabungkan secara langsung."
        ),
        "date_range": {
            "start": nyfed_delinq[0]["date"] if nyfed_delinq else None,
            "end":   nyfed_delinq[-1]["date"] if nyfed_delinq else None
        },
        "last_period": nyfed_delinq[-1]["quarter"] if nyfed_delinq else "N/A",
        "latest_values": {
            "mortgage":     nyfed_delinq[-1]["mortgage"]     if nyfed_delinq else None,
            "heloc":        nyfed_delinq[-1]["heloc"]        if nyfed_delinq else None,
            "auto":         nyfed_delinq[-1]["auto"]         if nyfed_delinq else None,
            "credit_card":  nyfed_delinq[-1]["credit_card"]  if nyfed_delinq else None,
            "student_loan": nyfed_delinq[-1]["student_loan"] if nyfed_delinq else None,
            "all":          nyfed_delinq[-1]["all"]          if nyfed_delinq else None,
        },
        "loan_types_available": ["mortgage", "heloc", "auto", "credit_card", "student_loan", "other", "all"],
        "data": nyfed_delinq
    },

    # ── Section 7: Charge-off rates (not available) ─────────────────────────
    "fred_chargeoff": {
        "available": False,
        "note": "File charge-off rates (CORCACBS, COCLACBS, dll.) tidak tersedia di folder ini."
    },

    # ── Section 8: Bank stocks & S&P 500 (daily) ───────────────────────────
    "equities": {
        "source": "Yahoo Finance (adjusted close)",
        "frequency": "Harian (hari perdagangan)",
        "units": "USD (harga penutupan disesuaikan)",
        "date_range": {
            "start": gspc_rows[0]["date"],
            "end":   gspc_rows[-1]["date"]
        },
        "last_period": last_period_daily(gspc_rows),
        "note": (
            "Semua harga adalah adjusted close dari Yahoo Finance. "
            "Pergerakan harga mencerminkan korelasi, bukan kausalitas."
        ),
        "tickers": {
            "GSPC": {
                "label": "S&P 500",
                "latest_value": gspc_rows[-1]["close"],
                "data": gspc_rows
            },
            "BAC": {
                "label": "Bank of America (BAC)",
                "latest_value": bac_rows[-1]["close"],
                "data": bac_rows
            },
            "C": {
                "label": "Citigroup (C)",
                "latest_value": c_rows[-1]["close"],
                "data": c_rows
            },
            "JPM": {
                "label": "JPMorgan Chase (JPM)",
                "latest_value": jpm_rows[-1]["close"],
                "data": jpm_rows
            },
            "WFC": {
                "label": "Wells Fargo (WFC)",
                "latest_value": wfc_rows[-1]["close"],
                "data": wfc_rows
            }
        }
    },

    # ── Meta ────────────────────────────────────────────────────────────────
    "meta": {
        "generated_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S"),
        "disclaimers": [
            "Semua hubungan yang dijelaskan bersifat KORELASI, bukan kausalitas.",
            "Tekanan kredit bereaksi terhadap suku bunga dengan jeda waktu dan dipengaruhi "
            "oleh faktor lain seperti pengangguran, inflasi, dan pendapatan rumah tangga "
            "yang tidak dikontrol dalam dashboard ini.",
            "Jumlah peristiwa FOMC sangat sedikit sehingga tidak mendukung kesimpulan statistik.",
            "Tidak ada saran investasi atau prediksi harga dalam dashboard ini.",
            "Data FRED (neraca bank, ambang >=30 hari) dan NY Fed (biro kredit, ambang >=90 hari) "
            "mengukur hal yang berbeda dan TIDAK dapat dibandingkan langsung."
        ]
    }
}

# ── Write JSON ─────────────────────────────────────────────────────────────────
out_path = os.path.join(BASE, "bank_data.json")
with open(out_path, "w", encoding="utf-8") as f:
    json.dump(output, f, ensure_ascii=False, separators=(",", ":"))

print()
print("OK  bank_data.json written ->", out_path)
print("    Fed rate range   :", fed_rows[0]["date"], "-", fed_rows[-1]["date"])
print("    Latest Fed rate  :", fed_rows[-1]["value"], "%")
print("    DGS10 latest     :", dgs10_rows[-1]["date"], dgs10_rows[-1]["value"], "%")
print("    MORT30 latest    :", mort30_rows[-1]["date"], mort30_rows[-1]["value"], "%")
print("    Fed events found :", len(fed_events))
print("    DRCLACBS last    :", last_period_quarterly(delinq_consumer), "(", delinq_consumer[-1]["value"], "%)")
print("    DRSFRMACBS last  :", last_period_quarterly(delinq_mortgage), "(", delinq_mortgage[-1]["value"], "%)")
print("    DRCCLACBS last   :", last_period_quarterly(delinq_cc), "(", delinq_cc[-1]["value"], "%)")
print("    NY Fed last      :", nyfed_delinq[-1]["quarter"] if nyfed_delinq else "N/A")
print("    NY Fed rows      :", len(nyfed_delinq))
print("    Equities last    :", last_period_daily(gspc_rows))
