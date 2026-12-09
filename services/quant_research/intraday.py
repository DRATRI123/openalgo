"""Intraday behaviour by time of day, and the latest session against its history.

A slot is a candle's start time (09:15, 09:16, ...). Only slots inside the
exchange's regular session are used, and a slot is listed only when at least
half the sessions printed it, so a stray candle never becomes a row. A
session contributes to a slot only if it has that candle: nothing is filled.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd

from services.quant_research.measures import proportion, summary

MIN_SLOT_SHARE = 0.5
OPENING_MINUTES: tuple[int, ...] = (5, 15, 30, 60)
FORMATION_BUCKET = 15
ANOMALY_Z = 2.0


def _minutes(index: pd.DatetimeIndex) -> np.ndarray:
    return np.asarray(index.hour * 60 + index.minute, dtype=int)


def in_session(frame: pd.DataFrame, session: tuple[int, int] | None) -> pd.DataFrame:
    """Candles that start inside the regular session, when the exchange's is known."""
    if session is None:
        return frame
    minute = _minutes(pd.DatetimeIndex(frame.index))
    return frame[(minute >= session[0]) & (minute < session[1])]


def _label(minute: int) -> str:
    return f"{minute // 60:02d}:{minute % 60:02d}"


def slot_table(frame: pd.DataFrame) -> list[dict[str, Any]]:
    """Statistics of each time-of-day slot across the sessions that printed it."""
    index = pd.DatetimeIndex(frame.index)
    data = pd.DataFrame(
        {
            "slot": _minutes(index),
            "day": index.normalize(),
            "move": (frame["close"] / frame["open"] - 1.0) * 100.0,
            "points": frame["close"] - frame["open"],
            "range": (frame["high"] - frame["low"]) / frame["open"] * 100.0,
            "volume": frame["volume"].astype(float),
        }
    )
    sessions = data["day"].nunique()
    has_volume = bool((data["volume"].fillna(0) > 0).any())
    rows = []
    for slot, part in data.groupby("slot"):
        n = len(part)
        if n < MIN_SLOT_SHARE * sessions:
            continue
        move = part["move"].to_numpy()
        row: dict[str, Any] = {
            "time": _label(int(slot)),
            "n": n,
            "mean_pct": float(move.mean()),
            "median_pct": float(np.median(move)),
            "std_pct": float(move.std(ddof=1)) if n > 1 else None,
            "mean_abs_pct": float(np.abs(move).mean()),
            "mean_points": float(part["points"].mean()),
            "mean_range_pct": float(part["range"].mean()),
            "median_range_pct": float(part["range"].median()),
            "max_up_pct": float(move.max()),
            "max_down_pct": float(move.min()),
            "up": proportion(int((move > 0).sum()), n),
            "down_pct": float((move < 0).mean() * 100.0),
        }
        if has_volume:
            row["mean_volume"] = float(part["volume"].mean())
            row["median_volume"] = float(part["volume"].median())
        rows.append(row)
    return rows


