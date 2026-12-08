"""Several instruments side by side, each against a benchmark.

Raw prices of different instruments are never compared. The chart series
start on the first session every instrument has, and the page rebases them;
each table figure is computed from the instrument's own sessions in the
window, and the benchmark figures from the sessions it shares with the
benchmark.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd

from services.quant_research import relations, single
from services.quant_research.data import Bars


def _benchmark_relation(close: pd.Series, bench: pd.Series) -> dict[str, Any]:
    joined = pd.concat({"y": close, "x": bench}, axis=1, join="inner").dropna()
    if len(joined) < relations.MIN_PAIRS + 1:
        return {"benchmark_sessions": int(len(joined))}
    moves = (joined / joined.shift(1) - 1.0).dropna()
    fit = relations.regression(moves["y"].to_numpy(), moves["x"].to_numpy(), single.TRADING_DAYS)
    own = float(joined["y"].iloc[-1] / joined["y"].iloc[0] - 1.0)
    theirs = float(joined["x"].iloc[-1] / joined["x"].iloc[0] - 1.0)
    return {
        "benchmark_sessions": int(len(joined)),
        "beta": fit.get("beta"),
        "correlation": fit.get("correlation"),
        "r_squared": fit.get("r_squared"),
        "relative_return": own - theirs,
        "relative_strength": (1.0 + own) / (1.0 + theirs) if theirs > -1.0 else None,
    }


def row(bars: Bars, bench: pd.Series | None, risk_free: float) -> dict[str, Any]:
    """One instrument's line of the comparison table."""
    frame = bars.frame
    close = frame["close"]
    daily = (close / close.shift(1) - 1.0).dropna()
    _, drawdown = single.drawdowns(close)
    vol, _ = single.volatility(frame, daily)
    out: dict[str, Any] = {
        "key": bars.instrument.key,
        "symbol": bars.instrument.symbol,
        "exchange": bars.instrument.exchange,
        "first": close.index[0].date().isoformat(),
        "last": close.index[-1].date().isoformat(),
        "sessions": int(len(close)),
        "last_close": float(close.iloc[-1]),
        "period_return": float(close.iloc[-1] / close.iloc[0] - 1.0),
        "cagr": single.cagr(close),
        "max_drawdown": drawdown["max_drawdown"],
        "average_range_pct": vol["average_range_pct"],
        "volatility_percentile": vol["percentile"],
        **single.risk_adjusted(daily, risk_free),
    }
    if bench is not None:
        out.update(_benchmark_relation(close, bench))
    return out


def chart_series(closes: dict[str, pd.Series]) -> dict[str, Any]:
    """Closes from the first session every instrument has, for the page to rebase."""
    start = max(series.index[0] for series in closes.values())
    out: dict[str, Any] = {"start": start.date().isoformat(), "lines": {}}
    for key, series in closes.items():
        part = series.loc[start:]
        out["lines"][key] = {
            "dates": [d.date().isoformat() for d in part.index],
            "close": part.to_numpy(dtype=float).tolist(),
            "volatility": float(
                (part / part.shift(1) - 1.0).std(ddof=1) * math.sqrt(single.TRADING_DAYS)
            )
            if len(part) > 2
            else None,
        }
    return out


def drawdown_lines(closes: dict[str, pd.Series], start: str) -> dict[str, list[float]]:
    """Each instrument's drawdown from its running peak since the common start."""
    out = {}
    for key, series in closes.items():
        part = series.loc[pd.Timestamp(start) :]
        out[key] = (part / part.cummax() - 1.0).to_numpy(dtype=float).tolist()
    return out


def rank(rows: list[dict[str, Any]], field: str) -> list[str]:
    """Instrument keys ordered by a table field, highest first, unknowns last."""
    known = [r for r in rows if r.get(field) is not None and np.isfinite(r[field])]
    known.sort(key=lambda r: r[field], reverse=True)
    return [r["key"] for r in known] + [r["key"] for r in rows if r not in known]
