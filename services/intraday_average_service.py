"""Intraday Average tool: how an instrument has moved, minute by minute, from its 09:15 open.

History comes from Historify's 1-minute candles, which the trader downloads
from the broker or imports from CSV or Parquet there. The compared session
(today by default) comes from the broker's history API while it is live, and
from Historify for a past date Historify holds.

Every entry point returns ``(success, response, status_code)``. The
statistics live in ``services/intraday_stats``; this module loads, caches and
shapes them for the page.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from database import historify_db
from database.market_calendar_db import get_holidays_by_year
from services.history_service import get_history
from services.intraday_stats import engine
from services.intraday_stats.periods import (
    PRESET_LABELS,
    PRESETS,
    WEEKDAY_NAMES,
    Period,
    SessionFilter,
    select_sessions,
)
from services.intraday_stats.sessions import (
    DEFAULT_MIN_COVERAGE,
    SESSION_START_MINUTE,
    SessionGrid,
    build_grid,
    minute_labels,
)
from services.intraday_stats.xlsx import write_xlsx
from utils.logging import get_logger
from utils.thread_safe_cache import LockedTTLCache

logger = get_logger(__name__)

ServiceResult = tuple[bool, dict[str, Any], int]

DEFAULT_SYMBOL = "NIFTY"
DEFAULT_EXCHANGE = "NSE_INDEX"
INTERVAL = "1m"
IST = ZoneInfo("Asia/Kolkata")

#: Exchanges whose session runs 09:15 to 15:30, with the venue whose holidays
#: close them.
EXCHANGES: dict[str, str] = {
    "NSE_INDEX": "NSE",
    "BSE_INDEX": "BSE",
    "NSE": "NSE",
    "BSE": "BSE",
    "NFO": "NFO",
    "BFO": "BFO",
}
MAX_PERIODS = 4
TOP_SIMILAR = 10
MIN_COVERAGE_RANGE = (0.5, 1.0)
EXPORT_MAX_ROWS = 1000
EXPORT_MAX_COLUMNS = 80
_SYMBOL_PATTERN = re.compile(r"^[A-Z0-9&\-_.]{1,40}$")

# Ten years of 1-minute candles is about 37 MB as a grid, so only two are
# kept. The key carries the catalog's last candle and count, so a download or
# an import into Historify is picked up on the next request.
_GRID_CACHE = LockedTTLCache(maxsize=2, ttl=3600)
_PERIOD_CACHE = LockedTTLCache(maxsize=64, ttl=900)
# Today's candles are refetched at most every 20 seconds; the page asks every 60.
_LIVE_CACHE = LockedTTLCache(maxsize=16, ttl=20)
_PAST_CACHE = LockedTTLCache(maxsize=64, ttl=3600)

BROKER_REFUSED = (
    "Your broker did not return 1-minute candles for this session, so only the "
    "historical averages are shown. Check the broker login on the dashboard and "
    "try again in a minute."
)


@dataclass(frozen=True)
class AnalysisRequest:
    """A validated request for the averages and the comparison."""

    symbol: str
    exchange: str
    compare_date: date
    periods: tuple[Period, ...]
    session_filter: SessionFilter
    min_coverage: float


@dataclass(frozen=True)
class Compared:
    """The session compared with the averages, or why there is none."""

    path: engine.Today | None
    source: str | None
    live: bool
    message: str | None


def _error(message: str, status: int = 400) -> ServiceResult:
    return False, {"status": "error", "message": message}, status


def now_ist() -> datetime:
    return datetime.now(IST)


def _clean(value: Any, digits: int = 4) -> Any:
    """JSON-ready: arrays to lists, floats rounded, NaN and infinity to null."""
    if isinstance(value, dict):
        return {k: _clean(v, digits) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_clean(v, digits) for v in value]
    if isinstance(value, np.ndarray):
        return _clean(value.tolist(), digits)
    if isinstance(value, float | np.floating):
        return round(float(value), digits) if np.isfinite(value) else None
    if isinstance(value, np.integer):
        return int(value)
    return value


def _epoch_date(seconds: int | None) -> str | None:
    if seconds is None:
        return None
    return datetime.fromtimestamp(int(seconds), IST).date().isoformat()


# Options ---------------------------------------------------------------------


def get_options() -> ServiceResult:
    """The instruments Historify holds 1-minute candles for, and the page's choices."""
    symbols = [
        {
            "symbol": entry["symbol"],
            "exchange": entry["exchange"],
            "first_date": _epoch_date(entry.get("first_timestamp")),
            "last_date": _epoch_date(entry.get("last_timestamp")),
            "records": int(entry.get("record_count") or 0),
        }
        for entry in historify_db.get_data_catalog()
        if entry.get("interval") == INTERVAL and entry.get("exchange") in EXCHANGES
    ]
    return (
        True,
        {
            "status": "success",
            "data": {
                "symbols": symbols,
                "default": {"symbol": DEFAULT_SYMBOL, "exchange": DEFAULT_EXCHANGE},
                "exchanges": list(EXCHANGES),
                "presets": [{"key": k, "label": v} for k, v in PRESET_LABELS.items()],
                "weekdays": list(WEEKDAY_NAMES[:5]),
                "max_periods": MAX_PERIODS,
                "min_coverage": DEFAULT_MIN_COVERAGE,
                "today": now_ist().date().isoformat(),
            },
        },
        200,
    )


