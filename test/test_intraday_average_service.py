"""The Intraday Average service and its routes.

Historify, the market calendar and the broker's history API are replaced by
fakes, so no test reads a real database or reaches a broker. The clock is
fixed at 11:00 IST on Friday 6 March 2026.
"""

from __future__ import annotations

import io
import sys
import zipfile
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import pandas as pd
import pytest

from services import intraday_average_service as service
from services.intraday_stats.sessions import SESSION_MINUTES

IST = ZoneInfo("Asia/Kolkata")
NOW = datetime(2026, 3, 6, 11, 0, tzinfo=IST)


def candles(day: date, open_: float, step: float, minutes: int = SESSION_MINUTES):
    base = int(datetime(day.year, day.month, day.day, 9, 15, tzinfo=IST).timestamp())
    rows, previous = [], open_
    for i in range(minutes):
        close = open_ + step * (i + 1)
        rows.append(
            {
                "timestamp": base + 60 * i,
                "open": previous,
                "high": max(previous, close) + 1,
                "low": min(previous, close) - 1,
                "close": close,
                "volume": 0,
                "oi": 0,
            }
        )
        previous = close
    return rows


def weekdays(start: date, count: int) -> list[date]:
    days: list[date] = []
    day = start
    while len(days) < count:
        if day.weekday() < 5:
            days.append(day)
        day += timedelta(days=1)
    return days


HISTORY_DAYS = weekdays(date(2026, 2, 2), 20)  # 2 Feb to 27 Feb 2026
HOLIDAY = date(2026, 2, 17)


class Fakes:
    def __init__(self) -> None:
        rows = []
        for n, day in enumerate(HISTORY_DAYS):
            rows.extend(candles(day, 20000 + n, 1 if n % 2 == 0 else -1))
        rows.extend(candles(date(2026, 3, 2), 21000, 2, minutes=60))  # a broken download
        self.history = pd.DataFrame(rows)
        self.broker_calls: list[dict] = []
        self.broker_reply: tuple = (
            True,
            {"status": "success", "data": candles(NOW.date(), 21000, 0.5, 105)},
            200,
        )
        self.catalog = [
            {
                "symbol": "NIFTY",
                "exchange": "NSE_INDEX",
                "interval": "1m",
                "first_timestamp": int(self.history["timestamp"].min()),
                "last_timestamp": int(self.history["timestamp"].max()),
                "record_count": len(self.history),
            },
            {"symbol": "NIFTY", "exchange": "NSE_INDEX", "interval": "D", "record_count": 10},
            {"symbol": "CRUDEOIL", "exchange": "MCX", "interval": "1m", "record_count": 10},
        ]

    def get_data_range(self, symbol, exchange, interval):
        for entry in self.catalog:
            if (entry["symbol"], entry["exchange"], entry["interval"]) == (
                symbol,
                exchange,
                interval,
            ):
                return entry
        return None

    def get_ohlcv(self, symbol, exchange, interval, start_timestamp=None, end_timestamp=None):
        return (
            self.history.copy() if (symbol, exchange) == ("NIFTY", "NSE_INDEX") else pd.DataFrame()
        )

    def get_history(self, **kwargs):
        self.broker_calls.append(kwargs)
        return self.broker_reply


@pytest.fixture
def fakes(monkeypatch):
    fake = Fakes()
    monkeypatch.setattr(service.historify_db, "get_data_range", fake.get_data_range)
    monkeypatch.setattr(service.historify_db, "get_ohlcv", fake.get_ohlcv)
    monkeypatch.setattr(service.historify_db, "get_data_catalog", lambda: fake.catalog)
    monkeypatch.setattr(service, "get_history", fake.get_history)
    monkeypatch.setattr(
        service,
        "get_holidays_by_year",
        lambda year: (
            [{"date": HOLIDAY.isoformat(), "closed_exchanges": ["NSE", "BSE"]}]
            if year == 2026
            else []
        ),
    )
    monkeypatch.setattr(service, "now_ist", lambda: NOW)
    for cache in (
        service._GRID_CACHE,
        service._PERIOD_CACHE,
        service._LIVE_CACHE,
        service._PAST_CACHE,
    ):
        cache.clear()
    yield fake
    for cache in (
        service._GRID_CACHE,
        service._PERIOD_CACHE,
        service._LIVE_CACHE,
        service._PAST_CACHE,
    ):
        cache.clear()


def request_for(**overrides):
    body = {"symbol": "NIFTY", "exchange": "NSE_INDEX", "periods": [{"preset": "all"}]}
    body.update(overrides)
    parsed, refusal = service.parse_request(body)
    assert refusal is None, refusal
    return parsed


