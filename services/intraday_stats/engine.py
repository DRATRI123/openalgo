"""The statistics behind the Intraday Average tool.

Movement is measured from each session's own 09:15 opening price, in points
(close minus open) and in percent ((close / open - 1) x 100), and the two are
averaged separately. Raw prices from different years are not averaged for the
comparison, because the index level moves over the years; the average price
per minute is reported only as a reference column.

Each minute's statistics use the sessions that have a candle at that minute,
and say how many that was. A missing candle is skipped, never counted as zero.
"""

from __future__ import annotations

import warnings
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date
from typing import Any

import numpy as np

from services.intraday_stats.sessions import SESSION_MINUTES, SessionGrid, minute_labels

LABELS = minute_labels()

#: Session windows as (name, first minute index, last minute index). Movement in
#: a window runs from the open of its first candle to the close of its last.
WINDOWS: tuple[tuple[str, int, int], ...] = (
    ("Opening candle (09:15)", 0, 0),
    ("First 5 minutes", 0, 4),
    ("First 15 minutes", 0, 14),
    ("First 30 minutes", 0, 29),
    ("First 60 minutes", 0, 59),
    ("09:15 to 10:00", 0, 44),
    ("10:00 to 11:00", 45, 104),
    ("11:00 to 12:00", 105, 164),
    ("12:00 to 13:00", 165, 224),
    ("13:00 to 14:00", 225, 284),
    ("14:00 to 15:00", 285, 344),
    ("15:00 to 15:30", 345, 374),
    ("Whole session", 0, 374),
)

STAT_KEYS = (
    "mean",
    "median",
    "min",
    "max",
    "std",
    "p25",
    "p75",
    "p90",
    "count",
    "positive",
    "negative",
    "positive_pct",
    "negative_pct",
)


@contextmanager
def _quiet() -> Iterator[None]:
    """numpy warns on a column with no values; that minute's answer is NaN, as intended."""
    with warnings.catch_warnings(), np.errstate(invalid="ignore", divide="ignore"):
        warnings.simplefilter("ignore", RuntimeWarning)
        yield


@dataclass(frozen=True)
class Movement:
    """Movement from the 09:15 open for a set of sessions."""

    points: np.ndarray
    percent: np.ndarray
    baseline: np.ndarray


def movement(grid: SessionGrid, rows: np.ndarray) -> Movement:
    """Each session's close at every minute, as movement from its 09:15 open."""
    baseline = grid.open[rows, 0]
    close = grid.close[rows]
    with _quiet():
        points = close - baseline[:, None]
        percent = (close / baseline[:, None] - 1.0) * 100.0
    return Movement(points=points, percent=percent, baseline=baseline)


def minute_stats(values: np.ndarray) -> dict[str, np.ndarray]:
    """Per-minute statistics across sessions; rows are sessions, columns minutes."""
    present = ~np.isnan(values)
    count = present.sum(axis=0)
    with _quiet():
        positive = np.sum(values > 0, axis=0)
        negative = np.sum(values < 0, axis=0)
        std = np.nanstd(values, axis=0, ddof=1)
        std[count < 2] = np.nan
        return {
            "mean": np.nanmean(values, axis=0),
            "median": np.nanmedian(values, axis=0),
            "min": np.nanmin(values, axis=0) if values.size else np.full(values.shape[1], np.nan),
            "max": np.nanmax(values, axis=0) if values.size else np.full(values.shape[1], np.nan),
            "std": std,
            "p25": np.nanpercentile(values, 25, axis=0),
            "p75": np.nanpercentile(values, 75, axis=0),
            "p90": np.nanpercentile(values, 90, axis=0),
            "count": count.astype(float),
            "positive": positive.astype(float),
            "negative": negative.astype(float),
            "positive_pct": np.where(count > 0, positive / np.maximum(count, 1) * 100.0, np.nan),
            "negative_pct": np.where(count > 0, negative / np.maximum(count, 1) * 100.0, np.nan),
        }


def price_averages(grid: SessionGrid, rows: np.ndarray) -> dict[str, np.ndarray]:
    """Average open, high, low and close per minute, a reference only (see module notes)."""
    with _quiet():
        return {
            name: np.nanmean(getattr(grid, name)[rows], axis=0)
            if rows.any()
            else np.full(SESSION_MINUTES, np.nan)
            for name in ("open", "high", "low", "close")
        }


def _summary(values: np.ndarray) -> dict[str, float]:
    values = values[~np.isnan(values)]
    if values.size == 0:
        return {"mean": np.nan, "median": np.nan, "positive_pct": np.nan, "count": 0.0}
    return {
        "mean": float(values.mean()),
        "median": float(np.median(values)),
        "positive_pct": float((values > 0).mean() * 100.0),
        "count": float(values.size),
    }