# Request validation ----------------------------------------------------------


def _parse_date(raw: Any, name: str) -> tuple[date | None, str | None]:
    if raw in (None, ""):
        return None, None
    try:
        return date.fromisoformat(str(raw)), None
    except ValueError:
        return None, f"The {name} is not a date. Pick it from the calendar."


def _parse_period(raw: Any) -> tuple[Period | None, str | None]:
    if not isinstance(raw, dict) or raw.get("preset") not in PRESETS:
        return None, "Pick each period from the list."
    preset = str(raw["preset"])
    if preset != "custom":
        return Period(preset), None
    start, refusal = _parse_date(raw.get("start"), "custom start date")
    end, end_refusal = _parse_date(raw.get("end"), "custom end date")
    if refusal or end_refusal:
        return None, refusal or end_refusal
    if start is None or end is None:
        return None, "A custom period needs a start date and an end date."
    if start > end:
        return None, "A custom period's start date must be on or before its end date."
    return Period(preset, start, end), None


def _parse_periods(raw: Any) -> tuple[tuple[Period, ...], str | None]:
    if raw is None:
        return (Period("1y"),), None
    if not isinstance(raw, list) or not raw:
        return (), "Pick at least one period."
    if len(raw) > MAX_PERIODS:
        return (), f"Compare at most {MAX_PERIODS} periods at a time."
    periods: list[Period] = []
    for entry in raw:
        period, refusal = _parse_period(entry)
        if refusal or period is None:
            return (), refusal
        if period not in periods:
            periods.append(period)
    return tuple(periods), None


def _int_list(raw: Any, low: int, high: int) -> tuple[int, ...] | None:
    if raw in (None, ""):
        return ()
    if not isinstance(raw, list) or len(raw) > 60:
        return None
    values = []
    for entry in raw:
        if isinstance(entry, bool) or not isinstance(entry, int) or not low <= entry <= high:
            return None
        values.append(entry)
    return tuple(sorted(set(values)))


def _parse_filter(raw: Any) -> tuple[SessionFilter | None, str | None]:
    raw = raw if isinstance(raw, dict) else {}
    years = _int_list(raw.get("years"), 1990, 2100)
    months = _int_list(raw.get("months"), 1, 12)
    weekdays = _int_list(raw.get("weekdays"), 0, 6)
    if years is None:
        return None, "Pick the years from the list."
    if months is None:
        return None, "Pick the months from the list."
    if weekdays is None:
        return None, "Pick the weekdays from the list."
    return (
        SessionFilter(
            exclude_current_year=raw.get("exclude_current_year") is True,
            exclude_current_month=raw.get("exclude_current_month") is True,
            years=years,
            months=months,
            weekdays=weekdays,
        ),
        None,
    )