class TestParseRequest:
    def test_defaults_to_nifty_today_and_one_year(self, fakes):
        parsed, refusal = service.parse_request({})
        assert refusal is None and parsed is not None
        assert (parsed.symbol, parsed.exchange) == ("NIFTY", "NSE_INDEX")
        assert parsed.compare_date == NOW.date()
        assert [p.preset for p in parsed.periods] == ["1y"]
        assert parsed.min_coverage == 0.9

    @pytest.mark.parametrize(
        ("body", "named"),
        [
            ({"exchange": "MCX"}, "09:15 to 15:30"),
            ({"symbol": "NIFTY 50"}, "Pick the symbol"),
            ({"compare_date": "2026-03-07"}, "future"),
            ({"compare_date": "06/03/2026"}, "not a date"),
            ({"periods": []}, "at least one"),
            ({"periods": [{"preset": "1y"}] * 5}, "at most 4"),
            ({"periods": [{"preset": "7y"}]}, "Pick each period"),
            (
                {"periods": [{"preset": "custom", "start": "2026-02-10"}]},
                "start date and an end date",
            ),
            (
                {"periods": [{"preset": "custom", "start": "2026-02-10", "end": "2026-02-01"}]},
                "on or before",
            ),
            ({"filters": {"months": [13]}}, "months"),
            ({"filters": {"weekdays": ["Mon"]}}, "weekdays"),
            ({"filters": {"years": [True]}}, "years"),
            ({"min_coverage": 0.2}, "between 50% and 100%"),
        ],
    )
    def test_refusals_name_what_to_fix(self, fakes, body, named):
        parsed, refusal = service.parse_request(body)
        assert parsed is None
        assert refusal is not None and named in refusal

    def test_repeated_periods_are_compared_once(self, fakes):
        parsed = request_for(periods=[{"preset": "1y"}, {"preset": "1y"}, {"preset": "3y"}])
        assert [p.preset for p in parsed.periods] == ["1y", "3y"]


class TestOptions:
    def test_lists_only_1_minute_history_on_a_0915_exchange(self, fakes):
        ok, response, status = service.get_options()
        assert ok and status == 200
        symbols = response["data"]["symbols"]
        assert [(s["symbol"], s["exchange"]) for s in symbols] == [("NIFTY", "NSE_INDEX")]
        assert symbols[0]["first_date"] == "2026-02-02"
        assert response["data"]["today"] == "2026-03-06"


class TestAnalyse:
    def test_averages_leave_out_the_holiday_and_the_broken_session(self, fakes):
        ok, response, status = service.analyse("key", request_for())
        assert ok and status == 200
        data = response["data"]
        assert data["quality"]["quality_counts"] == {"complete": 19, "holiday": 1, "partial": 1}
        period = data["periods"][0]
        assert period["sessions"] == 19
        # Ten sessions rise a point a minute and nine fall; 2 Feb (n=0) is a riser.
        risers = sum(1 for n, d in enumerate(HISTORY_DAYS) if n % 2 == 0 and d != HOLIDAY)
        fallers = 19 - risers
        assert period["points"]["mean"][0] == pytest.approx((risers - fallers) / 19, abs=1e-4)
        assert period["points"]["count"][0] == 19
        assert len(data["labels"]) == 375

    def test_today_comes_from_the_broker_and_is_compared(self, fakes):
        _, response, _ = service.analyse("key", request_for())
        data = response["data"]
        assert data["compared"]["source"] == "broker"
        assert data["compared"]["live"] is True
        assert data["compared"]["last_minute"] == "10:59"
        assert data["compared"]["points"][104] == pytest.approx(52.5)
        assert data["compared"]["points"][105] is None
        assert fakes.broker_calls[0]["interval"] == "1m"
        assert fakes.broker_calls[0]["start_date"] == "2026-03-06"
        comparison = data["periods"][0]["comparison"]
        assert comparison["minute"] == "10:59"
        # +52.5 sits above the nine falling sessions and below the ten rising ones.
        assert comparison["percentile_points"] == pytest.approx(100 * 9 / 19, abs=1e-3)
        assert len(data["similar"]) == 10

    def test_today_is_fetched_once_within_the_live_cache(self, fakes):
        service.analyse("key", request_for())
        service.analyse("key", request_for())
        assert len(fakes.broker_calls) == 1

    def test_a_past_session_comes_from_historify_and_never_feeds_its_own_average(self, fakes):
        day = HISTORY_DAYS[10]
        _, response, _ = service.analyse("key", request_for(compare_date=day.isoformat()))
        data = response["data"]
        assert fakes.broker_calls == []
        assert data["compared"]["source"] == "historify"
        assert data["periods"][0]["last_date"] < day.isoformat()
        assert data["periods"][0]["sessions"] == 10  # 2 Feb to 13 Feb; the holiday is later

    def test_broker_refusal_keeps_the_averages_and_says_so(self, fakes):
        fakes.broker_reply = (False, {"status": "error", "message": "Invalid openalgo apikey"}, 403)
        ok, response, status = service.analyse("key", request_for())
        assert ok and status == 200
        assert response["data"]["compared"] is None
        assert "broker login" in response["data"]["compared_message"]
        assert "apikey" not in response["data"]["compared_message"]
        assert response["data"]["periods"][0]["sessions"] == 19

    def test_before_the_open_there_is_no_today_line_and_no_broker_call(self, fakes, monkeypatch):
        monkeypatch.setattr(service, "now_ist", lambda: NOW.replace(hour=8, minute=50))
        _, response, _ = service.analyse("key", request_for())
        assert response["data"]["compared"] is None
        assert "09:15" in response["data"]["compared_message"]
        assert fakes.broker_calls == []

    def test_a_period_left_empty_by_its_filters_says_zero_sessions(self, fakes):
        _, response, _ = service.analyse("key", request_for(filters={"years": [2019]}))
        period = response["data"]["periods"][0]
        assert period["sessions"] == 0
        assert "points" not in period
        assert response["data"]["similar"] == []

    def test_no_history_names_historify(self, fakes):
        ok, response, status = service.analyse("key", request_for(symbol="BANKNIFTY"))
        assert not ok and status == 404
        assert "Historify" in response["message"]

    def test_new_candles_in_historify_are_picked_up(self, fakes):
        service.analyse("key", request_for())
        fakes.catalog[0] = dict(fakes.catalog[0], record_count=fakes.catalog[0]["record_count"] + 1)
        loaded = service.load_grid("NIFTY", "NSE_INDEX", 0.9)
        assert loaded is not None
        assert loaded[0][3] == fakes.catalog[0]["record_count"]

    def test_the_answer_holds_no_nan(self, fakes):
        import json

        _, response, _ = service.analyse("key", request_for())
        json.dumps(response, allow_nan=False)


