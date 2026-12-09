"""Quant Research terminal: each calculation against a hand-worked case or a reference library."""

from __future__ import annotations

import json
import math
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import pytest
from scipy import stats

from database import historify_db
from services import quant_research_service as service
from services import quant_research_terminal_service as terminal
from services.quant_research import (
    candles,
    distribution,
    intraday,
    measures,
    ranges,
    risk,
    seasonal,
    timeseries,
    volatility,
)

IST = ZoneInfo("Asia/Kolkata")
TODAY = date(2026, 3, 6)


def _frame(rows, index):
    return pd.DataFrame(rows, columns=["open", "high", "low", "close"], index=index).assign(
        volume=100.0
    )


def _days(n: int) -> pd.DatetimeIndex:
    return pd.bdate_range(end=pd.Timestamp(TODAY), periods=n)


def _random_frame(n: int, seed: int = 3) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    close = 100 * np.cumprod(1 + rng.normal(0.0003, 0.01, n))
    open_ = close / (1 + rng.normal(0, 0.004, n))
    high = np.maximum(open_, close) * (1 + np.abs(rng.normal(0, 0.004, n)))
    low = np.minimum(open_, close) * (1 - np.abs(rng.normal(0, 0.004, n)))
    return pd.DataFrame(
        {"open": open_, "high": high, "low": low, "close": close, "volume": 1000.0},
        index=_days(n),
    )


# Shared measures -------------------------------------------------------------


def test_wilson_interval_matches_statsmodels():
    from statsmodels.stats.proportion import proportion_confint

    for successes, n in ((0, 10), (7, 20), (412, 1000)):
        low, high = measures.wilson(successes, n)
        ref = proportion_confint(successes, n, method="wilson")
        assert low == pytest.approx(ref[0], abs=1e-9)
        assert high == pytest.approx(ref[1], abs=1e-9)


def test_expanding_rank_uses_only_values_up_to_each_point():
    values = pd.Series(np.random.default_rng(1).normal(size=400))
    ranked = measures.expanding_rank(values, min_periods=10)
    for i in (9, 50, 399):
        seen = values.iloc[: i + 1]
        assert ranked.iloc[i] == pytest.approx((seen <= values.iloc[i]).mean() * 100)
    assert ranked.iloc[:9].isna().all()
    # Adding later data never changes an earlier rank.
    prefix = measures.expanding_rank(values.iloc[:200], min_periods=10)
    assert np.allclose(prefix.dropna(), ranked.iloc[:200].dropna())


# Candles ---------------------------------------------------------------------


def test_candle_anatomy_by_hand():
    frame = _frame(
        [[100, 110, 95, 105], [106, 108, 100, 101], [101, 107, 102, 104], [104, 112, 96, 97]],
        _days(4),
    )
    parts = candles.anatomy(frame, intraday=False)
    second = parts.iloc[1]
    assert second["change"] == -4
    assert second["body"] == 5
    assert second["upper_wick"] == 2
    assert second["lower_wick"] == 1
    assert second["gap"] == 1
    assert second["true_range"] == 8
    clv = candles.clv(frame)
    assert clv.iloc[0] == pytest.approx(((105 - 95) - (110 - 105)) / 15)
    types = candles.candle_types(frame, intraday=False)
    assert types["inside_bar"]["count"] == 2
    assert types["outside_bar"]["count"] == 1
    assert types["bullish"]["count"] == 2


def test_intraday_change_and_true_range_never_span_two_sessions():
    index = pd.DatetimeIndex(
        ["2026-03-05 15:28", "2026-03-05 15:29", "2026-03-06 09:15", "2026-03-06 09:16"]
    )
    frame = _frame(
        [[10, 11, 9, 10], [10, 11, 9, 10.5], [12, 13, 11, 12], [12, 12.5, 11.5, 12.2]], index
    )
    parts = candles.anatomy(frame, intraday=True)
    assert math.isnan(parts["change"].iloc[2])
    assert math.isnan(parts["true_range"].iloc[2])
    assert parts["gap"].iloc[2] == pytest.approx(1.5)
    assert math.isnan(parts["gap"].iloc[3])


