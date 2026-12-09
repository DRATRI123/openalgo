"""Candle anatomy: what each candle did, measured in points and in percent.

Measures inside one candle (body, wicks, range, open-to-high and the rest) are
divided by that candle's open, so they need no earlier candle. Measures that
compare two candles (change, return, gap, true range) are divided by the
previous close, and on an intraday timeframe the previous candle must be in
the same session: the first candle of a session has no change and no true
range, and is the only one with a gap.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from services.quant_research.measures import histogram, proportion, summary

#: A candle is a doji when its body is at most this share of its range.
DOJI_BODY_SHARE = 0.1
#: Streak lengths whose continuation odds are reported.
MAX_STREAK_ROW = 8

FEATURES: tuple[tuple[str, str, str], ...] = (
    ("change", "Close-to-close change", "previous close"),
    ("log_return", "Log return", "previous close"),
    ("body", "Body |close - open|", "open"),
    ("upper_wick", "Upper wick", "open"),
    ("lower_wick", "Lower wick", "open"),
    ("range", "Range high - low", "open"),
    ("true_range", "True range", "previous close"),
    ("gap", "Gap open - previous close", "previous close"),
    ("open_to_high", "Open to high", "open"),
    ("open_to_low", "Open to low", "open"),
    ("high_to_close", "High to close", "open"),
    ("low_to_close", "Low to close", "open"),
)


def previous_close(frame: pd.DataFrame, intraday: bool) -> pd.Series:
    """The close a candle is compared with, or NaN across a session break."""
    prev = frame["close"].shift(1)
    if intraday:
        day = pd.Series(frame.index.normalize(), index=frame.index)
        prev = prev.where(day == day.shift(1))
    return prev


def session_gap_base(frame: pd.DataFrame, intraday: bool) -> pd.Series:
    """The previous session's close for a session's first candle, else NaN."""
    prev = frame["close"].shift(1)
    if not intraday:
        return prev
    day = pd.Series(frame.index.normalize(), index=frame.index)
    return prev.where(day != day.shift(1))


def anatomy(frame: pd.DataFrame, intraday: bool) -> pd.DataFrame:
    """Every candle's measures in points, plus the base each percentage uses."""
    o, h, low, c = (frame[col].astype(float) for col in ("open", "high", "low", "close"))
    prev = previous_close(frame, intraday)
    gap_base = session_gap_base(frame, intraday)
    true_range = pd.concat([h - low, (h - prev).abs(), (low - prev).abs()], axis=1).max(
        axis=1, skipna=False
    )
    return pd.DataFrame(
        {
            "change": c - prev,
            "log_return": np.log(c / prev),
            "body": (c - o).abs(),
            "upper_wick": h - np.maximum(o, c),
            "lower_wick": np.minimum(o, c) - low,
            "range": h - low,
            "true_range": true_range,
            "gap": o - gap_base,
            "open_to_high": h - o,
            "open_to_low": o - low,
            "high_to_close": h - c,
            "low_to_close": c - low,
            "_open": o,
            "_prev": prev,
            "_gap_base": gap_base,
        },
        index=frame.index,
    )


def _percent(parts: pd.DataFrame, name: str, base: str) -> pd.Series:
    if name == "log_return":
        return parts[name] * 100.0
    column = {"open": "_open", "previous close": "_gap_base" if name == "gap" else "_prev"}[base]
    return parts[name] / parts[column] * 100.0


def clv(frame: pd.DataFrame) -> pd.Series:
    """Close location value: +1 closes at the high, -1 at the low."""
    spread = frame["high"] - frame["low"]
    value = ((frame["close"] - frame["low"]) - (frame["high"] - frame["close"])) / spread
    return value.where(spread > 0)


def _same_session(frame: pd.DataFrame, intraday: bool) -> pd.Series:
    if not intraday:
        return pd.Series(True, index=frame.index)
    day = pd.Series(frame.index.normalize(), index=frame.index)
    return day == day.shift(1)


def candle_types(frame: pd.DataFrame, intraday: bool) -> dict[str, Any]:
    """How often each kind of candle printed, with 95% intervals."""
    o, h, low, c = (frame[col] for col in ("open", "high", "low", "close"))
    spread = h - low
    n = len(frame)
    linked = _same_session(frame, intraday) & frame["high"].shift(1).notna()
    pairs = int(linked.sum())
    inside = linked & (h < h.shift(1)) & (low > low.shift(1))
    outside = linked & (h > h.shift(1)) & (low < low.shift(1))
    doji = (spread > 0) & ((c - o).abs() <= DOJI_BODY_SHARE * spread)
    return {
        "bullish": proportion(int((c > o).sum()), n),
        "bearish": proportion(int((c < o).sum()), n),
        "unchanged": proportion(int((c == o).sum()), n),
        "doji": proportion(int(doji.sum()), n),
        "inside_bar": proportion(int(inside.sum()), pairs),
        "outside_bar": proportion(int(outside.sum()), pairs),
        "doji_body_share": DOJI_BODY_SHARE,
    }


def _runs(signs: np.ndarray, target: int) -> list[int]:
    lengths: list[int] = []
    current = 0
    for sign in signs:
        if sign == target:
            current += 1
        elif current:
            lengths.append(current)
            current = 0
    if current:
        lengths.append(current)
    return lengths


def streaks(frame: pd.DataFrame) -> dict[str, Any]:
    """Runs of bullish and of bearish candles, and the odds a run goes on.

    The odds for length k are runs that reached k + 1 out of runs that
    reached k. The run still open at the end of the data counts as reaching
    its current length only, so it never inflates the odds.
    """
    signs = np.sign((frame["close"] - frame["open"]).to_numpy(dtype=float)).astype(int)
    out: dict[str, Any] = {}
    for name, target in (("bullish", 1), ("bearish", -1)):
        lengths = _runs(signs, target)
        closed = lengths[:-1] if lengths and signs[-1] == target else lengths
        rows = []
        for k in range(1, MAX_STREAK_ROW + 1):
            reached = sum(1 for length in lengths if length >= k)
            if reached == 0:
                break
            went_on = sum(1 for length in closed if length >= k + 1)
            settled = sum(1 for length in closed if length >= k)
            rows.append({"length": k, "runs": reached, **proportion(went_on, settled)})
        current = lengths[-1] if lengths and signs[-1] == target else 0
        out[name] = {
            "runs": len(lengths),
            "longest": max(lengths) if lengths else 0,
            "mean_length": float(np.mean(lengths)) if lengths else None,
            "current": current,
            "continuation": rows,
        }
    return out


def report(frame: pd.DataFrame, intraday: bool) -> dict[str, Any]:
    """The candle anatomy section: every measure, candle types and streaks."""
    parts = anatomy(frame, intraday)
    rows = []
    for name, label, base in FEATURES:
        points = parts[name] if name != "log_return" else None
        rows.append(
            {
                "key": name,
                "label": label,
                "base": base,
                "points": summary(points) if points is not None else None,
                "percent": summary(_percent(parts, name, base)),
            }
        )
    location = clv(frame)
    range_pct = _percent(parts, "range", "open")
    return {
        "features": rows,
        "clv": summary(location),
        "clv_histogram": histogram(location, 20),
        "range_histogram": histogram(range_pct, 40),
        "types": candle_types(frame, intraday),
        "streaks": streaks(frame),
        "candles": len(frame),
    }
