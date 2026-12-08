"""What Historify holds, and how clean one dataset of it is.

The catalog listing is cheap: it reads Historify's own catalog table. The
quality check reads every candle of one dataset, so it runs on request for
one dataset at a time, and ``scripts/historify_inventory.py`` runs it for
every dataset from the command line.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from datetime import date, datetime, timedelta
from typing import Any

import pandas as pd

from database import historify_db
from services.quant_research.data import IST, clean_bars, ist_times

#: Regular session per exchange, as (open, close) minutes after midnight IST.
#: Exchanges absent here are not checked for off-session candles.
SESSIONS: dict[str, tuple[int, int]] = {
    "NSE": (555, 930),
    "BSE": (555, 930),
    "NSE_INDEX": (555, 930),
    "BSE_INDEX": (555, 930),
    "NFO": (555, 930),
    "BFO": (555, 930),
    "CDS": (540, 1020),
    "BCD": (540, 1020),
    "MCX": (540, 1435),
}
#: The holiday calendar each exchange follows.
CALENDAR_VENUE: dict[str, str] = {
    "NSE": "NSE",
    "NSE_INDEX": "NSE",
    "NFO": "NFO",
    "BSE": "BSE",
    "BSE_INDEX": "BSE",
    "BFO": "BFO",
    "CDS": "CDS",
    "BCD": "BCD",
    "MCX": "MCX",
}
ASSET_CLASS: dict[str, str] = {
    "NSE": "Equity",
    "BSE": "Equity",
    "NSE_INDEX": "Index",
    "BSE_INDEX": "Index",
    "GLOBAL_INDEX": "Index",
    "NFO": "Derivative",
    "BFO": "Derivative",
    "CDS": "Currency",
    "BCD": "Currency",
    "MCX": "Commodity",
    "NCDEX": "Commodity",
    "NCO": "Commodity",
}
MIN_SESSION_COVERAGE = 0.9
HolidayLookup = Callable[[int], Iterable[dict[str, Any]]]


def _iso(seconds: Any) -> str | None:
    if seconds is None or pd.isna(seconds):
        return None
    return datetime.fromtimestamp(int(seconds), IST).isoformat()


def _value(raw: Any) -> Any:
    """A metadata field, or None where the symbol has no metadata row.

    The catalog joins metadata with a LEFT JOIN, so a symbol whose master
    contract was never loaded comes back as NaN, which is truthy and is not
    valid JSON.
    """
    if raw is None or (not isinstance(raw, str | bytes) and pd.isna(raw)):
        return None
    if raw == "":
        return None
    return raw.item() if hasattr(raw, "item") else raw


def catalog() -> list[dict[str, Any]]:
    """Every dataset Historify holds, with its instrument details."""
    rows = []
    for entry in historify_db.get_catalog_with_metadata():
        exchange = str(entry.get("exchange") or "")
        rows.append(
            {
                "symbol": entry.get("symbol"),
                "exchange": exchange,
                "interval": entry.get("interval"),
                "name": _value(entry.get("name")),
                "instrument_type": _value(entry.get("instrumenttype")),
                "asset_class": ASSET_CLASS.get(exchange, "Other"),
                "expiry": _value(entry.get("expiry")),
                "lot_size": _value(entry.get("lotsize")),
                "tick_size": _value(entry.get("tick_size")),
                "first": _iso(entry.get("first_timestamp")),
                "last": _iso(entry.get("last_timestamp")),
                "records": int(entry.get("record_count") or 0),
            }
        )
    return rows


def summary(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Counts across the catalog: datasets, symbols, intervals, exchanges, candles."""
    return {
        "datasets": len(rows),
        "instruments": len({(r["symbol"], r["exchange"]) for r in rows}),
        "records": sum(r["records"] for r in rows),
        "intervals": sorted({str(r["interval"]) for r in rows}),
        "exchanges": sorted({r["exchange"] for r in rows}),
        "asset_classes": sorted({r["asset_class"] for r in rows}),
    }


def expected_sessions(
    exchange: str, first: date, last: date, holidays: HolidayLookup
) -> set[date] | None:
    """Weekdays between two dates that the exchange's calendar keeps open."""
    venue = CALENDAR_VENUE.get(exchange)
    if venue is None:
        return None
    closed: set[date] = set()
    for year in range(first.year, last.year + 1):
        for holiday in holidays(year):
            if venue in (holiday.get("closed_exchanges") or []):
                closed.add(date.fromisoformat(str(holiday["date"])))
    days = set()
    day = first
    while day <= last:
        if day.weekday() < 5 and day not in closed:
            days.add(day)
        day += timedelta(days=1)
    return days


def _session_checks(sessions: set[date], exchange: str, holidays: HolidayLookup) -> dict[str, Any]:
    if not sessions:
        return {}
    expected = expected_sessions(exchange, min(sessions), max(sessions), holidays)
    if expected is None:
        return {"calendar_checked": False}
    missing = sorted(expected - sessions)
    extra = sorted(sessions - expected)
    return {
        "calendar_checked": True,
        "expected_sessions": len(expected),
        "missing_sessions": len(missing),
        "missing_examples": [d.isoformat() for d in missing[-10:]],
        "sessions_on_closed_days": len(extra),
        "closed_day_examples": [d.isoformat() for d in extra[-10:]],
    }


def _intraday_checks(times: pd.DatetimeIndex, exchange: str) -> dict[str, Any]:
    session = SESSIONS.get(exchange)
    if session is None:
        return {"session_checked": False}
    minutes = times.hour * 60 + times.minute
    off = (minutes < session[0]) | (minutes >= session[1])
    per_day = pd.Series(1, index=times[~off].normalize()).groupby(level=0).size()
    full = session[1] - session[0]
    thin = per_day[per_day < MIN_SESSION_COVERAGE * full]
    return {
        "session_checked": True,
        "session": f"{session[0] // 60:02d}:{session[0] % 60:02d} to {session[1] // 60:02d}:{session[1] % 60:02d}",
        "off_session_candles": int(off.sum()),
        "candles_per_full_session": full,
        "sessions_below_90pct": int(len(thin)),
        "thin_session_examples": [d.date().isoformat() for d in thin.index[-10:]],
    }


def quality(
    symbol: str, exchange: str, interval: str, holidays: HolidayLookup
) -> dict[str, Any] | None:
    """Data-quality report for one stored dataset (1m or D)."""
    rows = historify_db.get_ohlcv(symbol, exchange, interval)
    if rows.empty:
        return None
    times = ist_times(rows["timestamp"])
    frame = rows[["open", "high", "low", "close", "volume"]].copy()
    frame.index = times.normalize() if interval == "D" else times
    cleaned, removed = clean_bars(frame)
    report: dict[str, Any] = {
        "symbol": symbol,
        "exchange": exchange,
        "interval": interval,
        "records": int(len(rows)),
        "first": times[0].isoformat(),
        "last": times[-1].isoformat(),
        "usable_records": int(len(cleaned)),
        "removed": removed,
        "zero_volume_records": int((rows["volume"] == 0).sum()),
        "timezone": "Timestamps are epoch seconds, read as IST",
    }
    sessions = {d.date() for d in times.normalize()}
    report["sessions"] = len(sessions)
    report.update(_session_checks(sessions, exchange, holidays))
    if interval != "D":
        report.update(_intraday_checks(times, exchange))
    return report
