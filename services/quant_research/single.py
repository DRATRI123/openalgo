"""The statistical profile of one instrument from its daily candles.

Every figure is computed from the candles in the chosen window only. Returns
are close to close between consecutive sessions Historify holds; a session it
lacks is not filled, so the return after it spans the gap. The data-quality
counts in the response say how many sessions that affects.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from scipy import stats

TRADING_DAYS = 252
VOL_WINDOW = 20
ATR_WINDOW = 14
HISTOGRAM_BINS = 40
PERCENTILES = (1, 5, 10, 25, 50, 75, 90, 95, 99)
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def _day(stamp: pd.Timestamp) -> str:
    return stamp.date().isoformat()


def describe(values: pd.Series) -> dict[str, Any]:
    """Mean, median, spread, shape, tails and extremes of a return series."""
    data = values.to_numpy(dtype=float)
    n = int(len(data))
    if n == 0:
        return {"n": 0}
    out: dict[str, Any] = {
        "n": n,
        "mean": float(data.mean()),
        "median": float(np.median(data)),
        "std": float(data.std(ddof=1)) if n > 1 else None,
        "skew": float(stats.skew(data, bias=False)) if n > 2 else None,
        "excess_kurtosis": float(stats.kurtosis(data, bias=False)) if n > 3 else None,
        "min": float(data.min()),
        "min_at": _day(values.idxmin()),
        "max": float(data.max()),
        "max_at": _day(values.idxmax()),
        "positive_pct": float((data > 0).mean() * 100.0),
        "negative_pct": float((data < 0).mean() * 100.0),
        "percentiles": {str(q): float(np.percentile(data, q)) for q in PERCENTILES},
    }
    for level in (95, 99):
        cutoff = float(np.percentile(data, 100 - level))
        out[f"var_{level}"] = cutoff
        out[f"cvar_{level}"] = float(data[data <= cutoff].mean())
    return out


def risk_adjusted(daily: pd.Series, risk_free: float) -> dict[str, float | None]:
    """Annualised volatility, Sharpe and Sortino ratios for daily returns."""
    if len(daily) < 2:
        return {"volatility": None, "sharpe": None, "sortino": None}
    excess = daily - risk_free / TRADING_DAYS
    vol = float(daily.std(ddof=1) * math.sqrt(TRADING_DAYS))
    downside = float(
        np.sqrt(np.mean(np.minimum(excess.to_numpy(), 0.0) ** 2)) * math.sqrt(TRADING_DAYS)
    )
    annual_excess = float(excess.mean() * TRADING_DAYS)
    return {
        "volatility": vol,
        "sharpe": annual_excess / vol if vol > 0 else None,
        "sortino": annual_excess / downside if downside > 0 else None,
    }


def cagr(close: pd.Series) -> float | None:
    """Compound annual growth between the first and last close."""
    if len(close) < 2:
        return None
    years = (close.index[-1] - close.index[0]).days / 365.25
    if years <= 0:
        return None
    return float((close.iloc[-1] / close.iloc[0]) ** (1.0 / years) - 1.0)


def drawdowns(close: pd.Series) -> tuple[pd.Series, dict[str, Any]]:
    """The drawdown series and the deepest drawdown's dates."""
    peak = close.cummax()
    series = close / peak - 1.0
    trough = series.idxmin()
    peak_at = close.loc[:trough].idxmax()
    after = series.loc[trough:]
    recovered = after[after >= 0]
    summary = {
        "max_drawdown": float(series.min()),
        "peak_at": _day(peak_at),
        "trough_at": _day(trough),
        "recovered_at": _day(recovered.index[0]) if not recovered.empty else None,
        "current_drawdown": float(series.iloc[-1]),
    }
    return series, summary


def price_levels(frame: pd.DataFrame) -> dict[str, Any]:
    """Highs, lows and where the last close stands against them."""
    close = frame["close"]
    last = float(close.iloc[-1])
    high_at, low_at = frame["high"].idxmax(), frame["low"].idxmin()
    year = frame.iloc[-TRADING_DAYS:]
    sma = {n: float(close.iloc[-n:].mean()) if len(close) >= n else None for n in (50, 200)}
    return {
        "last_close": last,
        "last_session": _day(close.index[-1]),
        "highest": float(frame["high"].max()),
        "highest_at": _day(high_at),
        "lowest": float(frame["low"].min()),
        "lowest_at": _day(low_at),
        "from_highest_pct": (last / float(frame["high"].max()) - 1.0) * 100.0,
        "from_lowest_pct": (last / float(frame["low"].min()) - 1.0) * 100.0,
        "high_252": float(year["high"].max()),
        "low_252": float(year["low"].min()),
        "sma_50": sma[50],
        "sma_200": sma[200],
    }


