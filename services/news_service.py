"""Market news for the News tool, read from Upstox while Upstox is the logged-in broker.

Only Upstox publishes a news API among the brokers OpenAlgo supports, so the
tool refuses every other broker with a sentence that says how to see the news.
Articles are cleaned here before they reach a page: a link or thumbnail that
is not http(s) is dropped, because the page renders them as a link and an
image and a ``javascript:`` address there would run on OpenAlgo's origin.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

from broker.upstox.api import news_api
from database.auth_db import get_auth_token_broker
from database.token_db import get_token
from services.broker_busy import BrokerBusyError, broker_busy_result
from utils.logging import get_logger

logger = get_logger(__name__)

NEWS_BROKER = "upstox"
NEWS_EXCHANGES = ("NSE", "BSE")
MAX_SYMBOLS = 10
MAX_PAGE_SIZE = 20
IST = timezone(timedelta(hours=5, minutes=30))

ServiceResult = tuple[bool, dict[str, Any], int]

# A refusal the trader can fix answers 409, never 401: the web client sends
# every 401 to the login page, which would take the trader off this one.

_OUTCOME_MESSAGES: dict[str, tuple[str, int]] = {
    "session_ended": (
        "Your Upstox session has ended. Log in to Upstox again to see the news.",
        409,
    ),
    "rate_limited": (
        "Upstox is limiting requests right now. Wait a few seconds and try again.",
        429,
    ),
    "refused": (
        "Upstox did not send the news this time. Try again in a minute.",
        502,
    ),
    "unreachable": (
        "OpenAlgo could not reach Upstox. Check this server's internet connection and try again.",
        502,
    ),
}


def _error(message: str, status: int) -> ServiceResult:
    return False, {"status": "error", "message": message}, status


def _web_address(value: Any) -> str | None:
    """The value if it is an http(s) address, else None."""
    if not isinstance(value, str):
        return None
    address = value.strip()
    if urlparse(address).scheme.lower() not in ("http", "https"):
        return None
    return address


def _published_at(value: Any) -> str | None:
    """Upstox's published time as an ISO 8601 string in IST.

    The SDKs type the field loosely, so an epoch in seconds or milliseconds
    and a string are all accepted; a string is passed on unchanged.
    """
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        seconds = value / 1000 if value > 1e12 else value
        try:
            return datetime.fromtimestamp(seconds, UTC).astimezone(IST).isoformat()
        except (OverflowError, OSError, ValueError):
            return None
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def clean_article(item: dict[str, Any]) -> dict[str, Any] | None:
    """One article in the shape the page reads, or None if it has no heading."""
    heading = item.get("heading")
    if not isinstance(heading, str) or not heading.strip():
        return None
    summary = item.get("summary")
    return {
        "heading": heading.strip(),
        "summary": summary.strip() if isinstance(summary, str) else "",
        "thumbnail": _web_address(item.get("thumbnail")),
        "article_link": _web_address(item.get("article_link")),
        "published_time": _published_at(item.get("published_time")),
    }


def _page_block(page: dict[str, Any], page_number: int, page_size: int) -> dict[str, int]:
    def number(key: str, default: int) -> int:
        value = page.get(key)
        return value if isinstance(value, int) and not isinstance(value, bool) else default

    return {
        "page_number": number("page_number", page_number),
        "page_size": number("page_size", page_size),
        "total_records": number("total_records", 0),
        "total_pages": number("total_pages", 0),
    }


def _instrument_keys(symbols: list[dict[str, str]]) -> tuple[list[str], list[str]]:
    """Upstox instrument keys for the symbols, and the symbols not in the master contract."""
    keys: list[str] = []
    not_found: list[str] = []
    for entry in symbols:
        symbol, exchange = entry["symbol"], entry["exchange"]
        key = get_token(symbol, exchange)
        if key:
            keys.append(str(key))
        else:
            not_found.append(f"{symbol} {exchange}")
    return keys, not_found


def get_news(
    api_key: str,
    category: str,
    symbols: list[dict[str, str]] | None = None,
    page_number: int = 1,
    page_size: int = 10,
) -> ServiceResult:
    """One page of news for the logged-in Upstox account.

    Args:
        api_key: The trader's OpenAlgo API key.
        category: ``holdings``, ``positions`` or ``instrument_keys``.
        symbols: OpenAlgo symbols with their exchange, for ``instrument_keys``.
        page_number: The page to read, from 1.
        page_size: Articles per page, at most ``MAX_PAGE_SIZE``.

    Returns:
        ``(success, response, status_code)``.
    """
    if category not in news_api.NEWS_CATEGORIES:
        return _error("Choose holdings, positions or symbols to see their news.", 400)
    symbols = symbols or []
    if category == "instrument_keys" and not symbols:
        return _error("Add at least one symbol to see its news.", 400)
    if len(symbols) > MAX_SYMBOLS:
        return _error(f"Add at most {MAX_SYMBOLS} symbols at a time.", 400)
    page_number = max(1, page_number)
    page_size = min(max(1, page_size), MAX_PAGE_SIZE)

    auth_token, broker = get_auth_token_broker(api_key)
    if not auth_token:
        return _error("Log in to your broker to see the news.", 409)
    if broker != NEWS_BROKER:
        return _error(
            "News comes from Upstox and is shown only while you are logged in with "
            "Upstox. Log in with Upstox on Select Broker to see it.",
            400,
        )

    keys: list[str] = []
    not_found: list[str] = []
    if category == "instrument_keys":
        keys, not_found = _instrument_keys(symbols)
        if not keys:
            return _error(
                f"{', '.join(not_found)} could not be found in the master contract. Pick each "
                "symbol from the search list, or download the master contract again.",
                400,
            )

    try:
        reply = news_api.fetch_news(auth_token, category, keys, page_number, page_size)
    except BrokerBusyError as error:
        return broker_busy_result(error, "news")

    if reply.outcome != "ok":
        message, status = _OUTCOME_MESSAGES.get(reply.outcome, _OUTCOME_MESSAGES["refused"])
        return _error(message, status)

    articles = [article for item in reply.articles if (article := clean_article(item))]
    return (
        True,
        {
            "status": "success",
            "data": articles,
            "page": _page_block(reply.page, page_number, page_size),
            "not_found": not_found,
        },
        200,
    )
