"""Quant Research terminal: every single-instrument section behind one shared filter set.

The page sends the same filters to each section (symbol, timeframe, period,
rolling window, return type, risk-free rate, benchmark) and loads a section
only when the trader opens it. A section's result is cached under those
filters and the dataset's last candle and count, so a Historify download is
picked up on the next request and nothing is recalculated on every view.

Sessions are what seasonality and gaps are about, so those two always read
daily candles. The intraday section always reads intraday ones: the chosen
timeframe when it is intraday, 1-minute candles otherwise, over at most the
last two years.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from functools import partial
from typing import Any

import pandas as pd

from database.market_calendar_db import get_holidays_by_year
from services.quant_research import (
    candles,
    distribution,
    intraday,
    overview,
    ranges,
    risk,
    seasonal,
    timeseries,
    volatility,
)
from services.quant_research.data import (
    INTRADAY_MINUTES,
    MAX_INTRADAY_DAYS,
    PERIODS_PER_YEAR,
    TIMEFRAMES,
    Bars,
    Instrument,
    ReturnKind,
    load_intraday,
    resample_bars,
    returns,
)
from services.quant_research.inventory import SESSIONS
from services.quant_research_service import (
    TIMEFRAME_LABELS,
    WINDOW_RANGE,
    RequestError,
    ServiceResult,
    Window,
    _clean,
    _error,
    _meta,
    _signature,
    daily_bars,
    parse_choice,
    parse_instrument,
    parse_kind,
    parse_number,
    parse_window,
)
from utils.logging import get_logger
from utils.thread_safe_cache import LockedTTLCache

logger = get_logger(__name__)

# Full intraday candles are five columns, so fewer are kept than closes-only:
# two years of 1-minute candles is about 9 MB, so this stays under 40 MB.
_OHLC_CACHE = LockedTTLCache(maxsize=4, ttl=600)
_SECTION_CACHE = LockedTTLCache(maxsize=96, ttl=900)

DEFAULT_RISK_FREE = 6.5


@dataclass(frozen=True)
class Study:
    """The filters every section shares."""

    item: Instrument
    timeframe: str
    window: Window
    rolling: int
    kind: ReturnKind
    risk_free: float
    gap_threshold: float
    benchmark: Instrument | None

    @property
    def intraday(self) -> bool:
        return self.timeframe in INTRADAY_MINUTES

    @property
    def periods(self) -> float:
        return PERIODS_PER_YEAR[self.timeframe]


def parse_study(raw: dict[str, Any]) -> Study:
    """The shared filters, each checked and given its default."""
    bench_raw = raw.get("benchmark")
    return Study(
        item=parse_instrument(raw),
        timeframe=parse_choice(raw.get("timeframe"), TIMEFRAMES, "D", "timeframe"),
        window=parse_window(raw.get("period")),
        rolling=int(parse_number(raw.get("rolling"), 20, *WINDOW_RANGE, "rolling window")),
        kind=parse_kind(raw.get("kind")),
        risk_free=parse_number(raw.get("risk_free"), DEFAULT_RISK_FREE, 0.0, 25.0, "risk-free rate")
        / 100.0,
        gap_threshold=parse_number(raw.get("gap_threshold"), 0.25, 0.01, 10.0, "gap threshold"),
        benchmark=parse_instrument(bench_raw) if bench_raw else None,
    )


def _intraday_window(window: Window) -> Window:
    if (window.end - window.start).days <= MAX_INTRADAY_DAYS:
        return window
    return Window(window.end - timedelta(days=MAX_INTRADAY_DAYS), window.end, window.preset)


def _require(frame: pd.DataFrame, study: Study, timeframe: str) -> None:
    if len(frame) < 3:
        raise RequestError(
            f"Historify has fewer than three usable {TIMEFRAME_LABELS[timeframe].lower()} "
            f"candles for {study.item.symbol} ({study.item.exchange}) in this period. "
            f"Pick a longer period or download more history."
        )


def intraday_frame(study: Study) -> tuple[Bars, str, Window]:
    """Intraday candles for the study, at most the last two years."""
    timeframe = study.timeframe if study.intraday else "1m"
    span = _intraday_window(study.window)
    signature = _signature(study.item, "1m")
    key = (timeframe, study.item, span.start, span.end, signature)
    bars = _OHLC_CACHE.get_or_load(
        key, partial(load_intraday, study.item, timeframe, span.start, span.end)
    )
    _require(bars.frame, study, timeframe)
    return bars, timeframe, span


def session_frame(study: Study) -> Bars:
    """Daily candles for the study's period."""
    bars = daily_bars([study.item], study.window)[study.item.key]
    _require(bars.frame, study, "D")
    return bars


