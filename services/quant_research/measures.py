"""Descriptive statistics and interval estimates shared by every section.

Every figure carries its sample size, and a proportion carries its Wilson
interval, because a percentage over twelve sessions and one over twelve
hundred read the same on a screen and mean very different things.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd
from scipy import stats

PERCENTILES: tuple[int, ...] = (1, 5, 10, 25, 50, 75, 90, 95, 99)
Z_95 = 1.959963984540054
#: Most points a chart series carries; a longer one is thinned evenly.
MAX_POINTS = 3000


def finite(values: Any) -> np.ndarray:
    """The values as floats, without NaN or infinity."""
    data = np.asarray(values, dtype=float)
    return data[np.isfinite(data)]


def summary(values: Any) -> dict[str, Any]:
    """Count, centre, spread, extremes, percentiles and shape of a sample."""
    data = finite(values)
    n = int(data.size)
    if n == 0:
        return {"n": 0}
    std = float(data.std(ddof=1)) if n > 1 else None
    return {
        "n": n,
        "mean": float(data.mean()),
        "median": float(np.median(data)),
        "std": std,
        "variance": std * std if std is not None else None,
        "min": float(data.min()),
        "max": float(data.max()),
        "skew": float(stats.skew(data, bias=False)) if n > 2 else None,
        "excess_kurtosis": float(stats.kurtosis(data, bias=False)) if n > 3 else None,
        "percentiles": {str(q): float(np.percentile(data, q)) for q in PERCENTILES},
    }


def wilson(successes: int, n: int, z: float = Z_95) -> tuple[float | None, float | None]:
    """Wilson score interval for a proportion, as fractions."""
    if n <= 0:
        return None, None
    p = successes / n
    denom = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return max(0.0, centre - half), min(1.0, centre + half)


def proportion(successes: int, n: int) -> dict[str, Any]:
    """A count out of a sample, as a percentage with its 95% interval."""
    low, high = wilson(successes, n)
    return {
        "count": int(successes),
        "n": int(n),
        "pct": successes / n * 100.0 if n else None,
        "ci_low": low * 100.0 if low is not None else None,
        "ci_high": high * 100.0 if high is not None else None,
    }


def histogram(values: Any, bins: int = 40) -> dict[str, Any]:
    """Bin centres, counts and the bin width of a sample."""
    data = finite(values)
    if data.size == 0:
        return {"centers": [], "counts": [], "width": None}
    counts, edges = np.histogram(data, bins=bins)
    centers = (edges[:-1] + edges[1:]) / 2.0
    return {
        "centers": centers.tolist(),
        "counts": counts.astype(int).tolist(),
        "width": float(edges[1] - edges[0]),
    }


def thin(series: pd.Series, max_points: int = MAX_POINTS) -> pd.Series:
    """Every k-th point of a long series, always keeping the last one."""
    clean = series.dropna()
    if len(clean) <= max_points:
        return clean
    step = math.ceil(len(clean) / max_points)
    picked = clean.iloc[::step]
    if picked.index[-1] != clean.index[-1]:
        picked = pd.concat([picked, clean.iloc[-1:]])
    return picked


def stamps(index: pd.Index) -> list[str]:
    """Index labels as ISO strings; dates without a time print as dates."""
    out: list[str] = []
    for stamp in pd.DatetimeIndex(index):
        midnight = stamp.hour == 0 and stamp.minute == 0 and stamp.second == 0
        out.append(stamp.date().isoformat() if midnight else stamp.isoformat(timespec="minutes"))
    return out


def line(series: pd.Series, max_points: int = MAX_POINTS) -> dict[str, list[Any]]:
    """A series as x and y lists, thinned for a chart."""
    picked = thin(series, max_points)
    return {"x": stamps(picked.index), "y": picked.astype(float).tolist()}


def percentile_rank(history: Any, value: float) -> float | None:
    """Share of the history at or below the value, in percent."""
    data = finite(history)
    if data.size == 0 or not math.isfinite(value):
        return None
    return float(stats.percentileofscore(data, value, kind="weak"))


def expanding_rank(series: pd.Series, min_periods: int) -> pd.Series:
    """Each value's percentile among the values up to and including it.

    Uses only what was known at each point, so a regime built from it never
    looks ahead. A Fenwick tree over the values' global ranks keeps it
    n log n, which matters for two years of minute candles.
    """
    values = series.to_numpy(dtype=float)
    out = np.full(values.size, np.nan)
    present = np.flatnonzero(np.isfinite(values))
    if present.size == 0:
        return pd.Series(out, index=series.index)
    ordered = np.unique(values[present])
    tree = np.zeros(ordered.size + 1, dtype=np.int64)
    for count, i in enumerate(present, start=1):
        slot = int(np.searchsorted(ordered, values[i])) + 1
        position = slot
        while position <= ordered.size:
            tree[position] += 1
            position += position & -position
        if count >= min_periods:
            at_or_below = 0
            position = slot
            while position > 0:
                at_or_below += int(tree[position])
                position -= position & -position
            out[i] = at_or_below / count * 100.0
    return pd.Series(out, index=series.index)