def histogram(values: pd.Series, bins: int = HISTOGRAM_BINS) -> dict[str, list[float]]:
    """Counts of returns in equal-width bins between the smallest and largest."""
    if values.empty:
        return {"edges": [], "counts": []}
    counts, edges = np.histogram(values.to_numpy(dtype=float), bins=bins)
    return {"edges": edges.tolist(), "counts": counts.astype(float).tolist()}


def calendar_returns(close: pd.Series) -> dict[str, Any]:
    """Return of each calendar year and month, from the last close before it."""
    yearly = close.resample("YE").last()
    monthly = close.resample("ME").last()
    year_ret = yearly.pct_change()
    month_ret = monthly.pct_change()
    first_close = float(close.iloc[0])
    if not year_ret.empty:
        year_ret.iloc[0] = float(yearly.iloc[0]) / first_close - 1.0
    if not month_ret.empty:
        month_ret.iloc[0] = float(monthly.iloc[0]) / first_close - 1.0
    sessions = close.groupby(close.index.year).size()
    years = [
        {
            "year": int(stamp.year),
            "return": float(value),
            "sessions": int(sessions.get(stamp.year, 0)),
            "partial": bool(stamp.year in (close.index[0].year, close.index[-1].year)),
        }
        for stamp, value in year_ret.dropna().items()
    ]
    grid: dict[str, list[float | None]] = {}
    for stamp, value in month_ret.dropna().items():
        grid.setdefault(str(stamp.year), [None] * 12)[stamp.month - 1] = float(value)
    return {"years": years, "months": grid, "monthly": month_ret.dropna()}


def _bucket(values: pd.Series, keys: pd.Index, names: tuple[str, ...]) -> list[dict[str, Any]]:
    rows = []
    for key, part in values.groupby(keys):
        data = part.to_numpy(dtype=float)
        rows.append(
            {
                "label": names[int(key) - 1] if names is MONTHS else names[int(key)],
                "n": int(len(data)),
                "mean": float(data.mean()),
                "median": float(np.median(data)),
                "std": float(data.std(ddof=1)) if len(data) > 1 else None,
                "positive_pct": float((data > 0).mean() * 100.0),
            }
        )
    return rows


def seasonality(daily: pd.Series, monthly: pd.Series) -> dict[str, list[dict[str, Any]]]:
    """Daily returns by weekday and monthly returns by calendar month."""
    return {
        "weekday": _bucket(daily, daily.index.weekday, WEEKDAYS),
        "month": _bucket(monthly, monthly.index.month, MONTHS),
    }


def _gap_side(frame: pd.DataFrame, mask: pd.Series, up: bool) -> dict[str, Any]:
    part = frame[mask]
    n = int(len(part))
    if n == 0:
        return {"n": 0}
    previous = part["prev_close"]
    filled = part["low"] <= previous if up else part["high"] >= previous
    further = part["close"] > part["open"] if up else part["close"] < part["open"]
    reversed_ = part["close"] < previous if up else part["close"] > previous
    session_move = (part["close"] / part["open"] - 1.0) * 100.0
    return {
        "n": n,
        "average_gap_pct": float(part["gap_pct"].mean()),
        "filled_same_session_pct": float(filled.mean() * 100.0),
        "continued_pct": float(further.mean() * 100.0),
        "closed_beyond_previous_close_pct": float(reversed_.mean() * 100.0),
        "closed_positive_pct": float((part["close"] > previous).mean() * 100.0),
        "open_to_close_mean_pct": float(session_move.mean()),
        "open_to_close_median_pct": float(session_move.median()),
        "max_favourable_pct": float(
            (
                (part["high"] / part["open"] - 1.0) if up else (1.0 - part["low"] / part["open"])
            ).mean()
            * 100.0
        ),
        "max_adverse_pct": float(
            (
                (1.0 - part["low"] / part["open"]) if up else (part["high"] / part["open"] - 1.0)
            ).mean()
            * 100.0
        ),
    }


