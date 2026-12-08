"""Quant Research service against a temporary Historify database."""

from __future__ import annotations

import json
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import pytest

from database import historify_db
from services import quant_research_service as service

IST = ZoneInfo("Asia/Kolkata")
TODAY = date(2026, 3, 6)


def _sessions(n: int) -> list[date]:
    days: list[date] = []
    day = TODAY
    while len(days) < n:
        if day.weekday() < 5:
            days.append(day)
        day -= timedelta(days=1)
    return days[::-1]


def _daily(closes: np.ndarray, days: list[date], stamp: time = time.min) -> pd.DataFrame:
    stamps = [int(datetime.combine(d, stamp, IST).timestamp()) for d in days]
    return pd.DataFrame(
        {
            "timestamp": np.array(stamps, dtype="int64"),
            "open": closes,
            "high": closes * 1.005,
            "low": closes * 0.995,
            "close": closes,
            "volume": np.full(len(days), 1000, dtype="int64"),
        }
    )


@pytest.fixture
def history(monkeypatch, tmp_path):
    monkeypatch.setattr(historify_db, "HISTORIFY_DB_PATH", str(tmp_path / "historify.duckdb"))
    monkeypatch.setattr(service, "today_ist", lambda: TODAY)
    monkeypatch.setattr(service, "get_holidays_by_year", lambda year: [])
    service._BARS_CACHE.clear()
    service._INTRADAY_CACHE.clear()
    service._INVENTORY_CACHE.clear()
    historify_db.init_database()
    rng = np.random.default_rng(11)
    days = _sessions(600)
    market = rng.normal(0.0003, 0.01, size=len(days))
    nifty = 20000 * np.cumprod(1 + market)
    bank = 45000 * np.cumprod(1 + 1.3 * market + rng.normal(0, 0.004, size=len(days)))
    gold = 60000 * np.cumprod(1 + rng.normal(0.0002, 0.008, size=len(days)))
    historify_db.upsert_market_data(_daily(nifty, days), "NIFTY", "NSE_INDEX", "D")
    # A broker that stamps at the session open; the sessions must still line up.
    historify_db.upsert_market_data(_daily(bank, days, time(9, 15)), "BANKNIFTY", "NSE_INDEX", "D")
    historify_db.upsert_market_data(_daily(gold[:-50], days[:-50]), "GOLDBEES", "NSE", "D")
    yield days


NIFTY = {"symbol": "NIFTY", "exchange": "NSE_INDEX"}
BANK = {"symbol": "BANKNIFTY", "exchange": "NSE_INDEX"}
GOLD = {"symbol": "GOLDBEES", "exchange": "NSE"}


def test_inventory_lists_what_historify_holds(history):
    ok, response, status = service.get_inventory()
    assert ok and status == 200
    summary = response["data"]["summary"]
    assert summary["instruments"] == 3
    assert summary["intervals"] == ["D"]
    assert summary["asset_classes"] == ["Equity", "Index"]


def test_inventory_is_valid_json_when_symbols_have_no_metadata(history):
    # Symbols downloaded before their master contract was loaded have no
    # metadata row, and the catalog join reads their tick size as NaN.
    ok, response, _ = service.get_inventory()
    assert ok
    json.dumps(response, allow_nan=False)
    nifty = next(r for r in response["data"]["datasets"] if r["symbol"] == "NIFTY")
    assert nifty["tick_size"] is None
    assert nifty["lot_size"] is None
    assert nifty["name"] is None


def test_inventory_lists_a_dataset_whose_candle_count_was_never_recorded(history):
    with historify_db.get_connection() as conn:
        conn.execute(
            "INSERT INTO data_catalog (id, symbol, exchange, interval, record_count)"
            " VALUES (999, 'SBIN', 'NSE', '1m', NULL)"
        )
    ok, response, _ = service.get_inventory()
    assert ok
    json.dumps(response, allow_nan=False)
    sbin = next(r for r in response["data"]["datasets"] if r["symbol"] == "SBIN")
    assert sbin["records"] == 0
    assert sbin["first"] is None


def test_quality_report_counts_missing_sessions(history):
    ok, response, _ = service.get_quality({**NIFTY, "interval": "D"})
    assert ok
    report = response["data"]
    assert report["records"] == 600
    assert report["calendar_checked"] is True
    assert report["missing_sessions"] == 0


def test_quality_for_a_dataset_historify_lacks_is_refused(history):
    ok, response, status = service.get_quality({**NIFTY, "interval": "1m"})
    assert not ok and status == 404
    assert "no 1m candles" in response["message"]


def test_profile_of_one_year(history):
    ok, response, _ = service.get_profile({**NIFTY, "period": {"preset": "1y"}, "risk_free": 6.5})
    assert ok
    data = response["data"]
    assert 240 <= data["coverage"]["sessions"] <= 262
    assert data["performance"]["risk_free"] == pytest.approx(0.065)
    assert data["meta"]["source"] == "Historify"


def test_profile_refuses_a_symbol_historify_lacks(history):
    ok, response, status = service.get_profile({"symbol": "SBIN", "exchange": "NSE"})
    assert not ok and status == 404
    assert "Historify page" in response["message"]


def test_profile_refuses_a_risk_free_rate_out_of_range(history):
    ok, response, status = service.get_profile({**NIFTY, "risk_free": 90})
    assert not ok and status == 400
    assert "between 0 and 25" in response["message"]


