"""The Intraday Average statistics core: sessions, periods, statistics and the Excel writer.

Every number asserted here is worked out by hand from a few synthetic sessions,
so a change in how a missing candle, a duplicate or a holiday is treated
changes a test.
"""

from __future__ import annotations

import io
import zipfile
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import pytest

from services.intraday_stats import engine
from services.intraday_stats.periods import Period, SessionFilter, select_sessions, years_before
from services.intraday_stats.sessions import (
    QUALITY_COMPLETE,
    QUALITY_GAPS,
    QUALITY_HOLIDAY,
    QUALITY_NO_OPEN,
    QUALITY_PARTIAL,
    SESSION_MINUTES,
    build_grid,
    minute_index,
    minute_labels,
)
from services.intraday_stats.xlsx import write_xlsx

IST = ZoneInfo("Asia/Kolkata")


def session_candles(day: date, closes, start_open: float | None = None, skip=()):
    """1-minute candles for one session; each candle opens at the previous close."""
    base = int(datetime(day.year, day.month, day.day, 9, 15, tzinfo=IST).timestamp())
    rows = []
    previous = start_open if start_open is not None else closes[0]
    for i, close in enumerate(closes):
        if i not in skip:
            rows.append(
                {
                    "timestamp": base + 60 * i,
                    "open": previous,
                    "high": max(previous, close) + 1,
                    "low": min(previous, close) - 1,
                    "close": close,
                    "volume": 10,
                }
            )
        previous = close
    return rows


def linear(open_: float, step: float) -> list[float]:
    """A session that moves ``step`` points every minute from ``open_``."""
    return [open_ + step * (i + 1) for i in range(SESSION_MINUTES)]


def frame(*sessions) -> pd.DataFrame:
    rows = []
    for session in sessions:
        rows.extend(session)
    return pd.DataFrame(rows)


class TestLabels:
    def test_session_holds_375_minutes_from_0915_to_1529(self):
        labels = minute_labels()
        assert len(labels) == 375
        assert labels[0] == "09:15" and labels[-1] == "15:29"

    def test_minute_index_outside_the_session_is_none(self):
        assert minute_index("09:15") == 0
        assert minute_index("15:29") == 374
        assert minute_index("15:30") is None
        assert minute_index("09:14") is None
        assert minute_index("nonsense") is None


class TestGrid:
    def test_missing_candle_stays_missing_and_is_never_zero(self):
        day = date(2026, 3, 2)
        grid = build_grid(frame(session_candles(day, linear(100, 1), skip={10})))
        assert np.isnan(grid.close[0, 10])
        assert grid.candles[0] == 374
        assert grid.quality == [QUALITY_GAPS]

    def test_complete_session(self):
        grid = build_grid(frame(session_candles(date(2026, 3, 2), linear(100, 1))))
        assert grid.quality == [QUALITY_COMPLETE]
        assert grid.close[0, 0] == 101

    def test_candles_outside_the_session_are_dropped_and_counted(self):
        rows = session_candles(date(2026, 3, 2), linear(100, 1))
        late = dict(rows[-1], timestamp=rows[-1]["timestamp"] + 60)
        early = dict(rows[0], timestamp=rows[0]["timestamp"] - 60)
        grid = build_grid(pd.DataFrame([early, *rows, late]))
        assert grid.off_grid == 2
        assert grid.candles[0] == 375

    def test_duplicate_keeps_the_last_candle(self):
        rows = session_candles(date(2026, 3, 2), linear(100, 1))
        corrected = dict(rows[5], close=500.0, high=501.0)
        grid = build_grid(pd.DataFrame([*rows, corrected]))
        assert grid.duplicates == 1
        assert grid.close[0, 5] == 500.0

    def test_impossible_price_is_dropped(self):
        rows = session_candles(date(2026, 3, 2), linear(100, 1))
        rows[7] = dict(rows[7], close=0.0)
        rows[8] = dict(rows[8], high=rows[8]["low"] - 5)
        grid = build_grid(pd.DataFrame(rows))
        assert grid.invalid == 2
        assert np.isnan(grid.close[0, 7]) and np.isnan(grid.close[0, 8])

    def test_short_session_is_partial_and_not_usable(self):
        grid = build_grid(frame(session_candles(date(2026, 3, 2), linear(100, 1)[:120])))
        assert grid.quality == [QUALITY_PARTIAL]
        assert not grid.usable()[0]

    def test_session_without_its_0915_candle_is_not_usable(self):
        grid = build_grid(frame(session_candles(date(2026, 3, 2), linear(100, 1), skip={0})))
        assert grid.quality == [QUALITY_NO_OPEN]
        assert not grid.usable().any()

    def test_candles_on_a_holiday_are_left_out(self):
        day = date(2026, 11, 9)
        grid = build_grid(frame(session_candles(day, linear(100, 1))), holidays={day})
        assert grid.quality == [QUALITY_HOLIDAY]
        assert not grid.usable().any()

    def test_millisecond_and_text_timestamps_land_on_the_same_minute(self):
        rows = session_candles(date(2026, 3, 2), linear(100, 1))
        ms = pd.DataFrame(rows).assign(timestamp=lambda f: f["timestamp"] * 1000)
        text = pd.DataFrame(rows).assign(
            timestamp=lambda f: [
                datetime.fromtimestamp(t, IST).strftime("%Y-%m-%d %H:%M:%S") for t in f["timestamp"]
            ]
        )
        assert build_grid(ms).candles[0] == 375
        assert build_grid(text).candles[0] == 375

    def test_empty_input_is_an_empty_grid(self):
        assert build_grid(pd.DataFrame()).size == 0


