"""Quant Research statistics against small examples worked by hand."""

from __future__ import annotations

import math
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import pytest

from services.quant_research import relations, single
from services.quant_research.data import (
    aligned_returns,
    clean_bars,
    epoch_bounds,
    ist_dates,
    resample_closes,
    returns,
)

IST = ZoneInfo("Asia/Kolkata")
UTC = ZoneInfo("UTC")


def _days(n: int, start: str = "2025-01-01") -> pd.DatetimeIndex:
    return pd.bdate_range(start, periods=n)


# Data ------------------------------------------------------------------------


def test_every_daily_stamping_convention_lands_on_the_same_session():
    day = date(2025, 3, 7)
    stamps = pd.Series(
        [
            int(datetime.combine(day, time.min, IST).timestamp()),
            int(datetime.combine(day, time.min, UTC).timestamp()),
            int(datetime.combine(day, time(9, 15), IST).timestamp()),
        ]
    )
    assert {d.date() for d in ist_dates(stamps)} == {day}


def test_epoch_bounds_cover_a_midnight_ist_stamp_on_the_first_day():
    first, last = epoch_bounds(date(2025, 3, 7), date(2025, 3, 10))
    stamp = int(datetime.combine(date(2025, 3, 7), time.min, IST).timestamp())
    assert first <= stamp <= last


def test_impossible_candles_are_removed_and_counted():
    frame = pd.DataFrame(
        {
            "open": [100.0, 100.0, 0.0, 100.0, np.nan, 101.0],
            "high": [101.0, 99.0, 1.0, 105.0, 1.0, 102.0],
            "low": [99.0, 100.0, 0.0, 101.0, 1.0, 100.0],
            "close": [100.5, 99.5, 1.0, 104.0, 1.0, 101.5],
            "volume": [1, 1, 1, 1, 1, 1],
        },
        index=pd.DatetimeIndex(
            ["2025-01-01", "2025-01-02", "2025-01-03", "2025-01-06", "2025-01-07", "2025-01-01"]
        ),
    )
    cleaned, removed = clean_bars(frame)
    assert removed == {
        "missing_price": 1,
        "non_positive_price": 1,
        "outside_range": 2,
        "duplicate_session": 1,
    }
    assert list(cleaned["close"]) == [101.5]


def test_intraday_returns_never_span_the_overnight_gap():
    index = pd.DatetimeIndex(
        ["2025-01-01 15:28", "2025-01-01 15:29", "2025-01-02 09:15", "2025-01-02 09:16"]
    )
    close = pd.Series([100.0, 101.0, 110.0, 111.0], index=index)
    moves = returns(close, "simple", intraday=True)
    assert list(moves.index) == [index[1], index[3]]
    assert moves.iloc[0] == pytest.approx(0.01)


def test_a_session_one_instrument_lacks_is_skipped_by_both():
    index = _days(4)
    a = pd.Series([100.0, 101.0, 102.0, 103.0], index=index)
    b = pd.Series([50.0, 55.0, 60.5], index=index[[0, 2, 3]])
    moves = aligned_returns({"a": a, "b": b}, "simple", intraday=False)
    # Both returns run from the 1st to the 3rd session, then the 3rd to the 4th.
    assert moves["a"].tolist() == pytest.approx([0.02, 1 / 102])
    assert moves["b"].tolist() == pytest.approx([0.1, 0.1])


def test_weekly_closes_are_labelled_by_the_friday_whatever_the_last_session():
    a = pd.Series([1.0, 2.0], index=pd.DatetimeIndex(["2025-01-09", "2025-01-10"]))
    b = pd.Series([5.0], index=pd.DatetimeIndex(["2025-01-09"]))
    assert resample_closes(a, "W").index.equals(resample_closes(b, "W").index)


# Correlation -----------------------------------------------------------------