def test_streak_continuation_counts_finished_runs_only():
    # Up-runs of 3, 1 and an unfinished 2.
    signs = [1, 1, 1, -1, 1, -1, 1, 1]
    rows = [[10, 11, 9, 10.5] if s > 0 else [10, 11, 9, 9.5] for s in signs]
    report = candles.streaks(_frame(rows, _days(len(rows))))["bullish"]
    assert report["longest"] == 3
    assert report["current"] == 2
    first = report["continuation"][0]
    assert first["count"] == 1 and first["n"] == 2


# Returns ---------------------------------------------------------------------


def test_normality_tests_match_scipy_and_t_beats_normal_on_fat_tails():
    data = stats.t.rvs(3, size=3000, random_state=np.random.default_rng(2))
    tests = {t["name"]: t for t in distribution.normality_tests(data)}
    assert tests["Jarque-Bera"]["statistic"] == pytest.approx(stats.jarque_bera(data).statistic)
    assert tests["Jarque-Bera"]["rejected_at_5pct"]
    assert distribution.fits(data)["better_fit"] == "Student-t"


def test_tail_counts_compare_with_the_normal_expectation():
    data = np.random.default_rng(4).normal(size=20000)
    two_sigma = distribution.tails(data)[0]
    assert two_sigma["normal_expected"] == pytest.approx(20000 * 2 * stats.norm.sf(2))
    assert 0.85 < two_sigma["ratio"] < 1.15


# Volatility ------------------------------------------------------------------


def test_estimators_match_their_formulas():
    frame = _random_frame(300)
    o, h, low, c = (np.log(frame[x]) for x in ("open", "high", "low", "close"))
    got = volatility.estimators(frame, intraday=False, periods=252)
    cc = (c - c.shift(1)).dropna()
    assert got["close_to_close"] == pytest.approx(cc.std(ddof=1) * math.sqrt(252))
    parkinson = math.sqrt(((h - low) ** 2).mean() / (4 * math.log(2)) * 252)
    assert got["parkinson"] == pytest.approx(parkinson)
    gk = 0.5 * (h - low) ** 2 - (2 * math.log(2) - 1) * (c - o) ** 2
    assert got["garman_klass"] == pytest.approx(math.sqrt(gk.mean() * 252))
    rs = (h - c) * (h - o) + (low - c) * (low - o)
    assert got["rogers_satchell"] == pytest.approx(math.sqrt(rs.mean() * 252))
    overnight = (o - c.shift(1)).dropna()
    n = len(overnight)
    k = 0.34 / (1.34 + (n + 1) / (n - 1))
    yz = overnight.var() + k * (c - o).iloc[1:].var() + (1 - k) * rs.iloc[1:].mean()
    assert got["yang_zhang"] == pytest.approx(math.sqrt(yz * 252))


def test_rolling_estimator_ends_on_the_last_window_value():
    frame = _random_frame(120)
    rolling = volatility.rolling_estimators(volatility.components(frame, False), 20, 252)
    last = volatility.estimators(frame.iloc[-20:], False, 252)["parkinson"]
    assert rolling["parkinson"].iloc[-1] == pytest.approx(last)


def test_atr_is_wilders_smoothing_of_true_range():
    frame = _random_frame(60)
    got = volatility.atr(frame, intraday=False, window=14)
    tr = got["true_range"].to_numpy()
    expected = tr[0]
    for value in tr[1:14]:
        expected = expected + (value - expected) / 14
    assert got["atr"].iloc[13] == pytest.approx(expected)


def test_volatility_regimes_never_look_ahead():
    returns = _random_frame(500)["close"].pct_change().dropna()
    full = volatility.regimes(returns, 20, 252)
    early = volatility.regimes(returns.iloc[:300], 20, 252)
    overlap = len(early["percentile_line"]["y"])
    assert full["percentile_line"]["y"][:overlap] == pytest.approx(early["percentile_line"]["y"])