def gaps(frame: pd.DataFrame, threshold_pct: float) -> dict[str, Any]:
    """Opening gaps of at least ``threshold_pct`` and how those sessions went."""
    work = frame.assign(prev_close=frame["close"].shift(1)).dropna(subset=["prev_close"])
    work = work.assign(gap_pct=(work["open"] / work["prev_close"] - 1.0) * 100.0)
    total = int(len(work))
    up = work["gap_pct"] >= threshold_pct
    down = work["gap_pct"] <= -threshold_pct
    return {
        "threshold_pct": threshold_pct,
        "sessions": total,
        "gap_up_pct_of_sessions": float(up.mean() * 100.0) if total else None,
        "gap_down_pct_of_sessions": float(down.mean() * 100.0) if total else None,
        "up": _gap_side(work, up, up=True),
        "down": _gap_side(work, down, up=False),
        "distribution": histogram(work["gap_pct"]),
    }


def range_volatility(frame: pd.DataFrame) -> dict[str, float | None]:
    """Annualised Parkinson, Garman-Klass and Rogers-Satchell volatility."""
    o, h, low, c = (
        np.log(frame[k].to_numpy(dtype=float)) for k in ("open", "high", "low", "close")
    )
    hl, co = h - low, c - o
    parkinson = np.mean(hl**2) / (4.0 * math.log(2.0))
    garman = np.mean(0.5 * hl**2 - (2.0 * math.log(2.0) - 1.0) * co**2)
    rogers = np.mean((h - c) * (h - o) + (low - c) * (low - o))
    scale = TRADING_DAYS
    return {
        "parkinson": float(math.sqrt(parkinson * scale)) if parkinson >= 0 else None,
        "garman_klass": float(math.sqrt(garman * scale)) if garman >= 0 else None,
        "rogers_satchell": float(math.sqrt(rogers * scale)) if rogers >= 0 else None,
    }


def volatility(frame: pd.DataFrame, daily: pd.Series) -> tuple[dict[str, Any], pd.Series]:
    """Current and historical volatility, its percentile and the ATR."""
    rolling = daily.rolling(VOL_WINDOW).std(ddof=1).dropna() * math.sqrt(TRADING_DAYS)
    previous = frame["close"].shift(1)
    true_range = pd.concat(
        [
            frame["high"] - frame["low"],
            (frame["high"] - previous).abs(),
            (frame["low"] - previous).abs(),
        ],
        axis=1,
    ).max(axis=1)
    atr = true_range.rolling(ATR_WINDOW).mean()
    current = float(rolling.iloc[-1]) if not rolling.empty else None
    percentile = float((rolling <= current).mean() * 100.0) if current is not None else None
    if percentile is None:
        state = None
    elif percentile >= 75:
        state = "High"
    elif percentile <= 25:
        state = "Low"
    else:
        state = "Normal"
    summary = {
        "window": VOL_WINDOW,
        "current": current,
        "average": float(rolling.mean()) if not rolling.empty else None,
        "percentile": percentile,
        "state": state,
        "atr": float(atr.iloc[-1]) if atr.notna().any() else None,
        "atr_pct": float(atr.iloc[-1] / frame["close"].iloc[-1] * 100.0)
        if atr.notna().any()
        else None,
        "average_range_pct": float(
            ((frame["high"] - frame["low"]) / previous).dropna().mean() * 100.0
        ),
        **range_volatility(frame),
    }
    return summary, rolling


def profile(frame: pd.DataFrame, risk_free: float, gap_threshold_pct: float) -> dict[str, Any]:
    """Everything the single-symbol page shows, from one instrument's daily candles."""
    close = frame["close"]
    daily = (close / close.shift(1) - 1.0).dropna()
    calendar = calendar_returns(close)
    drawdown_series, drawdown = drawdowns(close)
    vol_summary, vol_series = volatility(frame, daily)
    return {
        "coverage": {
            "first": _day(close.index[0]),
            "last": _day(close.index[-1]),
            "sessions": int(len(close)),
        },
        "levels": price_levels(frame),
        "returns": describe(daily),
        "performance": {
            "period_return": float(close.iloc[-1] / close.iloc[0] - 1.0),
            "cagr": cagr(close),
            "risk_free": risk_free,
            **risk_adjusted(daily, risk_free),
            **drawdown,
        },
        "volatility": vol_summary,
        "gaps": gaps(frame, gap_threshold_pct),
        "histogram": histogram(daily),
        "years": calendar["years"],
        "month_grid": calendar["months"],
        "seasonality": seasonality(daily, calendar["monthly"]),
        "series": {
            "dates": [_day(d) for d in close.index],
            "close": close.to_numpy(dtype=float).tolist(),
            "drawdown": drawdown_series.to_numpy(dtype=float).tolist(),
            "volatility": vol_series.reindex(close.index).to_numpy(dtype=float).tolist(),
        },
    }
