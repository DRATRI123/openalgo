"""Candles from Historify, cleaned and aligned for research.

Daily candles are read in one query for every instrument. Brokers stamp a
daily candle at midnight IST, midnight UTC or the session open, so a candle's
session is its timestamp's date in IST, which all three agree on.

Nothing here fills a gap. A session one instrument lacks is left out of every
calculation that pairs it with another, and returns are taken between the
sessions both instruments traded, so a missing day never becomes a zero return
or a two-day return paired with a one-day one.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from database import historify_db

IST = ZoneInfo("Asia/Kolkata")

#: Intraday timeframes and their length in minutes. Historify stores 1-minute
#: candles and builds the others from them, anchored on each session's open.
INTRADAY_MINUTES: dict[str, int] = {
    "1m": 1,
    "2m": 2,
    "3m": 3,
    "5m": 5,
    "10m": 10,
    "15m": 15,
    "30m": 30,
    "1h": 60,
    "2h": 120,
    "4h": 240,
}
TIMEFRAMES: tuple[str, ...] = ("D", "W", "M", *INTRADAY_MINUTES)
#: Minutes in the NSE cash session, which intraday annualising assumes.
SESSION_MINUTES = 375
#: Observations a year at each timeframe, for annualising. An intraday
#: session holds ceil(375 / length) candles, the last one possibly short.
PERIODS_PER_YEAR: dict[str, float] = {
    "D": 252.0,
    "W": 52.0,
    "M": 12.0,
    **{
        name: 252.0 * math.ceil(SESSION_MINUTES / minutes)
        for name, minutes in INTRADAY_MINUTES.items()
    },
}
#: Intraday history is read one instrument at a time and kept whole in
#: memory, so its window is capped.
MAX_INTRADAY_DAYS = 731

ReturnKind = Literal["simple", "log"]
PRICE_COLUMNS = ("open", "high", "low", "close")


@dataclass(frozen=True)
class Instrument:
    """One symbol on one exchange, as Historify keys it."""

    symbol: str
    exchange: str

    @property
    def key(self) -> str:
        return f"{self.symbol}:{self.exchange}"


@dataclass
class Bars:
    """One instrument's cleaned candles, and what cleaning removed."""

    instrument: Instrument
    frame: pd.DataFrame
    removed: dict[str, int] = field(default_factory=dict)

    @property
    def close(self) -> pd.Series:
        return self.frame["close"]


def ist_dates(timestamps: pd.Series) -> pd.DatetimeIndex:
    """Each epoch-second timestamp's date in IST, as midnight timestamps."""
    stamps = pd.to_datetime(timestamps.astype("int64"), unit="s", utc=True)
    return pd.DatetimeIndex(stamps.dt.tz_convert(IST).dt.tz_localize(None).dt.normalize())


def ist_times(timestamps: pd.Series) -> pd.DatetimeIndex:
    """Each epoch-second timestamp as a naive IST date and time."""
    stamps = pd.to_datetime(timestamps.astype("int64"), unit="s", utc=True)
    return pd.DatetimeIndex(stamps.dt.tz_convert(IST).dt.tz_localize(None))


def epoch_bounds(start: date, end: date) -> tuple[int, int]:
    """Epoch seconds that cover every stamping convention for the dates given."""
    first = datetime.combine(start, time.min, IST) - timedelta(hours=12)
    last = datetime.combine(end, time.min, IST) + timedelta(hours=36)
    return int(first.timestamp()), int(last.timestamp())


def clean_bars(frame: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, int]]:
    """Drop candles no market could print, and count each kind removed.

    A candle is removed when a price is missing, zero or negative, when its
    high is below its low, or when its open or close lies outside its range.
    A session stamped twice keeps the later write.
    """
    prices = frame[list(PRICE_COLUMNS)].astype(float)
    finite = np.isfinite(prices.to_numpy()).all(axis=1)
    positive = (prices > 0).all(axis=1).to_numpy()
    tolerance = 1e-9 * prices["high"].abs()
    inside = (
        (prices["high"] >= prices["low"])
        & (prices["high"] + tolerance >= prices[["open", "close"]].max(axis=1))
        & (prices["low"] - tolerance <= prices[["open", "close"]].min(axis=1))
    ).to_numpy()
    duplicated = frame.index.duplicated(keep="last")
    removed = {
        "missing_price": int((~finite).sum()),
        "non_positive_price": int((finite & ~positive).sum()),
        "outside_range": int((finite & positive & ~inside).sum()),
        "duplicate_session": int(duplicated.sum()),
    }
    keep = finite & positive & inside & ~duplicated
    return frame[keep].sort_index(), removed