def test_pearson_matches_numpy_and_its_interval_contains_it():
    rng = np.random.default_rng(7)
    x = rng.normal(size=250)
    y = 0.6 * x + rng.normal(size=250)
    cell = relations.correlate(x, y, "pearson")
    assert cell.r == pytest.approx(np.corrcoef(x, y)[0, 1])
    assert cell.n == 250
    assert cell.r is not None and cell.ci_low is not None and cell.ci_high is not None
    assert cell.p_value is not None
    assert cell.ci_low < cell.r < cell.ci_high
    assert cell.p_value < 1e-6


def test_a_correlation_from_too_few_pairs_is_not_reported():
    cell = relations.correlate(np.arange(5.0), np.arange(5.0), "pearson")
    assert cell.r is None and cell.n == 5


def test_benjamini_hochberg_matches_the_worked_example():
    assert relations.benjamini_hochberg([0.01, 0.04, 0.03, 0.005, None]) == pytest.approx(
        [0.02, 0.04, 0.04, 0.02, None]
    )


def test_matrix_is_symmetric_with_paired_counts():
    rng = np.random.default_rng(1)
    frame = pd.DataFrame(rng.normal(size=(40, 2)), columns=["a", "b"])
    short = frame.iloc[:25]
    matrix = relations.correlation_matrix(
        {(0, 1): frame, (0, 2): short, (1, 2): frame}, ["x", "y", "z"], "spearman"
    )
    assert matrix.r[0][1] == matrix.r[1][0]
    assert matrix.n[0][2] == 25 and matrix.n[2][0] == 25
    assert matrix.r[2][2] == 1.0


def test_regime_bands():
    assert relations.regime(0.85) == "Strong positive"
    assert relations.regime(0.5) == "Moderate positive"
    assert relations.regime(0.0) == "Weak or none"
    assert relations.regime(-0.5) == "Moderate negative"
    assert relations.regime(-0.9) == "Strong negative"


def test_a_breakdown_episode_is_found_with_its_recovery():
    values = [0.8] * 10 + [0.2] * 5 + [0.8] * 10
    series = pd.Series(values, index=_days(len(values)))
    episodes = relations.breakdowns(series, baseline=0.8, drop=0.4, min_length=3)
    assert len(episodes) == 1
    episode = episodes[0]
    assert episode["observations"] == 5
    assert episode["lowest"] == pytest.approx(0.2)
    assert episode["recovered"] is True
    assert episode["observations_to_recover"] == 1


def test_rolling_summary_reports_where_it_is_now():
    series = pd.Series([0.1, 0.5, 0.9], index=_days(3))
    summary = relations.rolling_summary(series, window=1)
    assert summary["current"] == pytest.approx(0.9)
    assert summary["current_regime"] == "Strong positive"
    assert summary["change_over_window"] == pytest.approx(0.4)
    assert summary["min"] == pytest.approx(0.1)


def test_regression_recovers_an_exact_line():
    rng = np.random.default_rng(3)
    x = rng.normal(0, 0.01, size=100)
    y = 2.0 * x + 0.001
    fit = relations.regression(y, x, periods_per_year=252)
    assert fit["beta"] == pytest.approx(2.0)
    assert fit["alpha"] == pytest.approx(0.001)
    assert fit["alpha_annual"] == pytest.approx(0.252)
    assert fit["r_squared"] == pytest.approx(1.0)


def test_rolling_beta_of_a_doubled_series_is_two():
    x = pd.Series(np.random.default_rng(4).normal(size=60), index=_days(60))
    betas = relations.rolling_beta(2.0 * x, x, window=20)
    assert len(betas) == 41
    assert betas["beta"].to_numpy() == pytest.approx(2.0)


def test_lead_lag_finds_the_follower_one_step_later():
    x = pd.Series(np.random.default_rng(5).normal(size=300), index=_days(300))
    y = x.shift(1)
    rows = {row["lag"]: row for row in relations.lead_lag(x, y, 3, None)}
    assert rows[1]["r"] == pytest.approx(1.0)
    same_time = rows[0]["r"]
    assert same_time is not None and abs(same_time) < 0.2
    assert rows[1]["band"] == pytest.approx(relations.Z_95 / math.sqrt(float(rows[1]["n"] or 0)))