def study_frame(study: Study) -> tuple[Bars, Window]:
    """Candles at the study's own timeframe."""
    if study.intraday:
        bars, _, span = intraday_frame(study)
        return bars, span
    bars = session_frame(study)
    frame = resample_bars(bars.frame, study.timeframe)
    _require(frame, study, study.timeframe)
    return Bars(bars.instrument, frame, bars.removed), study.window


def _returns(frame: pd.DataFrame, kind: ReturnKind, intraday_tf: bool) -> pd.Series:
    return returns(frame["close"], kind, intraday_tf)


def _benchmark_returns(study: Study) -> pd.Series | None:
    if study.benchmark is None or study.benchmark == study.item:
        return None
    bench = Study(
        study.benchmark,
        study.timeframe,
        study.window,
        study.rolling,
        study.kind,
        study.risk_free,
        study.gap_threshold,
        None,
    )
    bars, _ = study_frame(bench)
    return _returns(bars.frame, study.kind, study.intraday)


# Sections ----------------------------------------------------------------------


def _overview(study: Study) -> tuple[dict[str, Any], Bars, Window, str]:
    bars, span = study_frame(study)
    frame = bars.frame
    data = overview.report(
        frame,
        _returns(frame, study.kind, study.intraday),
        study.intraday,
        study.periods,
        study.rolling,
        study.risk_free,
    )
    return data, bars, span, study.timeframe


def _candles(study: Study) -> tuple[dict[str, Any], Bars, Window, str]:
    bars, span = study_frame(study)
    return candles.report(bars.frame, study.intraday), bars, span, study.timeframe


def _returns_section(study: Study) -> tuple[dict[str, Any], Bars, Window, str]:
    bars, span = study_frame(study)
    other: ReturnKind = "log" if study.kind == "simple" else "simple"
    chosen = _returns(bars.frame, study.kind, study.intraday) * 100.0
    data = distribution.report(chosen, _returns(bars.frame, other, study.intraday) * 100.0)
    data["kind"] = study.kind
    return data, bars, span, study.timeframe


def _volatility(study: Study) -> tuple[dict[str, Any], Bars, Window, str]:
    bars, span = study_frame(study)
    data = volatility.report(bars.frame, study.intraday, study.periods, study.rolling)
    if study.intraday:
        data["realized"] = volatility.realized_by_session(bars.frame)
    return data, bars, span, study.timeframe


def _garch(study: Study) -> tuple[dict[str, Any], Bars, Window, str]:
    if study.intraday:
        raise RequestError(
            "GARCH models are fitted on daily, weekly or monthly candles. Pick one of those "
            "timeframes."
        )
    bars, span = study_frame(study)
    log_returns = returns(bars.frame["close"], "log", False)
    return volatility.garch(log_returns, study.periods), bars, span, study.timeframe


def _intraday(study: Study) -> tuple[dict[str, Any], Bars, Window, str]:
    bars, timeframe, span = intraday_frame(study)
    data = intraday.report(bars.frame, SESSIONS.get(study.item.exchange))
    data["clamped"] = span != study.window
    return data, bars, span, timeframe


