"""The News tool: the Upstox news call, the service that guards it, and the route's input checks.

No test reaches Upstox: the HTTP client, the token read and the symbol lookup
are replaced with fakes.
"""

from __future__ import annotations

from typing import Any

import httpx
import pytest

from blueprints import news as news_blueprint
from broker.upstox.api import news_api
from services import news_service
from utils.broker_backpressure import BrokerBusyError


class FakeResponse:
    def __init__(self, status_code: int, body: Any) -> None:
        self.status_code = status_code
        self._body = body
        self.headers: dict[str, str] = {}

    def json(self) -> Any:
        if isinstance(self._body, Exception):
            raise self._body
        return self._body


class FakeClient:
    def __init__(self, response: FakeResponse | Exception) -> None:
        self.response = response
        self.calls: list[dict[str, Any]] = []

    def get(self, url: str, **kwargs: Any) -> FakeResponse:
        self.calls.append({"url": url, **kwargs})
        if isinstance(self.response, Exception):
            raise self.response
        return self.response


SUCCESS_BODY: dict[str, Any] = {
    "status": "success",
    "data": [
        {
            "heading": "Company posts record quarter",
            "summary": "Revenue rose on strong demand.",
            "thumbnail": "https://images.example/thumb.jpg",
            "article_link": "https://news.example/article",
            "published_time": 1765000000000,
        }
    ],
    "metadata": {"page": {"page_number": 1, "page_size": 10, "total_records": 1, "total_pages": 1}},
}


@pytest.fixture
def fake_client(monkeypatch):
    def install(response: FakeResponse | Exception) -> FakeClient:
        client = FakeClient(response)
        monkeypatch.setattr(news_api, "get_httpx_client", lambda: client)
        monkeypatch.setattr(news_api, "apply_rate_limit", lambda category="standard": None)
        return client

    return install


class TestFetchNews:
    def test_sends_the_documented_request_for_instrument_keys(self, fake_client):
        client = fake_client(FakeResponse(200, SUCCESS_BODY))

        reply = news_api.fetch_news("token-1", "instrument_keys", ["NSE_EQ|INE002A01018"], 2, 5)

        assert reply.outcome == "ok"
        call = client.calls[0]
        assert call["url"] == "https://api.upstox.com/v2/news"
        assert call["headers"]["Authorization"] == "Bearer token-1"
        assert call["params"] == {
            "category": "instrument_keys",
            "instrument_keys": "NSE_EQ|INE002A01018",
            "page_number": 2,
            "page_size": 5,
        }
        assert call["timeout"] == news_api.REQUEST_TIMEOUT_SECONDS
        assert reply.articles[0]["heading"] == "Company posts record quarter"
        assert reply.page["total_pages"] == 1

    def test_holdings_request_sends_no_instrument_keys(self, fake_client):
        client = fake_client(FakeResponse(200, SUCCESS_BODY))

        news_api.fetch_news("token-1", "holdings")

        assert "instrument_keys" not in client.calls[0]["params"]

    @pytest.mark.parametrize(
        ("status", "body", "outcome"),
        [
            (401, {"status": "error", "errors": [{"message": "Invalid token"}]}, "session_ended"),
            (429, {"status": "error", "errors": [{"errorCode": "UDAPI10005"}]}, "rate_limited"),
            (500, ValueError("not json"), "refused"),
            (200, {"status": "error"}, "refused"),
        ],
    )
    def test_names_each_failure(self, fake_client, status, body, outcome):
        fake_client(FakeResponse(status, body))

        assert news_api.fetch_news("token-1", "positions").outcome == outcome

    def test_articles_wrapped_in_an_object_are_read(self, fake_client):
        body = {"status": "success", "data": {"news": SUCCESS_BODY["data"]}}
        fake_client(FakeResponse(200, body))

        reply = news_api.fetch_news("token-1", "holdings")

        assert [a["heading"] for a in reply.articles] == ["Company posts record quarter"]

    def test_transport_failure_reads_as_unreachable(self, fake_client):
        fake_client(httpx.ConnectError("no route"))

        assert news_api.fetch_news("token-1", "positions").outcome == "unreachable"


@pytest.fixture
def service(monkeypatch):
    state: dict[str, Any] = {
        "auth": ("token-1", "upstox"),
        "tokens": {("RELIANCE", "NSE"): "NSE_EQ|INE002A01018"},
        "reply": news_api.NewsReply(
            outcome="ok", articles=SUCCESS_BODY["data"], page=SUCCESS_BODY["metadata"]["page"]
        ),
        "calls": [],
    }

    def fetch(auth, category, keys, page_number, page_size):
        state["calls"].append((auth, category, keys, page_number, page_size))
        if isinstance(state["reply"], Exception):
            raise state["reply"]
        return state["reply"]

    monkeypatch.setattr(news_service, "get_auth_token_broker", lambda api_key: state["auth"])
    monkeypatch.setattr(news_service, "get_token", lambda s, e: state["tokens"].get((s, e)))
    monkeypatch.setattr(news_service.news_api, "fetch_news", fetch)
    return state


