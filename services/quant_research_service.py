"""Quant Research tool: statistics on any instrument Historify holds, alone or together.

History comes only from Historify (downloaded from the broker or imported
from CSV or Parquet there), so the tool works without a broker connection
and never shows a figure for data that is not there.

Every entry point returns ``(success, response, status_code)``. The
statistics live in ``services/quant_research``; this module validates the
request, loads and caches the candles, and shapes the results for the page.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from datetime import date, datetime
from functools import partial
from typing import Any

import numpy as np
import pandas as pd

from database import historify_db
from database.market_calendar_db import get_holidays_by_year
from services.quant_research import compare, inventory, relations, single
from services.quant_research.data import (
    INTRADAY_MINUTES,
    IST,
    MAX_INTRADAY_DAYS,
    PERIODS_PER_YEAR,
    TIMEFRAMES,
    Bars,
    Instrument,
    ReturnKind,
    load_daily,
    load_intraday,
    resample_closes,
    returns,
)
from utils.logging import get_logger
from utils.thread_safe_cache import LockedTTLCache

logger = get_logger(__name__)

ServiceResult = tuple[bool, dict[str, Any], int]

PRESETS: dict[str, int | None] = {"1y": 1, "2y": 2, "3y": 3, "5y": 5, "10y": 10, "all": None}
PRESET_LABELS = {
    "1y": "1 year",
    "2y": "2 years",
    "3y": "3 years",
    "5y": "5 years",
    "10y": "10 years",
    "all": "All available history",
    "custom": "Custom dates",
}
TIMEFRAME_LABELS = {
    "D": "Daily",
    "W": "Weekly",
    "M": "Monthly",
    "1m": "1 minute",
    "2m": "2 minutes",
    "3m": "3 minutes",
    "5m": "5 minutes",
    "10m": "10 minutes",
    "15m": "15 minutes",
    "30m": "30 minutes",
    "1h": "1 hour",
    "2h": "2 hours",
    "4h": "4 hours",
}
EARLIEST = date(1990, 1, 1)
MAX_COMPARE = 20
MAX_MATRIX = 50
MAX_INTRADAY_MATRIX = 10
WINDOW_RANGE = (5, 500)
MAX_LAG = 30
_SYMBOL = re.compile(r"^[A-Z0-9&\-_.]{1,60}$")
_EXCHANGE = re.compile(r"^[A-Z_]{2,15}$")

# Candles per instrument and window. The key carries each dataset's last
# candle and count, so a Historify download is picked up on the next request.
_BARS_CACHE = LockedTTLCache(maxsize=48, ttl=900)
# Two years of 1-minute closes is about 3 MB per instrument, so intraday keeps
# closes only and fewer entries: at most about 40 MB however it is used.
_INTRADAY_CACHE = LockedTTLCache(maxsize=12, ttl=600)
_INVENTORY_CACHE = LockedTTLCache(maxsize=1, ttl=60)


class RequestError(ValueError):
    """A request the trader can correct; the message says how."""


@dataclass(frozen=True)
class Window:
    """The dates a request covers, and how the trader chose them."""

    start: date
    end: date
    preset: str


def _error(message: str, status: int = 400) -> ServiceResult:
    return False, {"status": "error", "message": message}, status


def _clean(value: Any, digits: int = 6) -> Any:
    """JSON-ready: arrays to lists, floats rounded, NaN and infinity to null."""
    if isinstance(value, dict):
        return {str(k): _clean(v, digits) for k, v in value.items()}
    if isinstance(value, list | tuple):
        return [_clean(v, digits) for v in value]
    if isinstance(value, np.ndarray):
        return _clean(value.tolist(), digits)
    if isinstance(value, float | np.floating):
        return round(float(value), digits) if math.isfinite(value) else None
    if isinstance(value, np.integer):
        return int(value)
    if isinstance(value, np.bool_):
        return bool(value)
    return value


def today_ist() -> date:
    return datetime.now(IST).date()


# Parsing ---------------------------------------------------------------------


def parse_instrument(raw: Any) -> Instrument:
    """A symbol and exchange the trader picked from the list."""
    if not isinstance(raw, dict):
        raise RequestError("Pick the symbol from the list.")
    symbol = str(raw.get("symbol", "")).strip().upper()
    exchange = str(raw.get("exchange", "")).strip().upper()
    if not _SYMBOL.match(symbol) or not _EXCHANGE.match(exchange):
        raise RequestError("Pick the symbol from the list.")
    return Instrument(symbol, exchange)


def parse_instruments(raw: Any, low: int, high: int) -> list[Instrument]:
    """A list of distinct instruments, within the count the analysis allows."""
    if not isinstance(raw, list):
        raise RequestError(f"Pick between {low} and {high} symbols.")
    items = list(dict.fromkeys(parse_instrument(item) for item in raw))
    if not low <= len(items) <= high:
        raise RequestError(f"Pick between {low} and {high} different symbols.")
    return items


def _years_before(day: date, years: int) -> date:
    try:
        return day.replace(year=day.year - years)
    except ValueError:
        return day.replace(year=day.year - years, day=28)


def parse_window(raw: Any) -> Window:
    """The period: a preset counted back from today, or custom dates."""
    data = raw if isinstance(raw, dict) else {}
    preset = str(data.get("preset", "1y"))
    end = today_ist()
    if preset == "custom":
        try:
            start = date.fromisoformat(str(data.get("start", "")))
            end = date.fromisoformat(str(data.get("end", "")))
        except ValueError as exc:
            raise RequestError("Enter both custom dates as calendar dates.") from exc
        if start >= end:
            raise RequestError("The custom start date must be before the end date.")
        return Window(start, end, preset)
    if preset not in PRESETS:
        raise RequestError("Pick a period from the list.")
    years = PRESETS[preset]
    start = EARLIEST if years is None else _years_before(end, years)
    return Window(start, end, preset)


def parse_number(raw: Any, default: float, low: float, high: float, name: str) -> float:
    """A number the trader typed, within the range that makes sense for it."""
    if raw is None or raw == "":
        return default
    try:
        value = float(raw)
    except (TypeError, ValueError) as exc:
        raise RequestError(f"Enter the {name} as a number.") from exc
    if not math.isfinite(value) or not low <= value <= high:
        raise RequestError(f"Enter the {name} between {low:g} and {high:g}.")
    return value


def parse_choice(raw: Any, choices: tuple[str, ...], default: str, name: str) -> str:
    value = default if raw in (None, "") else str(raw)
    if value not in choices:
        raise RequestError(f"Pick the {name} from the list.")
    return value


def parse_kind(raw: Any) -> ReturnKind:
    """Simple or log returns."""
    return (
        "log"
        if parse_choice(raw, ("simple", "log"), "simple", "return type") == "log"
        else "simple"
    )


def parse_method(raw: Any) -> relations.Method:
    """Pearson, Spearman or Kendall correlation."""
    chosen = parse_choice(raw, relations.METHODS, "pearson", "method")
    return next(method for method in relations.METHODS if method == chosen)


# Loading ---------------------------------------------------------------------


def _signature(item: Instrument, interval: str) -> tuple[Any, ...]:
    entry = historify_db.get_data_range(item.symbol, item.exchange, interval)
    if not entry or not entry.get("record_count"):
        stored = "daily" if interval == "D" else "1-minute"
        raise RequestError(
            f"Historify has no {stored} history for {item.symbol} ({item.exchange}). "
            f"Download or import it on the Historify page, then try again."
        )
    return entry["last_timestamp"], entry["record_count"]


def daily_bars(items: list[Instrument], window: Window) -> dict[str, Bars]:
    """Daily candles for each instrument, refusing any with none in the window."""
    signatures = tuple(_signature(item, "D") for item in items)
    key = ("D", tuple(items), window.start, window.end, signatures)
    bars = _BARS_CACHE.get_or_load(key, lambda: load_daily(items, window.start, window.end))
    _require_rows(bars.values(), window)
    return bars


def intraday_bars(items: list[Instrument], timeframe: str, window: Window) -> dict[str, Bars]:
    """Intraday candles for each instrument over at most two years."""
    if (window.end - window.start).days > MAX_INTRADAY_DAYS:
        raise RequestError(
            "Intraday timeframes cover at most two years. Pick 1 year or 2 years, "
            "or custom dates within two years."
        )
    out: dict[str, Bars] = {}
    for item in items:
        signature = _signature(item, "1m")
        key = (timeframe, item, window.start, window.end, signature)
        out[item.key] = _INTRADAY_CACHE.get_or_load(
            key, partial(_intraday_closes, item, timeframe, window)
        )
    _require_rows(out.values(), window)
    return out


def _intraday_closes(item: Instrument, timeframe: str, window: Window) -> Bars:
    bars = load_intraday(item, timeframe, window.start, window.end)
    return Bars(item, bars.frame[["close"]], bars.removed)


def _require_rows(bars: Any, window: Window) -> None:
    for item in bars:
        if len(item.frame) < 2:
            raise RequestError(
                f"Historify has fewer than two usable candles for {item.instrument.symbol} "
                f"({item.instrument.exchange}) between {window.start} and {window.end}. "
                f"Pick a longer period or download more history."
            )


def closes_for(
    items: list[Instrument], timeframe: str, window: Window
) -> tuple[dict[str, pd.Series], dict[str, Bars]]:
    """Each instrument's closes at the timeframe, and the candles they came from."""
    if timeframe in INTRADAY_MINUTES:
        bars = intraday_bars(items, timeframe, window)
        return {k: b.close for k, b in bars.items()}, bars
    bars = daily_bars(items, window)
    return {k: resample_closes(b.close, timeframe) for k, b in bars.items()}, bars


