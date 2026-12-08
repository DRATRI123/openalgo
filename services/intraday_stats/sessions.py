"""Turn 1-minute candles into a grid of trading sessions by minute of the session.

The NSE cash and index session runs 09:15 to 15:30 IST. A 1-minute candle is
stamped with the minute it opens, so the session holds 375 candles, 09:15 to
15:29; the 15:29 candle closes at 15:30.

A missing candle stays missing (NaN) in the grid. It is never filled with a
zero or a carried-forward price, because an average over a filled minute would
count a price nobody traded at. A candle with a non-positive or inconsistent
price is treated as missing too.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

import numpy as np
import pandas as pd

SESSION_START_MINUTE = 9 * 60 + 15
SESSION_MINUTES = 375
IST = "Asia/Kolkata"

#: A session with fewer candles than this share of the 375 is left out by
#: default: a half-day or a broken download would drag every average.
DEFAULT_MIN_COVERAGE = 0.9

QUALITY_COMPLETE = "complete"
QUALITY_GAPS = "gaps"
QUALITY_PARTIAL = "partial"
QUALITY_NO_OPEN = "no_open"
QUALITY_HOLIDAY = "holiday"
USABLE_QUALITIES = (QUALITY_COMPLETE, QUALITY_GAPS)


def minute_labels() -> list[str]:
    """The session's minute labels, "09:15" to "15:29"."""
    return [
        f"{(SESSION_START_MINUTE + i) // 60:02d}:{(SESSION_START_MINUTE + i) % 60:02d}"
        for i in range(SESSION_MINUTES)
    ]


def minute_index(label: str) -> int | None:
    """The grid index of an "HH:MM" label, or None if it is outside the session."""
    try:
        hours, minutes = (int(part) for part in label.split(":"))
    except ValueError:
        return None
    index = hours * 60 + minutes - SESSION_START_MINUTE
    return index if 0 <= index < SESSION_MINUTES else None


@dataclass
class SessionGrid:
    """Candles laid out one row per trading date, one column per session minute."""

    dates: list[date]
    open: np.ndarray
    high: np.ndarray
    low: np.ndarray
    close: np.ndarray
    volume: np.ndarray
    quality: list[str]
    candles: np.ndarray
    off_grid: int = 0
    duplicates: int = 0
    invalid: int = 0
    quality_counts: dict[str, int] = field(default_factory=dict)

    @property
    def size(self) -> int:
        return len(self.dates)

    def usable(self) -> np.ndarray:
        """Rows whose quality allows them into an average."""
        return np.array([q in USABLE_QUALITIES for q in self.quality], dtype=bool)

    def row_of(self, day: date) -> int | None:
        try:
            return self.dates.index(day)
        except ValueError:
            return None


def _empty_grid() -> SessionGrid:
    shape = (0, SESSION_MINUTES)
    return SessionGrid(
        dates=[],
        open=np.empty(shape),
        high=np.empty(shape),
        low=np.empty(shape),
        close=np.empty(shape),
        volume=np.empty(shape),
        quality=[],
        candles=np.empty(0, dtype=int),
    )


def _to_ist(timestamps: pd.Series) -> pd.DatetimeIndex:
    """Epoch seconds, epoch milliseconds or date-time text, as IST times."""
    if pd.api.types.is_numeric_dtype(timestamps):
        values = timestamps.astype("int64")
        unit = "ms" if len(values) and values.abs().max() > 10**11 else "s"
        stamps = pd.to_datetime(values, unit=unit, utc=True)
    else:
        stamps = pd.to_datetime(timestamps, utc=False)
        if stamps.dt.tz is None:
            stamps = stamps.dt.tz_localize(IST)
    return pd.DatetimeIndex(stamps).tz_convert(IST)


def _classify(candles: int, has_open: bool, holiday: bool, min_coverage: float) -> str:
    if holiday:
        return QUALITY_HOLIDAY
    if not has_open:
        return QUALITY_NO_OPEN
    if candles < min_coverage * SESSION_MINUTES:
        return QUALITY_PARTIAL
    return QUALITY_COMPLETE if candles == SESSION_MINUTES else QUALITY_GAPS


def build_grid(
    candles: pd.DataFrame,
    holidays: set[date] | frozenset[date] = frozenset(),
    min_coverage: float = DEFAULT_MIN_COVERAGE,
) -> SessionGrid:
    """Lay 1-minute candles out as sessions.

    Args:
        candles: Columns timestamp, open, high, low, close and optionally volume.
        holidays: Exchange holidays; a date with candles on one is marked
            ``holiday`` and left out, since its candles are a special session
            or bad data.
        min_coverage: The share of the 375 minutes a session needs to be used.

    Returns:
        The grid, with each session's quality and what was dropped on the way.
    """
    if candles is None or candles.empty:
        return _empty_grid()

    frame = candles.copy()
    if "volume" not in frame.columns:
        frame["volume"] = np.nan
    stamps = _to_ist(frame["timestamp"])
    frame["date"] = stamps.date
    frame["index"] = stamps.hour * 60 + stamps.minute - SESSION_START_MINUTE
    frame["second"] = stamps.second

    on_grid = (frame["second"] == 0) & frame["index"].between(0, SESSION_MINUTES - 1)
    off_grid = int((~on_grid).sum())
    frame = frame[on_grid]

    prices = frame[["open", "high", "low", "close"]].astype(float)
    valid = (
        (prices > 0).all(axis=1)
        & prices.notna().all(axis=1)
        & (prices["high"] >= prices[["open", "close", "low"]].max(axis=1))
        & (prices["low"] <= prices[["open", "close"]].min(axis=1))
    )
    invalid = int((~valid).sum())
    frame = frame[valid]

    before = len(frame)
    frame = frame.drop_duplicates(subset=["date", "index"], keep="last")
    duplicates = before - len(frame)

    if frame.empty:
        grid = _empty_grid()
        grid.off_grid, grid.invalid, grid.duplicates = off_grid, invalid, duplicates
        return grid

    dates = sorted(frame["date"].unique())
    row = {day: i for i, day in enumerate(dates)}
    rows = frame["date"].map(row).to_numpy()
    cols = frame["index"].to_numpy(dtype=int)

    def layer(column: str) -> np.ndarray:
        matrix = np.full((len(dates), SESSION_MINUTES), np.nan)
        matrix[rows, cols] = frame[column].to_numpy(dtype=float)
        return matrix

    grid = SessionGrid(
        dates=list(dates),
        open=layer("open"),
        high=layer("high"),
        low=layer("low"),
        close=layer("close"),
        volume=layer("volume"),
        quality=[],
        candles=np.zeros(len(dates), dtype=int),
        off_grid=off_grid,
        duplicates=duplicates,
        invalid=invalid,
    )
    grid.candles = np.sum(~np.isnan(grid.close), axis=1)
    has_open = ~np.isnan(grid.open[:, 0])
    grid.quality = [
        _classify(int(grid.candles[i]), bool(has_open[i]), day in holidays, min_coverage)
        for i, day in enumerate(dates)
    ]
    counts: dict[str, int] = {}
    for quality in grid.quality:
        counts[quality] = counts.get(quality, 0) + 1
    grid.quality_counts = counts
    return grid
