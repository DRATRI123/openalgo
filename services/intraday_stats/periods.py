"""Which historical sessions an average is built from.

A period picks a window of sessions before the comparison date, and the
filters then narrow that window (years, months, weekdays). Only sessions
strictly before the comparison date are ever eligible, so the session being
compared, complete or not, never feeds its own average.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date

import numpy as np

#: Preset periods: years back from the comparison date, or a count of the
#: latest usable sessions.
YEAR_PRESETS = {"1y": 1, "2y": 2, "3y": 3, "5y": 5, "10y": 10}
SESSION_PRESETS = {"30d": 30, "60d": 60, "90d": 90, "180d": 180}
PRESET_LABELS = {
    "all": "All sessions",
    "1y": "Last 1 year",
    "2y": "Last 2 years",
    "3y": "Last 3 years",
    "5y": "Last 5 years",
    "10y": "Last 10 years",
    "30d": "Last 30 sessions",
    "60d": "Last 60 sessions",
    "90d": "Last 90 sessions",
    "180d": "Last 180 sessions",
    "custom": "Custom range",
}
PRESETS = tuple(PRESET_LABELS)
WEEKDAY_NAMES = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")


@dataclass(frozen=True)
class Period:
    """One historical period: a preset, or a custom start and end date."""

    preset: str
    start: date | None = None
    end: date | None = None

    @property
    def key(self) -> str:
        if self.preset == "custom":
            return f"custom:{self.start}:{self.end}"
        return self.preset

    @property
    def label(self) -> str:
        if self.preset == "custom":
            return f"{self.start:%d %b %Y} to {self.end:%d %b %Y}"
        return PRESET_LABELS[self.preset]


@dataclass(frozen=True)
class SessionFilter:
    """Narrows a period. Empty tuples mean no restriction."""

    exclude_current_year: bool = False
    exclude_current_month: bool = False
    years: tuple[int, ...] = ()
    months: tuple[int, ...] = ()
    weekdays: tuple[int, ...] = ()

    @property
    def key(self) -> str:
        return (
            f"{int(self.exclude_current_year)}{int(self.exclude_current_month)}"
            f"|{self.years}|{self.months}|{self.weekdays}"
        )


def years_before(day: date, years: int) -> date:
    """The same calendar day ``years`` earlier; 29 February becomes 28 February."""
    try:
        return day.replace(year=day.year - years)
    except ValueError:
        return day.replace(year=day.year - years, day=28)


def select_sessions(
    dates: Sequence[date],
    usable: np.ndarray,
    before: date,
    period: Period,
    session_filter: SessionFilter,
) -> np.ndarray:
    """The rows of ``dates`` that belong to the period after the filters.

    Args:
        dates: Every session date, ascending.
        usable: Which of them passed the data-quality checks.
        before: The comparison date; only earlier sessions are eligible.
        period: The window of sessions.
        session_filter: The narrowing applied inside the window.

    Returns:
        A boolean mask over ``dates``.
    """
    days = np.array(dates, dtype="datetime64[D]")
    mask = usable & (days < np.datetime64(before))

    if period.preset in YEAR_PRESETS:
        mask &= days >= np.datetime64(years_before(before, YEAR_PRESETS[period.preset]))
    elif period.preset in SESSION_PRESETS:
        latest = np.flatnonzero(mask)[-SESSION_PRESETS[period.preset] :]
        mask = np.zeros(len(days), dtype=bool)
        mask[latest] = True
    elif period.preset == "custom" and period.start and period.end:
        mask &= (days >= np.datetime64(period.start)) & (days <= np.datetime64(period.end))

    if not mask.any():
        return mask

    years = np.array([d.year for d in dates])
    months = np.array([d.month for d in dates])
    weekdays = np.array([d.weekday() for d in dates])
    if session_filter.exclude_current_year:
        mask &= years != before.year
    if session_filter.exclude_current_month:
        mask &= ~((years == before.year) & (months == before.month))
    if session_filter.years:
        mask &= np.isin(years, session_filter.years)
    if session_filter.months:
        mask &= np.isin(months, session_filter.months)
    if session_filter.weekdays:
        mask &= np.isin(weekdays, session_filter.weekdays)
    return mask