def _quality_notes(bars: dict[str, Bars]) -> dict[str, dict[str, int]]:
    return {key: {k: v for k, v in b.removed.items() if v} for key, b in bars.items()}


def _meta(span: Window, **extra: Any) -> dict[str, Any]:
    return {
        "start": span.start.isoformat(),
        "end": span.end.isoformat(),
        "preset": span.preset,
        "preset_label": PRESET_LABELS.get(span.preset, span.preset),
        "source": "Historify",
        **extra,
    }


# Inventory -------------------------------------------------------------------


def get_inventory() -> ServiceResult:
    """What Historify holds, and the choices the page offers."""

    def load() -> dict[str, Any]:
        rows = inventory.catalog()
        return {"datasets": rows, "summary": inventory.summary(rows)}

    data = _INVENTORY_CACHE.get_or_load("catalog", load)
    choices = {
        "presets": [{"value": k, "label": v} for k, v in PRESET_LABELS.items()],
        "timeframes": [{"value": k, "label": TIMEFRAME_LABELS[k]} for k in TIMEFRAMES],
        "methods": list(relations.METHODS),
    }
    return True, {"status": "success", "data": _clean({**data, "choices": choices})}, 200


def get_quality(raw: dict[str, Any]) -> ServiceResult:
    """The data-quality report for one stored dataset."""
    try:
        item = parse_instrument(raw)
        interval = parse_choice(raw.get("interval"), ("D", "1m"), "D", "interval")
    except RequestError as exc:
        return _error(str(exc))
    report = inventory.quality(item.symbol, item.exchange, interval, get_holidays_by_year)
    if report is None:
        return _error(
            f"Historify holds no {interval} candles for {item.symbol} ({item.exchange}).", 404
        )
    return True, {"status": "success", "data": _clean(report)}, 200