def parse_instrument(data: dict[str, Any]) -> tuple[tuple[str, str] | None, str | None]:
    """The posted symbol and exchange, or the sentence saying what is wrong."""
    symbol = str(data.get("symbol") or DEFAULT_SYMBOL).strip().upper()
    exchange = str(data.get("exchange") or DEFAULT_EXCHANGE).strip().upper()
    if exchange not in EXCHANGES:
        return (
            None,
            "This tool covers the NSE and BSE 09:15 to 15:30 session. Pick NSE_INDEX, BSE_INDEX, NSE, BSE, NFO or BFO.",
        )
    if not _SYMBOL_PATTERN.match(symbol):
        return None, "Pick the symbol from the list of instruments Historify holds."
    return (symbol, exchange), None


def _parse_coverage(raw: Any) -> float | None:
    if raw in (None, ""):
        return DEFAULT_MIN_COVERAGE
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return None
    low, high = MIN_COVERAGE_RANGE
    return value if low <= value <= high else None


def parse_request(data: dict[str, Any]) -> tuple[AnalysisRequest | None, str | None]:
    """Validate a posted analysis request once, at the boundary."""
    instrument, refusal = parse_instrument(data)
    if refusal or instrument is None:
        return None, refusal
    today = now_ist().date()
    compare_date, refusal = _parse_date(data.get("compare_date"), "comparison date")
    if refusal:
        return None, refusal
    compare_date = compare_date or today
    if compare_date > today:
        return None, "The comparison date cannot be in the future."
    periods, refusal = _parse_periods(data.get("periods"))
    if refusal:
        return None, refusal
    session_filter, refusal = _parse_filter(data.get("filters"))
    if refusal or session_filter is None:
        return None, refusal
    coverage = _parse_coverage(data.get("min_coverage"))
    if coverage is None:
        return None, "The minimum session coverage must be between 50% and 100%."
    return (
        AnalysisRequest(
            symbol=instrument[0],
            exchange=instrument[1],
            compare_date=compare_date,
            periods=periods,
            session_filter=session_filter,
            min_coverage=coverage,
        ),
        None,
    )


# Loading ---------------------------------------------------------------------


def _holidays(exchange: str, first_year: int, last_year: int) -> frozenset[date]:
    venue = EXCHANGES[exchange]
    days: set[date] = set()
    for year in range(first_year, last_year + 1):
        for holiday in get_holidays_by_year(year):
            if venue in (holiday.get("closed_exchanges") or []):
                days.add(date.fromisoformat(holiday["date"]))
    return frozenset(days)


def load_grid(
    symbol: str, exchange: str, min_coverage: float
) -> tuple[tuple[Any, ...], SessionGrid] | None:
    """Historify's 1-minute candles for one instrument as sessions, with the cache key."""
    entry = historify_db.get_data_range(symbol, exchange, INTERVAL)
    if not entry or not entry.get("record_count"):
        return None
    key = (symbol, exchange, entry["last_timestamp"], entry["record_count"], min_coverage)

    def load() -> SessionGrid | None:
        candles = historify_db.get_ohlcv(symbol, exchange, INTERVAL)
        if candles.empty:
            return None
        first = _epoch_date(entry.get("first_timestamp")) or "2000-01-01"
        last = _epoch_date(entry.get("last_timestamp")) or first
        holidays = _holidays(exchange, int(first[:4]), int(last[:4]))
        return build_grid(candles, holidays, min_coverage)

    grid = _GRID_CACHE.get_or_load(key, load, should_cache=lambda g: g is not None)
    return (key, grid) if grid is not None else None


def _path_from_grid(grid: SessionGrid, day: date) -> engine.Today | None:
    row = grid.row_of(day)
    if row is None:
        return None
    return engine.today_path(day, grid.open[row], grid.high[row], grid.low[row], grid.close[row])