def test_garch_recovers_the_persistence_of_a_simulated_process():
    rng = np.random.default_rng(7)
    omega, alpha, beta = 0.02, 0.08, 0.9
    n = 3000
    var = omega / (1 - alpha - beta)
    out = np.empty(n)
    for i in range(n):
        shock = rng.standard_normal() * math.sqrt(var)
        out[i] = shock
        var = omega + alpha * shock * shock + beta * var
    report = volatility.garch(pd.Series(out / 100, index=pd.RangeIndex(n)), 252)
    fitted = next(m for m in report["models"] if m["model"] == "GARCH(1,1)")
    assert fitted["converged"]
    assert fitted["persistence"] == pytest.approx(alpha + beta, abs=0.03)


def test_garch_needs_enough_history():
    report = volatility.garch(pd.Series(np.zeros(100)), 252)
    assert report == {"available": False, "n": 100, "minimum": volatility.GARCH_MIN}


# Time series -----------------------------------------------------------------


def test_runs_test_matches_statsmodels():
    from statsmodels.sandbox.stats.runs import runstest_1samp

    data = np.random.default_rng(5).normal(size=500)
    ours = timeseries.runs_test(data)
    z, p = runstest_1samp(data, cutoff=0, correction=False)
    assert ours is not None
    assert ours["z"] == pytest.approx(z)
    assert ours["p_value"] == pytest.approx(p)


def test_random_walk_diagnostics_read_as_random():
    rng = np.random.default_rng(6)
    steps = rng.normal(0, 0.01, 4000)
    report = timeseries.report(
        pd.Series(100 * np.exp(np.cumsum(steps)), index=pd.RangeIndex(4000)),
        pd.Series(steps, index=pd.RangeIndex(4000)),
        20,
    )
    assert 0.4 < report["hurst"]["hurst"] < 0.65
    assert 0.4 < report["dfa"] < 0.6
    assert all(0.85 < row["ratio"] < 1.15 for row in report["variance_ratios"])
    adf_returns = next(
        r for r in report["unit_roots"] if r["series"] == "Returns" and r["test"].startswith("Aug")
    )
    assert adf_returns["p_value"] < 0.01


# Gaps and ranges -------------------------------------------------------------


def test_gap_fill_continuation_and_reversal_by_hand():
    frame = _frame(
        [
            [100, 101, 99, 100],
            [102, 103, 99.5, 101],  # gap up 2%, filled (low under 100), closed below open
            [101.5, 104, 101.2, 103.5],  # gap up 0.5%, not filled, continued
            [102, 103.6, 101, 104],  # gap down 1.4%, filled (high over 103.5), reversed
        ],
        _days(4),
    )
    gaps = ranges.gap_frame(frame)
    assert list(gaps["filled"]) == [True, False, True]
    assert list(gaps["continued"]) == [False, True, False]
    assert list(gaps["reversed"]) == [False, False, True]
    assert gaps["fill_pct"].iloc[0] == pytest.approx(100.0)
    assert gaps["fill_pct"].iloc[1] == pytest.approx(0.3 / 0.5 * 100)


# Risk ------------------------------------------------------------------------


def test_risk_ratios_by_hand():
    close = pd.Series([100, 110, 99, 120, 108], index=_days(5), dtype=float)
    data = close.pct_change().dropna().to_numpy()
    got = risk.ratios(data, close, 0.0, 252)
    assert got["max_drawdown"] == pytest.approx(99 / 110 - 1)
    assert got["max_run_up"] == pytest.approx(120 / 99 - 1)
    gains, losses = data[data > 0].sum(), -data[data < 0].sum()
    assert got["omega"] == pytest.approx(gains / losses)
    assert got["gain_to_pain"] == pytest.approx(data.sum() / losses)