class TestPeriods:
    DATES = [date(2024, 1, 1) + timedelta(days=i) for i in range(0, 900, 3)]

    def mask(self, period, session_filter=None, before=date(2026, 6, 1)):
        usable = np.ones(len(self.DATES), dtype=bool)
        return select_sessions(
            self.DATES, usable, before, period, session_filter or SessionFilter()
        )

    def chosen(self, mask):
        return [d for d, m in zip(self.DATES, mask, strict=True) if m]

    def test_never_uses_the_comparison_date_or_later(self):
        before = self.DATES[50]
        chosen = self.chosen(self.mask(Period("all"), before=before))
        assert chosen and max(chosen) < before

    def test_year_preset_starts_that_many_years_back(self):
        chosen = self.chosen(self.mask(Period("1y")))
        assert min(chosen) >= date(2025, 6, 1)

    def test_session_preset_takes_the_latest_usable_sessions(self):
        usable = np.ones(len(self.DATES), dtype=bool)
        usable[-5:] = False
        mask = select_sessions(self.DATES, usable, date(2030, 1, 1), Period("30d"), SessionFilter())
        chosen = self.chosen(mask)
        assert len(chosen) == 30
        assert chosen[-1] == self.DATES[-6]

    def test_custom_range_is_inclusive(self):
        start, end = self.DATES[3], self.DATES[6]
        assert self.chosen(self.mask(Period("custom", start, end))) == self.DATES[3:7]

    def test_filters_narrow_by_weekday_month_and_year(self):
        chosen = self.chosen(
            self.mask(Period("all"), SessionFilter(years=(2025,), months=(3,), weekdays=(2,)))
        )
        assert chosen
        assert all(d.year == 2025 and d.month == 3 and d.weekday() == 2 for d in chosen)

    def test_excluding_the_current_year_and_month(self):
        before = date(2025, 3, 20)
        year = self.chosen(
            self.mask(Period("all"), SessionFilter(exclude_current_year=True), before)
        )
        month = self.chosen(
            self.mask(Period("all"), SessionFilter(exclude_current_month=True), before)
        )
        assert all(d.year != 2025 for d in year)
        assert all(not (d.year == 2025 and d.month == 3) for d in month)
        assert any(d.year == 2025 for d in month)

    def test_29_february_goes_back_to_28_february(self):
        assert years_before(date(2024, 2, 29), 1) == date(2023, 2, 28)


@pytest.fixture
def three_sessions():
    """Sessions moving +1, +2 and -1 point a minute from opens of 100, 200 and 100."""
    days = [date(2026, 3, 2), date(2026, 3, 3), date(2026, 3, 4)]
    grid = build_grid(
        frame(
            session_candles(days[0], linear(100, 1), start_open=100),
            session_candles(days[1], linear(200, 2), start_open=200),
            session_candles(days[2], linear(100, -0.1), start_open=100),
        )
    )
    return grid, np.ones(3, dtype=bool)