def test_compare_starts_every_line_on_the_common_session(history):
    ok, response, _ = service.get_compare(
        {"instruments": [BANK, GOLD], "benchmark": NIFTY, "period": {"preset": "all"}}
    )
    assert ok
    data = response["data"]
    starts = {line["dates"][0] for line in data["chart"]["lines"].values()}
    assert starts == {data["chart"]["start"]}
    bank = next(row for row in data["rows"] if row["symbol"] == "BANKNIFTY")
    assert bank["beta"] == pytest.approx(1.3, abs=0.1)
    assert bank["benchmark_sessions"] == 600


def test_correlation_matrix_reports_paired_counts(history):
    ok, response, _ = service.get_correlation(
        {"instruments": [NIFTY, BANK, GOLD], "period": {"preset": "all"}, "method": "pearson"}
    )
    assert ok
    matrix = response["data"]["matrix"]
    assert matrix["labels"] == ["NIFTY:NSE_INDEX", "BANKNIFTY:NSE_INDEX", "GOLDBEES:NSE"]
    assert matrix["n"][0][1] == 599
    assert matrix["n"][0][2] == 549
    assert matrix["r"][0][1] > 0.9
    assert abs(matrix["r"][0][2]) < 0.2


def test_weekly_correlation_uses_weekly_returns(history):
    ok, response, _ = service.get_correlation(
        {"instruments": [NIFTY, BANK], "period": {"preset": "all"}, "timeframe": "W"}
    )
    assert ok
    assert 110 <= response["data"]["matrix"]["n"][0][1] <= 125


def test_intraday_correlation_over_more_than_two_years_is_refused(history):
    ok, response, status = service.get_correlation(
        {"instruments": [NIFTY, BANK], "period": {"preset": "5y"}, "timeframe": "5m"}
    )
    assert not ok and status == 400
    assert "two years" in response["message"]


def test_one_symbol_is_not_a_matrix(history):
    ok, response, status = service.get_correlation({"instruments": [NIFTY, NIFTY]})
    assert not ok and status == 400
    assert "different symbols" in response["message"]


def test_pair_analysis_reports_beta_rolling_and_lead_lag(history):
    ok, response, _ = service.get_pair(
        {"a": BANK, "b": NIFTY, "period": {"preset": "all"}, "window": 20, "max_lag": 3}
    )
    assert ok
    data = response["data"]
    assert data["observations"] == 599
    assert data["regression"]["beta"] == pytest.approx(1.3, abs=0.1)
    assert len(data["rolling"]["values"]) == 599 - 19
    lags = {row["lag"]: row for row in data["lead_lag"]}
    assert set(lags) == {-3, -2, -1, 0, 1, 2, 3}
    assert lags[0]["r"] > 0.9
    assert data["rolling"]["summary"]["current_regime"] == "Strong positive"


def test_pair_refuses_a_window_longer_than_the_history(history):
    ok, response, status = service.get_pair(
        {
            "a": BANK,
            "b": NIFTY,
            "period": {"preset": "custom", "start": "2026-02-01", "end": "2026-03-06"},
            "window": 200,
        }
    )
    assert not ok and status == 400
    assert "rolling window" in response["message"]


def test_custom_dates_in_the_wrong_order_are_refused(history):
    ok, response, _ = service.get_profile(
        {**NIFTY, "period": {"preset": "custom", "start": "2026-03-01", "end": "2026-01-01"}}
    )
    assert not ok
    assert "before the end date" in response["message"]


def _minutes(closes: np.ndarray, days: list[date]) -> pd.DataFrame:
    stamps = [
        int(datetime.combine(d, time(9, 15), IST).timestamp()) + 60 * m
        for d in days
        for m in range(375)
    ]
    return pd.DataFrame(
        {
            "timestamp": np.array(stamps, dtype="int64"),
            "open": closes,
            "high": closes * 1.0005,
            "low": closes * 0.9995,
            "close": closes,
            "volume": np.full(len(stamps), 10, dtype="int64"),
        }
    )


@pytest.fixture
def minutes(history):
    rng = np.random.default_rng(5)
    days = history[-30:]
    moves = rng.normal(0, 0.0005, size=30 * 375)
    nifty = 22000 * np.cumprod(1 + moves)
    bank = 48000 * np.cumprod(1 + 1.2 * moves + rng.normal(0, 0.0002, size=moves.size))
    historify_db.upsert_market_data(_minutes(nifty, days), "NIFTY", "NSE_INDEX", "1m")
    historify_db.upsert_market_data(_minutes(bank, days), "BANKNIFTY", "NSE_INDEX", "1m")
    return days


def test_intraday_pair_returns_stay_inside_each_session(minutes):
    ok, response, _ = service.get_pair(
        {
            "a": BANK,
            "b": NIFTY,
            "period": {"preset": "1y"},
            "timeframe": "5m",
            "window": 30,
            "max_lag": 2,
        }
    )
    assert ok, response
    data = response["data"]
    # 75 five-minute bars a session give 74 returns; none spans the night.
    assert data["observations"] == 30 * 74
    assert data["regression"]["beta"] == pytest.approx(1.2, abs=0.1)
    lags = {row["lag"]: row for row in data["lead_lag"]}
    assert lags[1]["n"] == 30 * 73


def test_intraday_quality_counts_full_sessions(minutes):
    ok, response, _ = service.get_quality({**NIFTY, "interval": "1m"})
    assert ok
    report = response["data"]
    assert report["off_session_candles"] == 0
    assert report["sessions_below_90pct"] == 0
    assert report["sessions"] == 30