def _paths(frame: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Per session and slot: move from the session's open, and from the previous close."""
    index = pd.DatetimeIndex(frame.index)
    day = index.normalize()
    first_open = frame["open"].groupby(day).transform("first")
    session_close = frame["close"].groupby(day).last()
    prev_close = session_close.shift(1).reindex(day).to_numpy()
    from_open = pd.DataFrame(
        {"day": day, "slot": _minutes(index), "value": (frame["close"] / first_open - 1) * 100}
    )
    from_prev = pd.DataFrame(
        {
            "day": day,
            "slot": _minutes(index),
            "value": (frame["close"].to_numpy() / prev_close - 1) * 100,
        }
    )
    return (
        from_open.pivot_table(index="day", columns="slot", values="value"),
        from_prev.pivot_table(index="day", columns="slot", values="value"),
    )


def latest_against_history(frame: pd.DataFrame, slots: list[str]) -> dict[str, Any]:
    """The latest session's path from its open against every earlier session's.

    The latest session is excluded from the history it is compared with.
    """
    from_open, from_prev = _paths(frame)
    if len(from_open) < 3:
        return {"available": False}
    latest_day = from_open.index[-1]
    history, today = from_open.iloc[:-1], from_open.iloc[-1]
    wanted = [int(t[:2]) * 60 + int(t[3:]) for t in slots]
    rows = []
    for slot in wanted:
        if slot not in history.columns:
            continue
        past = history[slot].dropna().to_numpy()
        value = today.get(slot, np.nan)
        mean = float(past.mean()) if past.size else None
        std = float(past.std(ddof=1)) if past.size > 1 else None
        z = (value - mean) / std if std and mean is not None and math.isfinite(value) else None
        rank = float((past <= value).mean() * 100.0) if past.size and math.isfinite(value) else None
        prev_past = from_prev.iloc[:-1][slot].dropna() if slot in from_prev.columns else None
        rows.append(
            {
                "time": _label(slot),
                "today": float(value) if math.isfinite(value) else None,
                "mean": mean,
                "median": float(np.median(past)) if past.size else None,
                "p10": float(np.percentile(past, 10)) if past.size else None,
                "p90": float(np.percentile(past, 90)) if past.size else None,
                "z": z,
                "percentile": rank,
                "anomaly": bool(z is not None and abs(z) > ANOMALY_Z),
                "mean_from_prev_close": (
                    float(prev_past.mean()) if prev_past is not None and len(prev_past) else None
                ),
                "n": int(past.size),
            }
        )
    return {
        "available": True,
        "session": latest_day.date().isoformat(),
        "history_sessions": len(history),
        "rows": rows,
        "anomalies": sum(1 for row in rows if row["anomaly"]),
    }


def opening_ranges(frame: pd.DataFrame) -> list[dict[str, Any]]:
    """The first N minutes' range, and how often the rest of the day broke it."""
    index = pd.DatetimeIndex(frame.index)
    day = index.normalize()
    start = pd.Series(index, index=index).groupby(day).transform("min")
    elapsed = (pd.Series(index, index=index) - start).dt.total_seconds().to_numpy() / 60.0
    rows = []
    for minutes in OPENING_MINUTES:
        opening = frame[elapsed < minutes]
        rest = frame[elapsed >= minutes]
        if opening.empty or rest.empty:
            continue
        o_day = pd.DatetimeIndex(opening.index).normalize()
        r_day = pd.DatetimeIndex(rest.index).normalize()
        top = opening["high"].groupby(o_day).max()
        bottom = opening["low"].groupby(o_day).min()
        first_open = opening["open"].groupby(o_day).first()
        later_high = rest["high"].groupby(r_day).max().reindex(top.index)
        later_low = rest["low"].groupby(r_day).min().reindex(top.index)
        both = later_high.notna()
        above = (later_high > top) & both
        below = (later_low < bottom) & both
        n = int(both.sum())
        rows.append(
            {
                "minutes": minutes,
                "sessions": n,
                "range_points": summary(top - bottom),
                "range_pct": summary((top - bottom) / first_open * 100.0),
                "broke_above": proportion(int(above.sum()), n),
                "broke_below": proportion(int(below.sum()), n),
                "broke_both": proportion(int((above & below).sum()), n),
                "held": proportion(int((~above & ~below & both).sum()), n),
            }
        )
    return rows


def formation_times(frame: pd.DataFrame) -> dict[str, Any]:
    """When each session's high and low printed, in 15-minute buckets."""
    index = pd.DatetimeIndex(frame.index)
    day = index.normalize()
    minute = pd.Series(_minutes(index), index=index)
    high_at = minute.loc[frame["high"].groupby(day).idxmax()].to_numpy()
    low_at = minute.loc[frame["low"].groupby(day).idxmin()].to_numpy()
    sessions = high_at.size
    first = int(min(high_at.min(), low_at.min()))
    buckets = sorted(
        {
            first + (m - first) // FORMATION_BUCKET * FORMATION_BUCKET
            for m in np.concatenate([high_at, low_at])
        }
    )

    def share(times: np.ndarray, bucket: int) -> float:
        inside = (times >= bucket) & (times < bucket + FORMATION_BUCKET)
        return float(inside.mean() * 100.0)

    return {
        "sessions": sessions,
        "bucket_minutes": FORMATION_BUCKET,
        "buckets": [_label(b) for b in buckets],
        "high_pct": [share(high_at, b) for b in buckets],
        "low_pct": [share(low_at, b) for b in buckets],
        "high_first": proportion(int((high_at < low_at).sum()), sessions),
    }


def report(frame: pd.DataFrame, session: tuple[int, int] | None) -> dict[str, Any]:
    """The intraday section."""
    usable = in_session(frame, session)
    if usable.empty:
        return {"available": False}
    slots = slot_table(usable)
    return {
        "available": True,
        "sessions": int(pd.DatetimeIndex(usable.index).normalize().nunique()),
        "session_known": session is not None,
        "slots": slots,
        "latest": latest_against_history(usable, [row["time"] for row in slots]),
        "opening_ranges": opening_ranges(usable),
        "formation": formation_times(usable),
        "has_volume": bool((usable["volume"].fillna(0) > 0).any()),
    }