def test_intraday_lead_lag_never_pairs_two_sessions():
    index = pd.DatetimeIndex([f"2025-01-0{d} 09:{m:02d}" for d in (1, 2) for m in range(15, 35)])
    x = pd.Series(np.arange(40.0), index=index)
    sessions = pd.Series(index.normalize(), index=index)
    rows = {row["lag"]: row for row in relations.lead_lag(x, x, 1, sessions)}
    # Each 20-candle session loses one pair to the shift, never borrowing from the other.
    assert rows[1]["n"] == 38


# Single symbol ---------------------------------------------------------------


def test_drawdown_dates_follow_the_worked_example():
    close = pd.Series([100.0, 120.0, 90.0, 130.0], index=_days(4))
    _, summary = single.drawdowns(close)
    assert summary["max_drawdown"] == pytest.approx(-0.25)
    assert summary["peak_at"] == "2025-01-02"
    assert summary["trough_at"] == "2025-01-03"
    assert summary["recovered_at"] == "2025-01-06"
    assert summary["current_drawdown"] == 0.0


def test_cagr_over_two_years():
    close = pd.Series([100.0, 121.0], index=pd.DatetimeIndex(["2023-01-01", "2025-01-01"]))
    assert single.cagr(close) == pytest.approx(0.1, abs=1e-3)


def test_describe_tails_and_shares():
    values = pd.Series(np.arange(-50.0, 50.0) / 100.0, index=_days(100))
    out = single.describe(values)
    assert out["n"] == 100
    assert out["positive_pct"] == pytest.approx(49.0)
    assert out["var_95"] == pytest.approx(np.percentile(values, 5))
    assert float(out["cvar_95"]) < float(out["var_95"])


def test_gap_up_that_fills_and_one_that_runs():
    frame = pd.DataFrame(
        {
            "open": [100.0, 102.0, 104.0],
            "high": [101.0, 103.0, 106.0],
            "low": [99.0, 99.5, 103.5],
            "close": [100.0, 102.5, 105.0],
        },
        index=_days(3),
    )
    out = single.gaps(frame, threshold_pct=1.0)
    up = out["up"]
    assert up["n"] == 2
    # Day 2 gapped 2% and traded back to 100; day 3 gapped 1.5% and never did.
    assert up["filled_same_session_pct"] == pytest.approx(50.0)
    assert up["continued_pct"] == pytest.approx(100.0)
    assert out["down"] == {"n": 0}


def test_sharpe_uses_the_risk_free_rate_given():
    daily = pd.Series([0.01, -0.005, 0.002, 0.004] * 30, index=_days(120))
    with_rate = single.risk_adjusted(daily, 0.05)
    without = single.risk_adjusted(daily, 0.0)
    assert with_rate["sharpe"] is not None and without["sharpe"] is not None
    assert with_rate["sharpe"] < without["sharpe"]
    assert with_rate["volatility"] == pytest.approx(daily.std() * math.sqrt(252))


def test_profile_covers_every_section():
    rng = np.random.default_rng(9)
    close = 100 * np.cumprod(1 + rng.normal(0.0005, 0.01, size=300))
    frame = pd.DataFrame(
        {"open": close, "high": close * 1.01, "low": close * 0.99, "close": close},
        index=_days(300),
    )
    out = single.profile(frame, 0.0, 0.25)
    assert out["coverage"]["sessions"] == 300
    assert out["returns"]["n"] == 299
    assert len(out["series"]["dates"]) == 300
    assert {row["label"] for row in out["seasonality"]["weekday"]} <= set(single.WEEKDAYS)
    assert out["volatility"]["state"] in {"Low", "Normal", "High"}
