"""Gaps and ranges on session candles.

A gap is the open against the previous session's close, counted when it
exceeds the threshold. A gap up is filled when the session's low reaches the
previous close; a gap down when its high does. Partial fill is how much of
the gap the session took back, capped at 100%. Continuation is a session that
closes beyond its open in the gap's direction; reversal is one that closes
back past the previous close. All of these use only that session's candle,
so time to fill, which needs minute candles, is not measured here.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from scipy import stats

from services.quant_research.measures import expanding_rank, histogram, proportion, summary
from services.quant_research.single import WEEKDAYS

SIZE_BUCKETS: tuple[tuple[float, float], ...] = (
    (0.0, 0.5),
    (0.5, 1.0),
    (1.0, 2.0),
    (2.0, math.inf),
)
RANGE_THRESHOLDS_PCT: tuple[float, ...] = (0.5, 1.0, 1.5, 2.0, 3.0, 5.0)
RANGE_MULTIPLES: tuple[float, ...] = (0.5, 1.0, 1.5, 2.0)
REGIME_WINDOW = 20


def gap_frame(frame: pd.DataFrame) -> pd.DataFrame:
    """Each session's gap and what the session did with it."""
    prev = frame["close"].shift(1)
    gap_pct = (frame["open"] / prev - 1.0) * 100.0
    size = (frame["open"] - prev).abs()
    up = frame["open"] > prev
    taken_back = np.where(up, frame["open"] - frame["low"], frame["high"] - frame["open"])
    fill_pct = np.minimum(1.0, taken_back / size.where(size > 0)) * 100.0
    filled = np.where(up, frame["low"] <= prev, frame["high"] >= prev)
    continued = np.where(up, frame["close"] > frame["open"], frame["close"] < frame["open"])
    reversed_ = np.where(up, frame["close"] < prev, frame["close"] > prev)
    returns = frame["close"].pct_change()
    vol = returns.rolling(REGIME_WINDOW, min_periods=REGIME_WINDOW).std()
    # The regime a gap opens into is judged on volatility up to the previous close.
    regime_rank = expanding_rank(vol, REGIME_WINDOW).shift(1)
    return pd.DataFrame(
        {
            "gap_pct": gap_pct,
            "up": up,
            "fill_pct": fill_pct,
            "filled": filled,
            "continued": continued,
            "reversed": reversed_,
            "range_pct": (frame["high"] - frame["low"]) / prev * 100.0,
            "regime": pd.cut(
                regime_rank, [-0.1, 33.3, 66.7, 100.1], labels=["Low", "Normal", "High"]
            ),
        },
        index=frame.index,
    ).iloc[1:]


def _outcomes(part: pd.DataFrame) -> dict[str, Any]:
    n = len(part)
    return {
        "n": n,
        "filled": proportion(int(part["filled"].sum()), n),
        "continued": proportion(int(part["continued"].sum()), n),
        "reversed": proportion(int(part["reversed"].sum()), n),
        "mean_fill_pct": float(part["fill_pct"].mean()) if n else None,
        "mean_gap_pct": float(part["gap_pct"].mean()) if n else None,
    }


def gap_report(frame: pd.DataFrame, threshold_pct: float) -> dict[str, Any]:
    """Gap frequency, size, fill, continuation and reversal, split several ways."""
    gaps = gap_frame(frame)
    sessions = len(gaps)
    big = gaps[gaps["gap_pct"].abs() >= threshold_pct]
    out: dict[str, Any] = {
        "threshold_pct": threshold_pct,
        "sessions": sessions,
        "all_gaps_pct": summary(gaps["gap_pct"]),
        "histogram": histogram(gaps["gap_pct"], 50),
    }
    for side, mask in (("up", big["up"]), ("down", ~big["up"])):
        part = big[mask]
        out[side] = {
            "frequency": proportion(len(part), sessions),
            **_outcomes(part),
            "size_pct": summary(part["gap_pct"].abs()),
            "by_size": [
                {
                    "from": low,
                    "to": None if math.isinf(high) else high,
                    **_outcomes(
                        part[
                            (part["gap_pct"].abs() >= max(low, threshold_pct))
                            & (part["gap_pct"].abs() < high)
                        ]
                    ),
                }
                for low, high in SIZE_BUCKETS
                if high > threshold_pct
            ],
            "by_weekday": [
                {
                    "weekday": WEEKDAYS[d],
                    **_outcomes(part[pd.DatetimeIndex(part.index).dayofweek == d]),
                }
                for d in range(5)
            ],
            "by_regime": [
                {"regime": name, **_outcomes(part[part["regime"] == name])}
                for name in ("Low", "Normal", "High")
            ],
        }
    if len(big) > 5:
        rho, p = stats.spearmanr(big["gap_pct"].abs(), big["range_pct"], nan_policy="omit")
        out["size_vs_range"] = {"spearman": float(rho), "p_value": float(p), "n": len(big)}
    return out


def _period_ranges(frame: pd.DataFrame, rule: str) -> pd.Series:
    grouped = frame.resample(rule)
    high, low, first = grouped["high"].max(), grouped["low"].min(), grouped["open"].first()
    return ((high - low) / first * 100.0).dropna()


def range_report(frame: pd.DataFrame, window: int) -> dict[str, Any]:
    """Session, weekly and monthly ranges, expansion against recent ranges, and breakouts."""
    points = frame["high"] - frame["low"]
    pct = points / frame["open"] * 100.0
    average = points.rolling(window, min_periods=window).mean().shift(1)
    expansion = (points / average).dropna()
    median_points = float(points.median())
    prev_high, prev_low = frame["high"].shift(1), frame["low"].shift(1)
    linked = prev_high.notna()
    n = int(linked.sum())
    above = (frame["high"] > prev_high) & linked
    below = (frame["low"] < prev_low) & linked
    current = float(pct.iloc[-1]) if len(pct) else None
    return {
        "window": window,
        "session_pct": summary(pct),
        "session_points": summary(points),
        "weekly_pct": summary(_period_ranges(frame, "W-FRI")),
        "monthly_pct": summary(_period_ranges(frame, "ME")),
        "histogram": histogram(pct, 40),
        "current_pct": current,
        "current_percentile": (
            float(stats.percentileofscore(pct.dropna(), current, kind="weak"))
            if current is not None
            else None
        ),
        "expansion": {
            "summary": summary(expansion),
            "current": float(expansion.iloc[-1]) if len(expansion) else None,
            "expanded": proportion(int((expansion > 1.5).sum()), len(expansion)),
            "contracted": proportion(int((expansion < 0.5).sum()), len(expansion)),
        },
        "exceed_pct": [
            {"threshold": t, **proportion(int((pct > t).sum()), int(pct.notna().sum()))}
            for t in RANGE_THRESHOLDS_PCT
        ],
        "exceed_points": [
            {
                "multiple": m,
                "threshold": m * median_points,
                **proportion(int((points > m * median_points).sum()), int(points.notna().sum())),
            }
            for m in RANGE_MULTIPLES
        ],
        "breakouts": {
            "above_previous_high": proportion(int(above.sum()), n),
            "below_previous_low": proportion(int(below.sum()), n),
            "both": proportion(int((above & below).sum()), n),
            "inside": proportion(int((~above & ~below & linked).sum()), n),
        },
    }