# Single symbol ---------------------------------------------------------------


def get_profile(raw: dict[str, Any]) -> ServiceResult:
    """The full statistical profile of one instrument."""
    try:
        item = parse_instrument(raw)
        window = parse_window(raw.get("period"))
        risk_free = parse_number(raw.get("risk_free"), 0.0, 0.0, 25.0, "risk-free rate") / 100.0
        threshold = parse_number(raw.get("gap_threshold"), 0.25, 0.01, 10.0, "gap threshold")
        bars = daily_bars([item], window)[item.key]
    except RequestError as exc:
        return _error(str(exc), 404 if "Historify has" in str(exc) else 400)
    report = single.profile(bars.frame, risk_free, threshold)
    report["meta"] = _meta(window, symbol=item.symbol, exchange=item.exchange, timeframe="D")
    report["quality"] = {k: v for k, v in bars.removed.items() if v}
    return True, {"status": "success", "data": _clean(report)}, 200


# Multi-symbol comparison -----------------------------------------------------


def get_compare(raw: dict[str, Any]) -> ServiceResult:
    """Several instruments side by side, against an optional benchmark."""
    try:
        items = parse_instruments(raw.get("instruments"), 2, MAX_COMPARE)
        bench = parse_instrument(raw["benchmark"]) if raw.get("benchmark") else None
        window = parse_window(raw.get("period"))
        risk_free = parse_number(raw.get("risk_free"), 0.0, 0.0, 25.0, "risk-free rate") / 100.0
        wanted = items if bench is None or bench in items else [*items, bench]
        bars = daily_bars(wanted, window)
    except RequestError as exc:
        return _error(str(exc), 404 if "Historify has" in str(exc) else 400)
    bench_close = bars[bench.key].close if bench is not None else None
    rows = [compare.row(bars[item.key], bench_close, risk_free) for item in items]
    closes = {item.key: bars[item.key].close for item in items}
    chart = compare.chart_series(closes)
    data = {
        "rows": rows,
        "chart": chart,
        "drawdowns": compare.drawdown_lines(closes, chart["start"]),
        "rankings": {
            field: compare.rank(rows, field)
            for field in ("period_return", "sharpe", "volatility", "relative_return")
        },
        "benchmark": bench.key if bench else None,
        "meta": _meta(window, timeframe="D", risk_free=risk_free),
        "quality": _quality_notes(bars),
    }
    return True, {"status": "success", "data": _clean(data)}, 200