class TestNewsService:
    def test_news_for_holdings_on_upstox(self, service):
        ok, body, status = news_service.get_news("key", "holdings")

        assert (ok, status) == (True, 200)
        article = body["data"][0]
        assert article["article_link"] == "https://news.example/article"
        assert article["published_time"].endswith("+05:30")
        assert body["page"]["total_pages"] == 1

    def test_refused_when_logged_in_with_another_broker(self, service):
        service["auth"] = ("token-1", "zerodha")

        ok, body, status = news_service.get_news("key", "holdings")

        assert (ok, status) == (False, 400)
        assert "Upstox" in body["message"]
        assert service["calls"] == []

    def test_refused_without_a_broker_login_and_never_with_401(self, service):
        service["auth"] = (None, None)

        ok, _, status = news_service.get_news("key", "holdings")

        assert (ok, status) == (False, 409)

    def test_symbols_are_sent_as_upstox_instrument_keys(self, service):
        news_service.get_news("key", "instrument_keys", [{"symbol": "RELIANCE", "exchange": "NSE"}])

        assert service["calls"][0][2] == ["NSE_EQ|INE002A01018"]

    def test_refused_and_named_when_no_symbol_is_known(self, service):
        ok, body, status = news_service.get_news(
            "key", "instrument_keys", [{"symbol": "NOSUCH", "exchange": "NSE"}]
        )

        assert (ok, status) == (False, 400)
        assert "NOSUCH NSE" in body["message"]
        assert service["calls"] == []

    def test_unknown_symbol_is_left_out_and_named_while_the_rest_are_read(self, service):
        ok, body, status = news_service.get_news(
            "key",
            "instrument_keys",
            [{"symbol": "RELIANCE", "exchange": "NSE"}, {"symbol": "NOSUCH", "exchange": "BSE"}],
        )

        assert (ok, status) == (True, 200)
        assert service["calls"][0][2] == ["NSE_EQ|INE002A01018"]
        assert body["not_found"] == ["NOSUCH BSE"]

    def test_symbol_view_needs_a_symbol(self, service):
        ok, _, status = news_service.get_news("key", "instrument_keys", [])

        assert (ok, status) == (False, 400)

    def test_unknown_category_is_refused(self, service):
        ok, _, status = news_service.get_news("key", "headlines")

        assert (ok, status) == (False, 400)

    def test_page_size_is_capped(self, service):
        news_service.get_news("key", "positions", page_number=0, page_size=500)

        assert service["calls"][0][3:] == (1, news_service.MAX_PAGE_SIZE)

    def test_ended_upstox_session_answers_409_so_the_page_keeps_the_trader(self, service):
        service["reply"] = news_api.NewsReply(outcome="session_ended")

        ok, body, status = news_service.get_news("key", "positions")

        assert (ok, status) == (False, 409)
        assert "Log in to Upstox again" in body["message"]

    def test_busy_broker_answers_429(self, service):
        service["reply"] = BrokerBusyError("busy")

        ok, _, status = news_service.get_news("key", "positions")

        assert (ok, status) == (False, 429)


class TestCleanArticle:
    def test_script_addresses_are_dropped(self):
        article = news_service.clean_article(
            {
                "heading": "Heading",
                "article_link": "javascript:alert(1)",
                "thumbnail": "data:image/png;base64,AAAA",
            }
        )

        assert article is not None
        assert article["article_link"] is None
        assert article["thumbnail"] is None

    def test_article_without_heading_is_skipped(self):
        assert news_service.clean_article({"heading": "  ", "summary": "x"}) is None

    @pytest.mark.parametrize(
        ("value", "expected"),
        [
            (1765000000, "2025-12-06T11:16:40+05:30"),
            (1765000000000, "2025-12-06T11:16:40+05:30"),
            ("2025-12-06T05:46:40Z", "2025-12-06T05:46:40Z"),
            (True, None),
            (None, None),
        ],
    )
    def test_published_time(self, value, expected):
        article = news_service.clean_article({"heading": "H", "published_time": value})

        assert article is not None
        assert article["published_time"] == expected


class TestRouteSymbols:
    def test_symbols_are_upper_cased(self):
        assert news_blueprint._symbols([{"symbol": " reliance ", "exchange": "nse"}]) == (
            [{"symbol": "RELIANCE", "exchange": "NSE"}],
            None,
        )

    @pytest.mark.parametrize(
        ("raw", "named"),
        [
            ("RELIANCE", "search list"),
            ([{"symbol": "RELIANCE", "exchange": "NFO"}], "RELIANCE needs the NSE or BSE"),
            (
                [{"symbol": "BSE LIMITED", "exchange": "NSE"}],
                "BSE LIMITED is not an OpenAlgo symbol",
            ),
            (
                [{"symbol": "NSE_EQ|INE118H01025", "exchange": "NSE"}],
                "NSE_EQ|INE118H01025 is not an OpenAlgo symbol",
            ),
            ([{"symbol": "A", "exchange": "NSE"}] * (news_service.MAX_SYMBOLS + 1), "at most"),
        ],
    )
    def test_malformed_symbols_are_refused_by_name(self, raw, named):
        symbols, refusal = news_blueprint._symbols(raw)

        assert symbols == []
        assert refusal is not None and named in refusal

    def test_no_symbols_is_an_empty_list(self):
        assert news_blueprint._symbols(None) == ([], None)