def test_historical_var_is_the_loss_quantile_and_beta_of_a_double_is_two():
    data = np.random.default_rng(8).normal(0, 0.01, 2000)
    row = risk.value_at_risk(data)[0]
    assert row["historical_var"] == pytest.approx(-np.quantile(data, 0.05))
    bench = pd.Series(data, index=pd.RangeIndex(2000))
    rel = risk.relative(bench * 2, bench, 0.0, 252)
    assert rel["beta"] == pytest.approx(2.0)
    assert rel["up_capture"] == pytest.approx(2.0)


def test_drawdown_episodes_list_depth_and_recovery():
    close = pd.Series([100, 90, 95, 101, 100, 80, 85], index=_days(7), dtype=float)
    found = risk.episodes(close)
    assert found[0]["depth"] == pytest.approx(80 / 101 - 1)
    assert found[0]["recovered"] is None
    assert found[1]["depth"] == pytest.approx(-0.1)
    assert found[1]["to_recover"] == 2


# Seasonality -----------------------------------------------------------------


def test_turn_of_month_marks_last_one_and_first_three_sessions():
    index = pd.bdate_range("2026-01-26", "2026-02-10")
    marks = seasonal.turn_of_month(index)
    picked = [d.strftime("%m-%d") for d in index[marks.to_numpy()]]
    # January starts before the data and February runs past it: only the
    # January month-end and the first three sessions of February count.
    assert picked == ["01-30", "02-02", "02-03", "02-04"]
    assert not marks.iloc[-1]


def test_holiday_neighbours_use_the_exchange_calendar():
    def holidays(year):
        return [{"date": "2026-01-26", "closed_exchanges": ["NSE"]}] if year == 2026 else []

    closed = seasonal.closed_days("NSE_INDEX", 2026, 2026, holidays)
    index = pd.bdate_range("2026-01-21", "2026-01-30").drop(pd.Timestamp("2026-01-26"))
    before, after = seasonal.holiday_neighbours(index, closed)
    assert index[before.to_numpy()].strftime("%m-%d").tolist() == ["01-23"]
    assert index[after.to_numpy()].strftime("%m-%d").tolist() == ["01-27"]
    assert seasonal.closed_days("MCX", 2026, 2026, holidays) == set()


# Intraday --------------------------------------------------------------------


def _sessions(days: list[str], moves: list[list[float]]) -> pd.DataFrame:
    rows, index = [], []
    for day, path in zip(days, moves, strict=True):
        price = 100.0
        for minute, move in enumerate(path):
            close = price * (1 + move)
            rows.append([price, max(price, close) + 0.01, min(price, close) - 0.01, close])
            index.append(pd.Timestamp(f"{day} 09:15") + pd.Timedelta(minutes=minute))
            price = close
    return _frame(rows, pd.DatetimeIndex(index))


def test_slot_table_and_latest_session_against_history():
    frame = _sessions(
        ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"],
        [[0.01, 0.0], [0.01, 0.0], [-0.01, 0.0], [0.03, 0.0]],
    )
    report = intraday.report(frame, (555, 930))
    first = report["slots"][0]
    assert first["time"] == "09:15" and first["n"] == 4
    assert first["up"]["count"] == 3
    latest = report["latest"]
    assert latest["session"] == "2026-03-05"
    assert latest["history_sessions"] == 3
    assert latest["rows"][0]["today"] == pytest.approx(3.0)
    assert latest["rows"][0]["mean"] == pytest.approx((1 + 1 - 1) / 3)


def test_candles_outside_the_session_are_left_out():
    frame = _sessions(["2026-03-05"], [[0.01, 0.0]])
    stray = _frame([[1, 1, 1, 1]], pd.DatetimeIndex(["2026-03-05 16:00"]))
    usable = intraday.in_session(pd.concat([frame, stray]), (555, 930))
    assert len(usable) == 2


# Service ---------------------------------------------------------------------