# Correlation matrix ----------------------------------------------------------


def _pair_returns(
    closes: dict[str, pd.Series], keys: list[str], kind: ReturnKind, intraday: bool
) -> dict[tuple[int, int], pd.DataFrame]:
    pairs: dict[tuple[int, int], pd.DataFrame] = {}
    for row, first in enumerate(keys):
        for col in range(row + 1, len(keys)):
            joined = pd.concat([closes[first], closes[keys[col]]], axis=1, join="inner").dropna()
            pairs[(row, col)] = pd.concat(
                [
                    returns(joined.iloc[:, 0], kind, intraday),
                    returns(joined.iloc[:, 1], kind, intraday),
                ],
                axis=1,
            ).dropna()
    return pairs


def _strongest(matrix: relations.Matrix, top: int = 10) -> list[dict[str, Any]]:
    cells: list[dict[str, Any]] = []
    size = len(matrix.labels)
    for row in range(size):
        for col in range(row + 1, size):
            r = matrix.r[row][col]
            if r is not None:
                cells.append(
                    {
                        "a": matrix.labels[row],
                        "b": matrix.labels[col],
                        "r": r,
                        "n": matrix.n[row][col],
                        "p_adjusted": matrix.p_adjusted[row][col],
                        "regime": relations.regime(r),
                    }
                )
    cells.sort(key=lambda c: c["r"], reverse=True)
    near_zero = sorted(cells, key=lambda c: abs(c["r"]))[:top]
    return [*cells[:top], *cells[-top:][::-1], *near_zero] if cells else []


def get_correlation(raw: dict[str, Any]) -> ServiceResult:
    """A correlation matrix of returns, with every cell's sample size and tests."""
    try:
        timeframe = parse_choice(raw.get("timeframe"), TIMEFRAMES, "D", "timeframe")
        intraday = timeframe in INTRADAY_MINUTES
        limit = MAX_INTRADAY_MATRIX if intraday else MAX_MATRIX
        items = parse_instruments(raw.get("instruments"), 2, limit)
        method = parse_method(raw.get("method"))
        kind = parse_kind(raw.get("returns"))
        window = parse_window(raw.get("period"))
        closes, bars = closes_for(items, timeframe, window)
    except RequestError as exc:
        return _error(str(exc), 404 if "Historify has" in str(exc) else 400)
    keys = [item.key for item in items]
    matrix = relations.correlation_matrix(
        _pair_returns(closes, keys, kind, intraday),
        keys,
        method,
    )
    top = _strongest(matrix)
    data = {
        "matrix": matrix.__dict__,
        "strongest": top[:10],
        "weakest": top[10:20],
        "near_zero": top[20:],
        "meta": _meta(window, timeframe=timeframe, method=method, returns=kind),
        "quality": _quality_notes(bars),
    }
    return True, {"status": "success", "data": _clean(data)}, 200


# Pair analysis ---------------------------------------------------------------


@dataclass(frozen=True)
class PairRequest:
    """Two instruments and the settings for their pair analysis."""

    first: Instrument
    second: Instrument
    window: Window
    timeframe: str
    kind: ReturnKind
    rolling: int
    max_lag: int
    drop: float


def parse_pair(raw: dict[str, Any]) -> PairRequest:
    first, second = parse_instrument(raw.get("a")), parse_instrument(raw.get("b"))
    if first == second:
        raise RequestError("Pick two different symbols.")
    return PairRequest(
        first=first,
        second=second,
        window=parse_window(raw.get("period")),
        timeframe=parse_choice(raw.get("timeframe"), TIMEFRAMES, "D", "timeframe"),
        kind=parse_kind(raw.get("returns")),
        rolling=int(parse_number(raw.get("window"), 20, *WINDOW_RANGE, "rolling window")),
        max_lag=int(parse_number(raw.get("max_lag"), 5, 1, MAX_LAG, "largest lag")),
        drop=parse_number(raw.get("drop"), 0.4, 0.1, 1.5, "breakdown threshold"),
    )