def window_moves(
    open_: np.ndarray, close: np.ndarray, first: int, last: int
) -> tuple[np.ndarray, np.ndarray]:
    """Points and percent moved in a window, per session."""
    start = open_[:, first]
    with _quiet():
        points = close[:, last] - start
        percent = points / start * 100.0
    return points, percent


def window_stats(grid: SessionGrid, rows: np.ndarray) -> list[dict[str, Any]]:
    """Average movement in each session window."""
    open_, close = grid.open[rows], grid.close[rows]
    result = []
    for name, first, last in WINDOWS:
        points, percent = window_moves(open_, close, first, last)
        result.append(
            {
                "window": name,
                "start": LABELS[first],
                "end": LABELS[last],
                "points": _summary(points),
                "percent": _summary(percent),
            }
        )
    return result


def _realised_volatility(close: np.ndarray, upto: int) -> np.ndarray:
    """Per-session standard deviation of 1-minute returns to ``upto``, scaled to a day, in percent."""
    segment = close[:, : upto + 1]
    with _quiet():
        returns = np.diff(segment, axis=1) / segment[:, :-1] * 100.0
        counts = np.sum(~np.isnan(returns), axis=1)
        vol = np.nanstd(returns, axis=1, ddof=1) * np.sqrt(SESSION_MINUTES - 1)
    vol[counts < 5] = np.nan
    return vol


def _label_of(index: float) -> str | None:
    if np.isnan(index):
        return None
    return LABELS[int(round(index))]


def day_stats(grid: SessionGrid, rows: np.ndarray) -> dict[str, Any]:
    """Session-level averages: high and low times, range, gap, volatility, close."""
    indices = np.flatnonzero(rows)
    if indices.size == 0:
        return {"sessions": 0}
    high, low = grid.high[indices], grid.low[indices]
    open0 = grid.open[indices, 0]
    with _quiet():
        high_at = np.array(
            [np.nanargmax(r) if not np.isnan(r).all() else np.nan for r in high], dtype=float
        )
        low_at = np.array(
            [np.nanargmin(r) if not np.isnan(r).all() else np.nan for r in low], dtype=float
        )
        day_range = np.nanmax(high, axis=1) - np.nanmin(low, axis=1)
        range_pct = day_range / open0 * 100.0

    last_close = np.array([_last_value(grid.close[i]) for i in indices])
    closing_points = last_close - open0
    closing_pct = closing_points / open0 * 100.0

    gaps = np.full(indices.size, np.nan)
    for n, i in enumerate(indices):
        if i > 0 and (grid.dates[i] - grid.dates[i - 1]).days <= 5:
            previous = _last_value(grid.close[i - 1])
            gaps[n] = open0[n] - previous
    gap_pct = gaps / (open0 - gaps) * 100.0

    vol = _realised_volatility(grid.close[indices], SESSION_MINUTES - 1)

    def avg(values: np.ndarray) -> float:
        values = values[~np.isnan(values)]
        return float(values.mean()) if values.size else float("nan")

    def med(values: np.ndarray) -> float:
        values = values[~np.isnan(values)]
        return float(np.median(values)) if values.size else float("nan")

    return {
        "sessions": int(indices.size),
        "high_time_mean": _label_of(avg(high_at)),
        "high_time_median": _label_of(med(high_at)),
        "low_time_mean": _label_of(avg(low_at)),
        "low_time_median": _label_of(med(low_at)),
        "range_points": avg(day_range),
        "range_percent": avg(range_pct),
        "gap_points": avg(gaps),
        "gap_percent": avg(gap_pct),
        "gap_sessions": int(np.sum(~np.isnan(gaps))),
        "volatility_percent": avg(vol),
        "closing_points": avg(closing_points),
        "closing_percent": avg(closing_pct),
        "closing_positive_pct": float(np.mean(closing_points[~np.isnan(closing_points)] > 0) * 100)
        if np.any(~np.isnan(closing_points))
        else float("nan"),
    }


def _last_value(row: np.ndarray) -> float:
    present = np.flatnonzero(~np.isnan(row))
    return float(row[present[-1]]) if present.size else float("nan")


def percentile_position(values_at_minute: np.ndarray, today: float) -> float:
    """The share of historical sessions at or below today's movement, in percent."""
    values = values_at_minute[~np.isnan(values_at_minute)]
    if values.size == 0 or np.isnan(today):
        return float("nan")
    return float(np.mean(values <= today) * 100.0)