def _broker_session(
    api_key: str, symbol: str, exchange: str, day: date, live: bool
) -> tuple[engine.Today | None, str | None]:
    cache = _LIVE_CACHE if live else _PAST_CACHE

    def load() -> tuple[bool, dict[str, Any]]:
        ok, response, _ = get_history(
            symbol=symbol,
            exchange=exchange,
            interval=INTERVAL,
            start_date=day.isoformat(),
            end_date=day.isoformat(),
            api_key=api_key,
            source="api",
        )
        return ok, response

    ok, response = cache.get_or_load((symbol, exchange, day), load, should_cache=lambda r: r[0])
    if not ok:
        logger.warning("Intraday average: broker history refused: %s", response.get("message"))
        return None, BROKER_REFUSED
    frame = pd.DataFrame(response.get("data") or [])
    if frame.empty:
        return None, (
            f"Your broker returned no 1-minute candles for {symbol} on {day:%d %b %Y}. "
            "It may have been a holiday, or the market has not opened yet."
        )
    path = _path_from_grid(build_grid(frame, min_coverage=0.0), day)
    if path is None or path.last_index is None:
        return (
            None,
            f"The 09:15 candle for {symbol} on {day:%d %b %Y} is missing, so movement from the open cannot be measured.",
        )
    return path, None


def compared_session(
    api_key: str, symbol: str, exchange: str, grid: SessionGrid | None, day: date
) -> Compared:
    """The compared session: Historify for a past date it holds, the broker otherwise."""
    now = now_ist()
    live = day == now.date()
    if live and now.hour * 60 + now.minute < SESSION_START_MINUTE:
        return Compared(
            None,
            None,
            True,
            "The market opens at 09:15 IST. Today's line appears with the first candle.",
        )
    if not live and grid is not None:
        path = _path_from_grid(grid, day)
        if path is not None and path.last_index is not None:
            return Compared(path, "historify", False, None)
    path, message = _broker_session(api_key, symbol, exchange, day, live)
    return Compared(path, "broker" if path else None, live, message)


# Statistics ------------------------------------------------------------------


def _period_stats(
    grid: SessionGrid, grid_key: tuple[Any, ...], request: AnalysisRequest, period: Period
) -> dict[str, Any]:
    key = (grid_key, period.key, request.session_filter.key, request.compare_date)

    def load() -> dict[str, Any]:
        rows = select_sessions(
            grid.dates, grid.usable(), request.compare_date, period, request.session_filter
        )
        chosen = [grid.dates[i] for i in np.flatnonzero(rows)]
        result: dict[str, Any] = {
            "key": period.key,
            "label": period.label,
            "sessions": len(chosen),
            "first_date": chosen[0].isoformat() if chosen else None,
            "last_date": chosen[-1].isoformat() if chosen else None,
            "rows": rows,
        }
        if not chosen:
            return result
        moves = engine.movement(grid, rows)
        result.update(
            points=engine.minute_stats(moves.points),
            percent=engine.minute_stats(moves.percent),
            price=engine.price_averages(grid, rows),
            windows=engine.window_stats(grid, rows),
            day=engine.day_stats(grid, rows),
        )
        return result

    return _PERIOD_CACHE.get_or_load(key, load)


def _quality(grid: SessionGrid, min_coverage: float) -> dict[str, Any]:
    return {
        "sessions": grid.size,
        "usable": int(grid.usable().sum()),
        "first_date": grid.dates[0].isoformat() if grid.dates else None,
        "last_date": grid.dates[-1].isoformat() if grid.dates else None,
        "quality_counts": dict(grid.quality_counts),
        "off_session_candles": grid.off_grid,
        "duplicate_candles": grid.duplicates,
        "invalid_candles": grid.invalid,
        "min_coverage": min_coverage,
        "timezone": "Asia/Kolkata (IST)",
        "session": "09:15 to 15:30, 375 one-minute candles",
    }


def _path_payload(compared: Compared) -> dict[str, Any] | None:
    path = compared.path
    if path is None or path.last_index is None:
        return None
    return {
        "date": path.date.isoformat(),
        "source": compared.source,
        "live": compared.live,
        "last_minute": minute_labels()[path.last_index],
        "open": path.open,
        "high": path.high,
        "low": path.low,
        "close": path.close,
        "points": path.points,
        "percent": path.percent,
    }