def _pair_frame(req: PairRequest) -> tuple[pd.DataFrame, pd.DataFrame, dict[str, Bars]]:
    closes, bars = closes_for([req.first, req.second], req.timeframe, req.window)
    joined = pd.concat(
        {"a": closes[req.first.key], "b": closes[req.second.key]}, axis=1, join="inner"
    ).dropna()
    intraday = req.timeframe in INTRADAY_MINUTES
    moves = pd.concat(
        {
            "a": returns(joined["a"], req.kind, intraday),
            "b": returns(joined["b"], req.kind, intraday),
        },
        axis=1,
    ).dropna()
    if len(moves) < req.rolling + relations.MIN_PAIRS:
        raise RequestError(
            f"Only {len(moves)} paired returns are available, too few for a "
            f"{req.rolling}-observation rolling window. Pick a longer period or a smaller window."
        )
    return joined, moves, bars


def _stamp(index: pd.Index) -> list[str]:
    return [d.isoformat() for d in index]


def _breakdown_context(moves: pd.DataFrame, episodes: list[dict[str, Any]]) -> None:
    """Each instrument's compounded return over each breakdown episode."""
    for episode in episodes:
        part = moves.loc[pd.Timestamp(str(episode["start"])) : pd.Timestamp(str(episode["end"]))]
        episode["return_a"] = float((1.0 + part["a"]).prod() - 1.0)
        episode["return_b"] = float((1.0 + part["b"]).prod() - 1.0)


def get_pair(raw: dict[str, Any]) -> ServiceResult:
    """Two instruments: correlation over time, breakdowns, regression and lead-lag."""
    try:
        req = parse_pair(raw)
        joined, moves, bars = _pair_frame(req)
    except RequestError as exc:
        return _error(str(exc), 404 if "Historify has" in str(exc) else 400)
    per_year = PERIODS_PER_YEAR[req.timeframe]
    full = {
        m: relations.correlate(moves["a"].to_numpy(), moves["b"].to_numpy(), m).__dict__
        for m in relations.METHODS
    }
    rolling = relations.rolling_correlation(moves, req.rolling)
    baseline = full["pearson"]["r"] or 0.0
    episodes = relations.breakdowns(rolling, baseline, req.drop, max(2, req.rolling // 4))
    _breakdown_context(moves, episodes)
    betas = relations.rolling_beta(moves["a"], moves["b"], req.rolling)
    sessions = (
        pd.Series(moves.index.normalize(), index=moves.index)
        if req.timeframe in INTRADAY_MINUTES
        else None
    )
    data = {
        "a": req.first.key,
        "b": req.second.key,
        "observations": int(len(moves)),
        "correlation": full,
        "rolling": {
            "dates": _stamp(rolling.index),
            "values": rolling.to_numpy(dtype=float).tolist(),
            "summary": relations.rolling_summary(rolling, req.rolling),
        },
        "breakdowns": {"baseline": baseline, "drop": req.drop, "episodes": episodes},
        "regression": relations.regression(moves["a"].to_numpy(), moves["b"].to_numpy(), per_year),
        "rolling_beta": {
            "dates": _stamp(betas.index),
            "beta": betas["beta"].to_numpy(dtype=float).tolist(),
            "summary": {
                "current": float(betas["beta"].iloc[-1]) if not betas.empty else None,
                "mean": float(betas["beta"].mean()) if not betas.empty else None,
                "instability": float(betas["beta"].std(ddof=1)) if len(betas) > 1 else None,
            },
        },
        "lead_lag": relations.lead_lag(moves["b"], moves["a"], req.max_lag, sessions),
        "prices": {
            "dates": _stamp(joined.index),
            "a": joined["a"].tolist(),
            "b": joined["b"].tolist(),
        },
        "scatter": {"a": moves["a"].tolist()[-3000:], "b": moves["b"].tolist()[-3000:]},
        "meta": _meta(
            req.window,
            timeframe=req.timeframe,
            returns=req.kind,
            window=req.rolling,
            max_lag=req.max_lag,
        ),
        "quality": _quality_notes(bars),
    }
    return True, {"status": "success", "data": _clean(data)}, 200
