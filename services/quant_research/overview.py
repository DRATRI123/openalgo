"""The overview: one instrument's headline figures and price history at a glance."""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from scipy import stats

from services.quant_research import volatility
from services.quant_research.measures import line, proportion, stamps
from services.quant_research.risk import ratios

AVERAGES: tuple[int, ...] = (20, 50, 200)


def report(
    frame: pd.DataFrame,
    returns: pd.Series,
    intraday: bool,
    periods: float,
    window: int,
    risk_free: float,
) -> dict[str, Any]:
    """Headline figures, the price line with moving averages, and the current state."""
    close = frame["close"]
    data = returns.dropna().to_numpy(dtype=float)
    last = float(close.iloc[-1])
    prev = float(close.iloc[-2]) if len(close) > 1 else math.nan
    averages = {n: close.rolling(n, min_periods=n).mean() for n in AVERAGES}
    trend = []
    for n, series in averages.items():
        value = series.iloc[-1]
        if pd.notna(value):
            trend.append(
                {
                    "length": n,
                    "value": float(value),
                    "distance_pct": (last / float(value) - 1) * 100,
                    "above": last > float(value),
                }
            )
    vol_regime = volatility.regimes(returns.dropna(), window, periods)
    headline = ratios(data, close, risk_free, periods) if data.size >= 20 else {}
    return {
        "first": stamps(close.index[:1])[0],
        "last": stamps(close.index[-1:])[0],
        "candles": len(close),
        "close": last,
        "change": last - prev if math.isfinite(prev) else None,
        "change_pct": (last / prev - 1) * 100 if math.isfinite(prev) and prev else None,
        "period_return": last / float(close.iloc[0]) - 1,
        "high": float(frame["high"].max()),
        "low": float(frame["low"].min()),
        "off_high_pct": (last / float(frame["high"].max()) - 1) * 100,
        "skew": float(stats.skew(data, bias=False)) if data.size > 2 else None,
        "excess_kurtosis": float(stats.kurtosis(data, bias=False)) if data.size > 3 else None,
        "up": proportion(int((data > 0).sum()), int(data.size)),
        "ratios": headline,
        "estimators": volatility.estimators(frame, intraday, periods),
        "regime": vol_regime.get("current"),
        "trend": trend,
        "price": line(close),
        "averages": {str(n): line(series) for n, series in averages.items()},
        "drawdown": line((close / close.cummax() - 1) * 100),
        "returns_line": line(returns * 100),
        "mean_return": float(np.mean(data)) if data.size else None,
    }
