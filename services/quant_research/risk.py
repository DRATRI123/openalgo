"""Risk of holding one instrument: drawdowns, tail loss and risk-adjusted return.

This is the risk of the instrument's own price, one unit held throughout,
with no costs, leverage or rebalancing: not the risk of a portfolio. Ratios
are annualised with the timeframe's periods a year; the risk-free rate is an
annual rate spread evenly over those periods.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from scipy import stats

from services.quant_research.measures import finite, line, proportion, stamps
from services.quant_research.single import cagr

LEVELS: tuple[float, ...] = (0.95, 0.99)
TOP_EPISODES = 5


def episodes(close: pd.Series) -> list[dict[str, Any]]:
    """Every drawdown from a peak to its recovery, deepest first."""
    peak = close.cummax()
    depth = close / peak - 1.0
    underwater = depth < 0
    spells = (underwater != underwater.shift(1)).cumsum()[underwater]
    labels = stamps(close.index)
    position = {stamp: i for i, stamp in enumerate(close.index)}
    rows = []
    for _, part in depth[underwater].groupby(spells):
        start, end = part.index[0], part.index[-1]
        trough = part.idxmin()
        after = position[end] + 1
        recovered = after < len(close)
        rows.append(
            {
                "start": labels[position[start] - 1] if position[start] > 0 else labels[0],
                "trough": labels[position[trough]],
                "recovered": labels[after] if recovered else None,
                "depth": float(part.min()),
                "to_trough": position[trough] - position[start] + 1,
                "to_recover": (after - position[trough]) if recovered else None,
                "length": len(part),
            }
        )
    return sorted(rows, key=lambda row: row["depth"])


def run_ups(close: pd.Series) -> float:
    """The largest rise from a running low."""
    return float((close / close.cummin() - 1.0).max())


def value_at_risk(data: np.ndarray) -> list[dict[str, Any]]:
    """Historical, normal and Cornish-Fisher VaR, and expected shortfall, as losses."""
    mu, sigma = float(data.mean()), float(data.std(ddof=1))
    skew = float(stats.skew(data, bias=False))
    kurt = float(stats.kurtosis(data, bias=False))
    rows = []
    for level in LEVELS:
        tail = 1 - level
        z = float(stats.norm.ppf(tail))
        cf = (
            z
            + (z * z - 1) * skew / 6
            + (z**3 - 3 * z) * kurt / 24
            - (2 * z**3 - 5 * z) * skew * skew / 36
        )
        cutoff = float(np.quantile(data, tail))
        rows.append(
            {
                "level": level * 100,
                "historical_var": -cutoff,
                "normal_var": -(mu + z * sigma),
                "cornish_fisher_var": -(mu + cf * sigma),
                "historical_es": -float(data[data <= cutoff].mean()),
                "normal_es": -(mu - sigma * stats.norm.pdf(z) / tail),
            }
        )
    return rows


def ratios(data: np.ndarray, close: pd.Series, risk_free: float, periods: float) -> dict[str, Any]:
    """Sharpe, Sortino, Calmar, Omega, gain-to-pain, ulcer index and friends."""
    per_period_rf = risk_free / periods
    excess = data - per_period_rf
    vol = float(data.std(ddof=1)) * math.sqrt(periods)
    downside = math.sqrt(float(np.mean(np.minimum(excess, 0.0) ** 2))) * math.sqrt(periods)
    depth = close / close.cummax() - 1.0
    max_dd = float(depth.min())
    growth = cagr(close)
    gains = float(np.maximum(excess, 0).sum())
    losses = float(np.maximum(-excess, 0).sum())
    negative = data[data < 0]
    worst_5pct = np.sort(depth.to_numpy())[: max(1, int(len(depth) * 0.05))]
    return {
        "annual_return": float(data.mean() * periods),
        "cagr": growth,
        "volatility": vol,
        "downside_deviation": downside,
        "sharpe": float(excess.mean() * periods) / vol if vol > 0 else None,
        "sortino": float(excess.mean() * periods) / downside if downside > 0 else None,
        "calmar": growth / abs(max_dd) if growth is not None and max_dd < 0 else None,
        "omega": gains / losses if losses > 0 else None,
        "gain_to_pain": float(data.sum()) / float(-negative.sum()) if negative.size else None,
        "ulcer_index": math.sqrt(float(((depth * 100) ** 2).mean())),
        "conditional_drawdown_95": float(worst_5pct.mean()),
        "max_drawdown": max_dd,
        "max_run_up": run_ups(close),
        "time_underwater": proportion(int((depth < 0).sum()), len(depth)),
        "downside_frequency": proportion(int((data < 0).sum()), data.size),
        "best": float(data.max()),
        "worst": float(data.min()),
    }


def relative(
    asset: pd.Series, bench: pd.Series, risk_free: float, periods: float
) -> dict[str, Any]:
    """Beta, alpha, tracking error, information ratio and capture against a benchmark."""
    both = pd.concat({"a": asset, "b": bench}, axis=1, join="inner").dropna()
    if len(both) < 20:
        return {"available": False, "n": len(both)}
    a, b = both["a"].to_numpy(), both["b"].to_numpy()
    rf = risk_free / periods
    beta = float(np.cov(a, b, ddof=1)[0, 1] / np.var(b, ddof=1))
    alpha = float(((a - rf) - beta * (b - rf)).mean() * periods)
    active = a - b
    tracking = float(active.std(ddof=1)) * math.sqrt(periods)
    up, down = b > 0, b < 0
    return {
        "available": True,
        "n": len(both),
        "beta": beta,
        "alpha": alpha,
        "correlation": float(np.corrcoef(a, b)[0, 1]),
        "tracking_error": tracking,
        "information_ratio": float(active.mean() * periods) / tracking if tracking > 0 else None,
        "up_capture": float(a[up].mean() / b[up].mean()) if up.any() else None,
        "down_capture": float(a[down].mean() / b[down].mean()) if down.any() else None,
    }


def report(
    close: pd.Series,
    returns: pd.Series,
    risk_free: float,
    periods: float,
    bench: pd.Series | None,
) -> dict[str, Any]:
    """The risk section."""
    data = finite(returns)
    if data.size < 20:
        return {"n": int(data.size), "minimum": 20}
    depth = close / close.cummax() - 1.0
    found = episodes(close)
    return {
        "n": int(data.size),
        "ratios": ratios(data, close, risk_free, periods),
        "var": value_at_risk(data),
        "episodes": found[:TOP_EPISODES],
        "episode_count": len(found),
        "mean_episode_length": float(np.mean([e["length"] for e in found])) if found else None,
        "drawdown_line": line(depth * 100.0),
        "benchmark": relative(returns, bench, risk_free, periods) if bench is not None else None,
    }