class TestSessionAndExport:
    def test_a_past_session_path(self, fakes):
        ok, response, _ = service.session_path("key", "NIFTY", "NSE_INDEX", HISTORY_DAYS[0])
        assert ok
        assert response["data"]["points"][0] == pytest.approx(1)

    def test_todays_session_is_refused(self, fakes):
        ok, response, status = service.session_path("key", "NIFTY", "NSE_INDEX", NOW.date())
        assert not ok and status == 400

    def test_export_writes_the_rows_shown(self):
        workbook, refusal = service.export_xlsx(
            {
                "sheet": "NIFTY",
                "header": ["Time", "Avg pts"],
                "rows": [["09:15", 1.25], ["09:20", None]],
            }
        )
        assert refusal is None and workbook is not None
        with zipfile.ZipFile(io.BytesIO(workbook)) as archive:
            assert "<v>1.25</v>" in archive.read("xl/worksheets/sheet1.xml").decode()

    @pytest.mark.parametrize(
        "body",
        [
            {"header": [], "rows": []},
            {"header": ["Time"], "rows": [["09:15", 1]]},
            {"header": ["Time"], "rows": [[{"a": 1}]]},
            {"header": ["Time"], "rows": [["09:15"]] * 1001},
        ],
    )
    def test_export_refuses_a_malformed_table(self, body):
        workbook, refusal = service.export_xlsx(body)
        assert workbook is None and refusal


@pytest.fixture
def client(monkeypatch, fakes):
    """The blueprint alone, with the session check lifted and a signed-in user."""
    import utils.session as us

    monkeypatch.setattr(us, "check_session_validity", lambda f: f)
    sys.modules.pop("blueprints.intraday_average", None)
    from flask import Flask

    import blueprints.intraday_average as bp_module

    monkeypatch.setattr(
        bp_module, "get_api_key_for_tradingview", lambda user: "key" if user else None
    )
    app = Flask(__name__)
    app.secret_key = "test"
    app.register_blueprint(bp_module.intraday_average_bp)
    test_client = app.test_client()
    with test_client.session_transaction() as session:
        session["user"] = "trader"
    yield test_client
    sys.modules.pop("blueprints.intraday_average", None)


class TestRoutes:
    def test_options(self, client):
        res = client.get("/intraday-average/api/options")
        assert res.status_code == 200
        assert res.get_json()["data"]["symbols"][0]["symbol"] == "NIFTY"

    def test_analysis(self, client):
        res = client.post("/intraday-average/api/analysis", json={"periods": [{"preset": "all"}]})
        assert res.status_code == 200
        assert res.get_json()["data"]["periods"][0]["sessions"] == 19

    def test_analysis_refusal_is_a_sentence(self, client):
        res = client.post("/intraday-average/api/analysis", json={"exchange": "MCX"})
        assert res.status_code == 400
        assert "NSE_INDEX" in res.get_json()["message"]

    def test_session_needs_a_date(self, client):
        res = client.post("/intraday-average/api/session", json={"date": "yesterday"})
        assert res.status_code == 400

    def test_export_is_a_workbook(self, client):
        res = client.post(
            "/intraday-average/api/export", json={"header": ["Time"], "rows": [["09:15"]]}
        )
        assert res.status_code == 200
        assert res.mimetype == service_xlsx_type()
        assert "intraday-average.xlsx" in res.headers["Content-Disposition"]

    def test_signed_out_is_refused(self, client):
        with client.session_transaction() as session:
            session.clear()
        res = client.post("/intraday-average/api/analysis", json={})
        assert res.status_code == 401


def service_xlsx_type() -> str:
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