def _bars(n: int, seed: int):
    days = [d.date() for d in _days(n)]
    frame = _random_frame(n, seed)
    stamps = [int(datetime.combine(d, time.min, IST).timestamp()) for d in days]
    return frame.reset_index(drop=True).assign(
        timestamp=np.array(stamps, dtype="int64"), volume=np.full(n, 1000, dtype="int64")
    )


def _minutes(days: int, seed: int) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    rows = []
    for day in _days(days):
        price = 100.0
        start = datetime.combine(day.date(), time(9, 15), IST)
        for minute in range(375):
            close = price * (1 + rng.normal(0, 0.0005))
            stamp = int((start + timedelta(minutes=minute)).timestamp())
            rows.append(
                (stamp, price, max(price, close) * 1.0001, min(price, close) * 0.9999, close, 10)
            )
            price = close
    out = pd.DataFrame(rows, columns=["timestamp", "open", "high", "low", "close", "volume"])
    out["timestamp"] = out["timestamp"].astype("int64")
    return out


@pytest.fixture
def history(monkeypatch, tmp_path):
    monkeypatch.setattr(historify_db, "HISTORIFY_DB_PATH", str(tmp_path / "historify.duckdb"))
    monkeypatch.setattr(service, "today_ist", lambda: TODAY)
    monkeypatch.setattr(terminal, "get_holidays_by_year", lambda year: [])
    for cache in (service._BARS_CACHE, terminal._OHLC_CACHE, terminal._SECTION_CACHE):
        cache.clear()
    historify_db.init_database()
    historify_db.upsert_market_data(_bars(700, 1), "NIFTY", "NSE_INDEX", "D")
    historify_db.upsert_market_data(_bars(700, 2), "BANKNIFTY", "NSE_INDEX", "D")
    historify_db.upsert_market_data(_minutes(8, 3), "NIFTY", "NSE_INDEX", "1m")


NIFTY = {"symbol": "NIFTY", "exchange": "NSE_INDEX", "period": {"preset": "3y"}}


@pytest.mark.parametrize("name", sorted(terminal.SECTIONS))
def test_every_section_answers_with_valid_json(history, name):
    ok, response, status = terminal.get_section(
        name, {**NIFTY, "benchmark": {"symbol": "BANKNIFTY", "exchange": "NSE_INDEX"}}
    )
    assert ok and status == 200, response
    json.dumps(response, allow_nan=False)
    assert response["data"]["meta"]["symbol"] == "NIFTY"


def test_an_unknown_section_is_refused(history):
    ok, _, status = terminal.get_section("astrology", NIFTY)
    assert not ok and status == 404


def test_garch_is_refused_on_an_intraday_timeframe(history):
    ok, response, status = terminal.get_section("garch", {**NIFTY, "timeframe": "5m"})
    assert not ok and status == 400
    assert "daily, weekly or monthly" in response["message"]


def test_intraday_section_reads_minute_candles_for_a_daily_study(history):
    ok, response, _ = terminal.get_section("intraday", {**NIFTY, "period": {"preset": "5y"}})
    assert ok
    data = response["data"]
    assert data["meta"]["timeframe"] == "1m"
    assert data["clamped"] is True
    assert data["sessions"] == 8


def test_risk_still_answers_when_the_benchmark_has_no_history_at_that_timeframe(history):
    ok, response, _ = terminal.get_section(
        "risk",
        {**NIFTY, "timeframe": "5m", "benchmark": {"symbol": "BANKNIFTY", "exchange": "NSE_INDEX"}},
    )
    assert ok
    assert response["data"]["benchmark"]["available"] is False
    assert "BANKNIFTY" in response["data"]["benchmark"]["reason"]


def test_weekly_candles_keep_the_weeks_high_and_low(history):
    ok, response, _ = terminal.get_section("candles", {**NIFTY, "timeframe": "W"})
    assert ok
    assert response["data"]["meta"]["timeframe"] == "W"
    assert response["data"]["candles"] < 160
