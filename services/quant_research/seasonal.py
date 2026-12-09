"""Calendar effects on session returns, each with a test of whether it is real.

Every comparison here is one of many a trader could make, so the p-values are
also adjusted together (Benjamini-Hochberg). A difference that survives is a
description of this history, not a forecast: it needs testing on data it was
not found in before anything is traded on it.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from datetime import date
from typing import Any

import numpy as np
import pandas as pd
from scipy import stats

from services.quant_research.inventory import CALENDAR_VENUE
from services.quant_research.measures import finite, proportion
from services.quant_research.relations import benjamini_hochberg
from services.quant_research.single import MONTHS, WEEKDAYS

HolidayLookup = Callable[[int], Iterable[Any]]
TURN_DAYS_BEFORE = 1
TURN_DAYS_AFTER = 3


def _group(values: pd.Series, keys: np.ndarray, names: list[str]) -> list[dict[str, Any]]:
    rows = []
    for key, name in enumerate(names):
        part = finite(values[keys == key])
        n = int(part.size)
        rows.append(
            {
                "label": name,
                "n": n,
                "mean": float(part.mean()) if n else None,
                "median": float(np.median(part)) if n else None,
                "std": float(part.std(ddof=1)) if n > 1 else None,
                "up": proportion(int((part > 0).sum()), n),
            }
        )
    return rows


def _differ(values: pd.Series, keys: np.ndarray, name: str) -> dict[str, Any] | None:
    groups = [finite(values[keys == k]) for k in np.unique(keys)]
    groups = [g for g in groups if g.size >= 3]
    if len(groups) < 2:
        return None
    kw = stats.kruskal(*groups)
    anova = stats.f_oneway(*groups)
    return {
        "name": name,
        "kruskal_p": float(kw.pvalue),
        "anova_p": float(anova.pvalue),
        "null": "Every group has the same return distribution",
    }


def _two_groups(values: pd.Series, mask: pd.Series, label: str) -> dict[str, Any] | None:
    inside, outside = finite(values[mask]), finite(values[~mask])
    if inside.size < 3 or outside.size < 3:
        return None
    welch = stats.ttest_ind(inside, outside, equal_var=False)
    mann = stats.mannwhitneyu(inside, outside, alternative="two-sided")
    return {
        "name": label,
        "n": int(inside.size),
        "mean": float(inside.mean()),
        "rest_mean": float(outside.mean()),
        "up": proportion(int((inside > 0).sum()), int(inside.size)),
        "welch_p": float(welch.pvalue),
        "mann_whitney_p": float(mann.pvalue),
        "null": "These sessions return the same as all others",
    }


def turn_of_month(index: pd.DatetimeIndex) -> pd.Series:
    """Sessions in the last one and first three of each month.

    A month the data starts part-way through has no first sessions in it,
    and a month it ends part-way through (usually the current one) has no
    last sessions yet, so neither edge is labelled.
    """
    frame = pd.DataFrame({"month": index.to_period("M")}, index=index)
    first = frame.groupby("month").cumcount()
    last = frame.iloc[::-1].groupby("month").cumcount().iloc[::-1]
    opening = first < TURN_DAYS_AFTER
    closing = last < TURN_DAYS_BEFORE
    start_month_begin = pd.offsets.BMonthBegin().rollback(index[0].normalize())
    if index[0].normalize() > start_month_begin:
        opening &= frame["month"] != frame["month"].iloc[0]
    end_month_end = pd.offsets.BMonthEnd().rollforward(index[-1].normalize())
    if index[-1].normalize() < end_month_end:
        closing &= frame["month"] != frame["month"].iloc[-1]
    return pd.Series((opening | closing).to_numpy(), index=index)


def closed_days(exchange: str, first: int, last: int, holidays: HolidayLookup) -> set[date]:
    """Weekday holidays of the exchange's calendar between two years."""
    venue = CALENDAR_VENUE.get(exchange)
    closed: set[date] = set()
    if venue is None:
        return closed
    for year in range(first, last + 1):
        for holiday in holidays(year):
            if venue in (holiday.get("closed_exchanges") or []):
                closed.add(date.fromisoformat(str(holiday["date"])[:10]))
    return closed


def holiday_neighbours(index: pd.DatetimeIndex, closed: set[date]) -> tuple[pd.Series, pd.Series]:
    """Sessions just before and just after a weekday exchange holiday."""
    before = [(stamp + pd.offsets.BDay(1)).date() in closed for stamp in index]
    after = [(stamp - pd.offsets.BDay(1)).date() in closed for stamp in index]
    return pd.Series(before, index=index), pd.Series(after, index=index)


def report(close: pd.Series, exchange: str, holidays: HolidayLookup) -> dict[str, Any]:
    """The seasonality section, on session returns in percent."""
    daily = close.pct_change().dropna() * 100.0
    index = pd.DatetimeIndex(daily.index)
    monthly = close.resample("ME").last().pct_change().dropna() * 100.0
    m_index = pd.DatetimeIndex(monthly.index)
    quarterly = close.resample("QE").last().pct_change().dropna() * 100.0
    tests = [
        _differ(daily, index.dayofweek.to_numpy(), "Weekday"),
        _differ(monthly, m_index.month.to_numpy() - 1, "Calendar month"),
        _differ(quarterly, pd.DatetimeIndex(quarterly.index).quarter.to_numpy() - 1, "Quarter"),
    ]
    closed = closed_days(exchange, index[0].year, index[-1].year + 1, holidays)
    before, after = holiday_neighbours(index, closed)
    effects = [
        _two_groups(daily, turn_of_month(index), "Turn of month (last 1 and first 3 sessions)"),
        _two_groups(daily, pd.Series(index.day <= 10, index=index), "First ten days of the month"),
        _two_groups(daily, before, "Session before a holiday") if closed else None,
        _two_groups(daily, after, "Session after a holiday") if closed else None,
    ]
    kept = [t for t in tests if t] + [e for e in effects if e]
    p_values = [t.get("kruskal_p", t.get("welch_p")) for t in kept]
    for row, adjusted in zip(kept, benjamini_hochberg(p_values), strict=True):
        row["adjusted_p"] = adjusted
    return {
        "weekday": [
            row for row in _group(daily, index.dayofweek.to_numpy(), list(WEEKDAYS)) if row["n"]
        ],
        "month": _group(monthly, m_index.month.to_numpy() - 1, list(MONTHS)),
        "month_daily": _group(daily, index.month.to_numpy() - 1, list(MONTHS)),
        "quarter": _group(
            quarterly,
            pd.DatetimeIndex(quarterly.index).quarter.to_numpy() - 1,
            ["Q1", "Q2", "Q3", "Q4"],
        ),
        "group_tests": [t for t in tests if t],
        "effects": [e for e in effects if e],
        "sessions": int(daily.size),
        "years": round((index[-1] - index[0]).days / 365.25, 1) if len(index) > 1 else 0,
    }