class TestStatistics:
    def test_movement_is_measured_from_each_sessions_own_open(self, three_sessions):
        grid, rows = three_sessions
        moves = engine.movement(grid, rows)
        assert moves.points[:, 0].tolist() == pytest.approx([1, 2, -0.1])
        assert moves.percent[:, 0].tolist() == pytest.approx([1, 1, -0.1])

    def test_minute_stats(self, three_sessions):
        grid, rows = three_sessions
        stats = engine.minute_stats(engine.movement(grid, rows).points)
        assert stats["mean"][0] == pytest.approx((1 + 2 - 0.1) / 3)
        assert stats["median"][0] == pytest.approx(1)
        assert stats["min"][0] == pytest.approx(-0.1)
        assert stats["max"][0] == pytest.approx(2)
        assert stats["count"][0] == 3
        assert stats["positive"][0] == 2 and stats["negative"][0] == 1
        assert stats["positive_pct"][0] == pytest.approx(200 / 3)
        assert stats["std"][0] == pytest.approx(np.std([1, 2, -0.1], ddof=1))

    def test_a_missing_minute_is_skipped_not_counted_as_zero(self):
        values = np.array([[1.0, np.nan], [3.0, 4.0]])
        stats = engine.minute_stats(values)
        assert stats["mean"][1] == 4.0
        assert stats["count"][1] == 1
        assert np.isnan(stats["std"][1])

    def test_window_move_runs_from_its_first_open_to_its_last_close(self, three_sessions):
        grid, rows = three_sessions
        windows = {w["window"]: w for w in engine.window_stats(grid, rows)}
        first_five = windows["First 5 minutes"]["points"]
        assert first_five["mean"] == pytest.approx((5 + 10 - 0.5) / 3)
        assert windows["15:00 to 15:30"]["start"] == "15:00"
        assert windows["15:00 to 15:30"]["end"] == "15:29"

    def test_day_stats(self, three_sessions):
        grid, rows = three_sessions
        day = engine.day_stats(grid, rows)
        assert day["sessions"] == 3
        assert day["high_time_median"] == "15:29"
        assert day["low_time_median"] == "09:15"
        # Gaps: 200 - 475 and 100 - 950, both from the previous session's close.
        assert day["gap_sessions"] == 2
        assert day["gap_points"] == pytest.approx(((200 - 475) + (100 - 950)) / 2)

    def test_gap_is_not_taken_across_a_long_break_in_the_data(self):
        grid = build_grid(
            frame(
                session_candles(date(2026, 1, 5), linear(100, 1), start_open=100),
                session_candles(date(2026, 3, 2), linear(100, 1), start_open=100),
            )
        )
        assert engine.day_stats(grid, np.ones(2, dtype=bool))["gap_sessions"] == 0

    def test_today_summary_places_today_among_the_sessions(self, three_sessions):
        grid, rows = three_sessions
        moves = engine.movement(grid, rows)
        stats = {
            "points": engine.minute_stats(moves.points),
            "percent": engine.minute_stats(moves.percent),
        }
        closes = np.full(SESSION_MINUTES, np.nan)
        closes[:3] = [101.5, 103.0, 104.5]
        opens = np.full(SESSION_MINUTES, np.nan)
        opens[:3] = [100.0, 101.5, 103.0]
        today = engine.today_path(date(2026, 3, 5), opens, closes + 1, opens - 1, closes)
        summary = engine.today_summary(today, grid, rows, stats)
        assert summary is not None
        assert summary["minute"] == "09:17"
        assert summary["points"] == pytest.approx(4.5)
        assert summary["average_points"] == pytest.approx((3 + 6 - 0.3) / 3)
        assert summary["percentile_points"] == pytest.approx(100 * 2 / 3)

    def test_identical_session_scores_100_and_ranks_first(self, three_sessions):
        grid, rows = three_sessions
        r = 0
        today = engine.today_path(
            date(2026, 3, 5), grid.open[r], grid.high[r], grid.low[r], grid.close[r]
        )
        similar = engine.similar_sessions(grid, rows, today, upto=100)
        assert similar[0]["similarity"] == pytest.approx(100)
        assert similar[0]["correlation"] == pytest.approx(1)
        assert [s["date"] for s in similar][-1] == "2026-03-04"

    def test_too_few_candles_gives_no_similar_sessions(self, three_sessions):
        grid, rows = three_sessions
        opens = np.full(SESSION_MINUTES, np.nan)
        opens[:2] = 100.0
        today = engine.today_path(date(2026, 3, 5), opens, opens, opens, opens)
        assert engine.similar_sessions(grid, rows, today, upto=1) == []


class TestXlsx:
    def test_workbook_opens_and_holds_the_rows(self):
        content = write_xlsx(
            "NIFTY Last 1 year", ["Time", "Avg pts"], [["09:15", 1.5], ["09:16", None]]
        )
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            names = set(archive.namelist())
            sheet = archive.read("xl/worksheets/sheet1.xml").decode()
            workbook = archive.read("xl/workbook.xml").decode()
        assert {"[Content_Types].xml", "xl/workbook.xml", "xl/styles.xml"} <= names
        assert "<v>1.5</v>" in sheet
        assert '<c r="B3"' not in sheet
        assert 'name="NIFTY Last 1 year"' in workbook

    def test_text_is_escaped_and_sheet_name_is_made_legal(self):
        content = write_xlsx("a/b:c[d]" * 10, ["<Time & place>"], [[float("nan")]])
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            sheet = archive.read("xl/worksheets/sheet1.xml").decode()
            workbook = archive.read("xl/workbook.xml").decode()
        assert "&lt;Time &amp; place&gt;" in sheet
        assert 'name="abcdabcdabcdabcdabcdabcdabcdabc"' in workbook