def _no_history(symbol: str, exchange: str) -> ServiceResult:
    return _error(
        f"Historify has no 1-minute candles for {symbol} on {exchange}. Download them in "
        "Historify (1 minute interval), or import a CSV or Parquet file there, then come back.",
        404,
    )


def analyse(api_key: str, request: AnalysisRequest) -> ServiceResult:
    """Averages for each period, the compared session and the sessions most like it."""
    loaded = load_grid(request.symbol, request.exchange, request.min_coverage)
    if loaded is None:
        return _no_history(request.symbol, request.exchange)
    grid_key, grid = loaded
    compared = compared_session(
        api_key, request.symbol, request.exchange, grid, request.compare_date
    )
    periods = []
    for period in request.periods:
        stats = _period_stats(grid, grid_key, request, period)
        public = {k: v for k, v in stats.items() if k != "rows"}
        if compared.path is not None and stats["sessions"]:
            public["comparison"] = engine.today_summary(compared.path, grid, stats["rows"], stats)
        periods.append(public)

    similar: list[dict[str, Any]] = []
    first = _period_stats(grid, grid_key, request, request.periods[0])
    if compared.path is not None and compared.path.last_index is not None and first["sessions"]:
        similar = engine.similar_sessions(
            grid, first["rows"], compared.path, compared.path.last_index, TOP_SIMILAR
        )
    data = {
        "symbol": request.symbol,
        "exchange": request.exchange,
        "compare_date": request.compare_date.isoformat(),
        "labels": minute_labels(),
        "quality": _quality(grid, request.min_coverage),
        "periods": periods,
        "compared": _path_payload(compared),
        "compared_message": compared.message,
        "similar": similar,
        "generated_at": now_ist().isoformat(timespec="seconds"),
    }
    return True, {"status": "success", "data": _clean(data)}, 200


def session_path(api_key: str, symbol: str, exchange: str, day: date) -> ServiceResult:
    """One historical session's path from its open, to lay over the chart."""
    loaded = load_grid(symbol, exchange, DEFAULT_MIN_COVERAGE)
    grid = loaded[1] if loaded else None
    if day >= now_ist().date():
        return _error("Pick a past session; today's is already on the chart.")
    compared = compared_session(api_key, symbol, exchange, grid, day)
    payload = _path_payload(compared)
    if payload is None:
        return _error(compared.message or f"There are no candles for {day:%d %b %Y}.", 404)
    return True, {"status": "success", "data": _clean(payload)}, 200


# Export ----------------------------------------------------------------------


def _export_cell(value: Any) -> tuple[bool, Any]:
    if value is None or (isinstance(value, int | float) and not isinstance(value, bool)):
        return True, value
    if isinstance(value, str) and len(value) <= 100:
        return True, value
    return False, None


def export_xlsx(data: dict[str, Any]) -> tuple[bytes | None, str | None]:
    """The minute table as the trader sees it, as an Excel workbook."""
    header = data.get("header")
    rows = data.get("rows")
    if not isinstance(header, list) or not header or len(header) > EXPORT_MAX_COLUMNS:
        return None, "There are no columns to export."
    if not all(isinstance(h, str) and 0 < len(h) <= 60 for h in header):
        return None, "A column name is too long to export."
    if not isinstance(rows, list) or len(rows) > EXPORT_MAX_ROWS:
        return None, f"Export at most {EXPORT_MAX_ROWS} rows at a time."
    cleaned: list[list[Any]] = []
    for row in rows:
        if not isinstance(row, list) or len(row) != len(header):
            return None, "The table changed while exporting. Try again."
        cells = [_export_cell(v) for v in row]
        if not all(ok for ok, _ in cells):
            return None, "The table holds a value that cannot be exported."
        cleaned.append([v for _, v in cells])
    sheet = str(data.get("sheet") or "Intraday average")
    return write_xlsx(sheet, header, cleaned), None