def _seasonality(study: Study) -> tuple[dict[str, Any], Bars, Window, str]:
    bars = session_frame(study)
    data = seasonal.report(bars.close, study.item.exchange, get_holidays_by_year)
    return data, bars, study.window, "D"


def _gaps(study: Study) -> tuple[dict[str, Any], Bars, Window, str]:
    bars = session_frame(study)
    data = {
        "gaps": ranges.gap_report(bars.frame, study.gap_threshold),
        "ranges": ranges.range_report(bars.frame, study.rolling),
    }
    return data, bars, study.window, "D"


def _timeseries(study: Study) -> tuple[dict[str, Any], Bars, Window, str]:
    bars, span = study_frame(study)
    chosen = _returns(bars.frame, "log", study.intraday)
    return timeseries.report(bars.close, chosen, study.rolling), bars, span, study.timeframe


def _risk(study: Study) -> tuple[dict[str, Any], Bars, Window, str]:
    bars, span = study_frame(study)
    simple = _returns(bars.frame, "simple", study.intraday)
    bench: pd.Series | None = None
    missing: str | None = None
    if study.benchmark is not None:
        try:
            bench = _benchmark_returns(_with_kind(study, "simple"))
        except RequestError as exc:
            missing = str(exc)
    data = risk.report(bars.close, simple, study.risk_free, study.periods, bench)
    if missing:
        data["benchmark"] = {"available": False, "reason": missing}
    return data, bars, span, study.timeframe


def _with_kind(study: Study, kind: ReturnKind) -> Study:
    return Study(
        study.item,
        study.timeframe,
        study.window,
        study.rolling,
        kind,
        study.risk_free,
        study.gap_threshold,
        study.benchmark,
    )


SECTIONS: dict[str, Callable[[Study], tuple[dict[str, Any], Bars, Window, str]]] = {
    "overview": _overview,
    "candles": _candles,
    "returns": _returns_section,
    "volatility": _volatility,
    "garch": _garch,
    "intraday": _intraday,
    "seasonality": _seasonality,
    "gaps": _gaps,
    "timeseries": _timeseries,
    "risk": _risk,
}


def _compute(name: str, study: Study) -> dict[str, Any]:
    data, bars, span, timeframe = SECTIONS[name](study)
    data["meta"] = _meta(
        span,
        symbol=study.item.symbol,
        exchange=study.item.exchange,
        timeframe=timeframe,
        timeframe_label=TIMEFRAME_LABELS[timeframe],
        candles=len(bars.frame),
        first=bars.frame.index[0].isoformat() if len(bars.frame) else None,
        last=bars.frame.index[-1].isoformat() if len(bars.frame) else None,
        periods_per_year=PERIODS_PER_YEAR[timeframe],
        rolling=study.rolling,
        kind=study.kind,
        risk_free_pct=study.risk_free * 100,
        benchmark=study.benchmark.key if study.benchmark else None,
    )
    data["quality"] = {k: v for k, v in bars.removed.items() if v}
    return _clean(data)


def _optional_signature(item: Instrument | None, interval: str) -> tuple[Any, ...] | None:
    if item is None:
        return None
    try:
        return _signature(item, interval)
    except RequestError:
        return None


def get_section(name: str, raw: dict[str, Any]) -> ServiceResult:
    """One section of the terminal for the shared filters."""
    if name not in SECTIONS:
        return _error("That section does not exist. Refresh the page.", 404)
    try:
        study = parse_study(raw)
        signatures = (
            _signature(study.item, "1m" if name == "intraday" or study.intraday else "D"),
            _optional_signature(study.benchmark, "1m" if study.intraday else "D")
            if name == "risk"
            else None,
        )
        key = (name, study, signatures)
        data = _SECTION_CACHE.get_or_load(key, partial(_compute, name, study))
    except RequestError as exc:
        return _error(str(exc), 404 if "Historify has" in str(exc) else 400)
    return True, {"status": "success", "data": data}, 200