@dataclass(frozen=True)
class Today:
    """The compared session's own path, from its 09:15 open."""

    date: date
    open: np.ndarray
    high: np.ndarray
    low: np.ndarray
    close: np.ndarray
    points: np.ndarray
    percent: np.ndarray
    last_index: int | None


def today_path(
    day: date, open_: np.ndarray, high: np.ndarray, low: np.ndarray, close: np.ndarray
) -> Today:
    """Movement of one session from its own 09:15 open; ``last_index`` is its latest candle."""
    baseline = open_[0]
    with _quiet():
        points = close - baseline
        percent = (close / baseline - 1.0) * 100.0
    present = np.flatnonzero(~np.isnan(close))
    return Today(
        date=day,
        open=open_,
        high=high,
        low=low,
        close=close,
        points=points,
        percent=percent,
        last_index=int(present[-1]) if present.size and not np.isnan(baseline) else None,
    )


def today_summary(
    today: Today, grid: SessionGrid, rows: np.ndarray, stats: dict[str, dict[str, np.ndarray]]
) -> dict[str, Any] | None:
    """The dashboard figures at the compared session's latest minute."""
    t = today.last_index
    if t is None:
        return None
    moves = movement(grid, rows)
    today_vol = _realised_volatility(today.close[None, :], t)[0]
    hist_vol = _realised_volatility(grid.close[rows], t)
    hist_vol = hist_vol[~np.isnan(hist_vol)]
    hist_vol_mean = float(hist_vol.mean()) if hist_vol.size else float("nan")
    with _quiet():
        return {
            "minute": LABELS[t],
            "value": float(today.close[t]),
            "open": float(today.open[0]),
            "high": float(np.nanmax(today.high[: t + 1])),
            "low": float(np.nanmin(today.low[: t + 1])),
            "points": float(today.points[t]),
            "percent": float(today.percent[t]),
            "average_points": float(stats["points"]["mean"][t]),
            "average_percent": float(stats["percent"]["mean"][t]),
            "median_points": float(stats["points"]["median"][t]),
            "difference_points": float(today.points[t] - stats["points"]["mean"][t]),
            "difference_percent": float(today.percent[t] - stats["percent"]["mean"][t]),
            "percentile_points": percentile_position(moves.points[:, t], float(today.points[t])),
            "percentile_percent": percentile_position(moves.percent[:, t], float(today.percent[t])),
            "volatility_percent": float(today_vol),
            "historical_volatility_percent": hist_vol_mean,
            "volatility_ratio": float(today_vol / hist_vol_mean)
            if hist_vol_mean and not np.isnan(today_vol)
            else float("nan"),
            "sessions_at_minute": int(stats["points"]["count"][t]),
        }


def similar_sessions(
    grid: SessionGrid, rows: np.ndarray, today: Today, upto: int, top: int = 10
) -> list[dict[str, Any]]:
    """The historical sessions whose path to ``upto`` most resembles today's.

    Paths are compared in percent from each session's own open, so a 2019
    session and a 2026 one are on the same scale. Similarity is
    ``100 x (1 - d / (d + m))``, where ``d`` is the root-mean-square gap between
    the two paths and ``m`` is today's mean absolute move (at least 0.05%):
    identical paths score 100, and a gap as large as today's own typical move
    scores 50. Correlation is reported beside it, for shape alone.
    """
    target = today.percent[: upto + 1]
    target_present = ~np.isnan(target)
    if target_present.sum() < 5:
        return []
    scale = max(float(np.nanmean(np.abs(target))), 0.05)
    indices = np.flatnonzero(rows)
    moves = movement(grid, indices)
    results = []
    for n, i in enumerate(indices):
        path = moves.percent[n, : upto + 1]
        both = target_present & ~np.isnan(path)
        if both.sum() < 0.9 * target_present.sum():
            continue
        gap = path[both] - target[both]
        rmse = float(np.sqrt(np.mean(gap**2)))
        with _quiet():
            corr = float(np.corrcoef(path[both], target[both])[0, 1])
        results.append(
            {
                "date": grid.dates[i].isoformat(),
                "weekday": grid.dates[i].strftime("%A"),
                "similarity": 100.0 * (1.0 - rmse / (rmse + scale)),
                "correlation": corr,
                "rmse_percent": rmse,
                "difference_points": float(moves.points[n, upto] - today.points[upto]),
                "difference_percent": float(moves.percent[n, upto] - today.percent[upto]),
                "close_points": _last_value(moves.points[n]),
                "close_percent": _last_value(moves.percent[n]),
                "points": moves.points[n],
                "percent": moves.percent[n],
            }
        )
    results.sort(key=lambda r: (-r["similarity"], -np.nan_to_num(r["correlation"], nan=-1.0)))
    return results[:top]