def _pairs_clause(instruments: list[Instrument]) -> tuple[str, list[object]]:
    clause = " or ".join("(symbol = ? and exchange = ?)" for _ in instruments)
    params: list[object] = []
    for item in instruments:
        params.extend([item.symbol, item.exchange])
    return clause, params


def load_daily(instruments: list[Instrument], start: date, end: date) -> dict[str, Bars]:
    """Daily candles for every instrument between two dates, in one query."""
    if not instruments:
        return {}
    first, last = epoch_bounds(start, end)
    clause, params = _pairs_clause(instruments)
    sql = f"""
        select symbol, exchange, timestamp, open, high, low, close, volume
        from market_data
        where interval = 'D' and timestamp >= ? and timestamp <= ? and ({clause})
        order by symbol, exchange, timestamp
    """  # noqa: S608 (the clause holds placeholders only; values go in params)
    with historify_db.get_connection() as conn:
        rows = conn.execute(sql, [first, last, *params]).fetchdf()
    out: dict[str, Bars] = {}
    for item in instruments:
        part = rows[(rows["symbol"] == item.symbol) & (rows["exchange"] == item.exchange)]
        frame = part[["open", "high", "low", "close", "volume"]].copy()
        frame.index = ist_dates(part["timestamp"])
        frame = frame[(frame.index >= pd.Timestamp(start)) & (frame.index <= pd.Timestamp(end))]
        cleaned, removed = clean_bars(frame)
        out[item.key] = Bars(item, cleaned, removed)
    return out


def load_intraday(item: Instrument, timeframe: str, start: date, end: date) -> Bars:
    """One instrument's intraday candles, built by Historify from its 1-minute ones."""
    first, last = epoch_bounds(start, end)
    rows = historify_db.get_ohlcv(item.symbol, item.exchange, timeframe, first, last)
    if rows.empty:
        return Bars(item, pd.DataFrame(columns=[*PRICE_COLUMNS, "volume"]), {})
    frame = rows[["open", "high", "low", "close", "volume"]].copy()
    frame.index = ist_times(rows["timestamp"])
    days = frame.index.normalize()
    frame = frame[(days >= pd.Timestamp(start)) & (days <= pd.Timestamp(end))]
    cleaned, removed = clean_bars(frame)
    return Bars(item, cleaned, removed)


def resample_closes(close: pd.Series, timeframe: str) -> pd.Series:
    """Daily closes as weekly or monthly closes, labelled by the period.

    A week is labelled by its Friday and a month by its last day, whichever
    session each instrument last traded in it, so two instruments line up on
    the period even when one of them was shut on its final day.
    """
    if timeframe == "W":
        return close.resample("W-FRI").last().dropna()
    if timeframe == "M":
        return close.resample("ME").last().dropna()
    return close


def resample_bars(frame: pd.DataFrame, timeframe: str) -> pd.DataFrame:
    """Daily candles as weekly or monthly ones, labelled as ``resample_closes`` labels them."""
    if timeframe not in ("W", "M"):
        return frame
    rule = "W-FRI" if timeframe == "W" else "ME"
    grouped = frame.resample(rule)
    out = pd.DataFrame(
        {
            "open": grouped["open"].first(),
            "high": grouped["high"].max(),
            "low": grouped["low"].min(),
            "close": grouped["close"].last(),
            "volume": grouped["volume"].sum(min_count=1),
        }
    )
    return out.dropna(subset=["open", "high", "low", "close"])


def returns(close: pd.Series, kind: ReturnKind, intraday: bool) -> pd.Series:
    """Returns between consecutive closes; intraday ones never span two sessions."""
    if kind == "log":
        values = np.log(close / close.shift(1))
    else:
        values = close / close.shift(1) - 1.0
    if intraday:
        day = pd.Series(close.index.normalize(), index=close.index)
        values = values.where(day == day.shift(1))
    return values.dropna()


def aligned_returns(closes: dict[str, pd.Series], kind: ReturnKind, intraday: bool) -> pd.DataFrame:
    """Returns of several instruments over the closes all of them have."""
    joined = pd.concat(closes, axis=1, join="inner").dropna()
    return pd.DataFrame({name: returns(joined[name], kind, intraday) for name in joined.columns})
