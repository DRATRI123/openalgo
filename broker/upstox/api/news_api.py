"""Upstox news: articles about chosen instruments, or the account's holdings or positions.

GET https://api.upstox.com/v2/news, a Standard API, so it draws on the standard
budget in broker/upstox/api/rate_limiter.py. The endpoint and its fields are
those of Upstox's own SDKs (upstox-python-sdk 2.31.0, NewsApi.get_news):
``category`` is one of instrument_keys, positions or holdings,
``instrument_keys`` is a comma-separated list needed only for instrument_keys,
and ``page_number`` and ``page_size`` page the answer.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import httpx

from broker.upstox.api.rate_limiter import apply_rate_limit, is_rate_limited
from utils.httpx_client import get_httpx_client
from utils.logging import get_logger

logger = get_logger(__name__)

NEWS_URL = "https://api.upstox.com/v2/news"
NEWS_CATEGORIES = ("instrument_keys", "positions", "holdings")
REQUEST_TIMEOUT_SECONDS = 15.0


@dataclass
class NewsReply:
    """What Upstox answered, reduced to what the news service needs.

    ``outcome`` is ``ok``, ``session_ended``, ``rate_limited``, ``refused``
    or ``unreachable``; ``articles`` and ``page`` are filled only for ``ok``.
    """

    outcome: str
    articles: list[dict[str, Any]] = field(default_factory=list)
    page: dict[str, Any] = field(default_factory=dict)
    broker_message: str = ""


def _broker_message(body: Any) -> str:
    """The first error message in an Upstox error body, for the log only."""
    if isinstance(body, dict):
        errors = body.get("errors")
        if isinstance(errors, list) and errors and isinstance(errors[0], dict):
            return str(errors[0].get("message") or "")
        return str(body.get("message") or "")
    return ""


def _article_list(data: Any) -> list[dict[str, Any]] | None:
    """The articles in ``data``: the list itself, or the first list one level inside it.

    The SDKs type ``data`` as a bare object, so a list wrapped in an object
    (``{"news": [...]}``) is read the same way as a bare list.
    """
    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    if isinstance(data, dict):
        for value in data.values():
            if isinstance(value, list):
                return [item for item in value if isinstance(item, dict)]
    return None


def _articles_and_page(body: dict[str, Any]) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Read the article list and the page block from a success body."""
    data = body.get("data")
    articles = _article_list(data)
    if articles is None:
        if data:
            shape = sorted(data) if isinstance(data, dict) else type(data).__name__
            logger.warning(f"Upstox news answered success with no article list in data: {shape}")
        articles = []
    metadata = body.get("metadata")
    page = metadata.get("page") if isinstance(metadata, dict) else None
    if page is None and isinstance(data, dict):
        page = data.get("page")
    return articles, page if isinstance(page, dict) else {}


def fetch_news(
    auth_token: str,
    category: str,
    instrument_keys: list[str] | None = None,
    page_number: int = 1,
    page_size: int = 10,
) -> NewsReply:
    """Ask Upstox for one page of news.

    Args:
        auth_token: The logged-in Upstox access token.
        category: One of ``NEWS_CATEGORIES``.
        instrument_keys: Upstox instrument keys, needed for ``instrument_keys``.
        page_number: The page to read, from 1.
        page_size: Articles per page.

    Returns:
        The reply, with the outcome named rather than an HTTP status.
    """
    params: dict[str, str | int] = {
        "category": category,
        "page_number": page_number,
        "page_size": page_size,
    }
    if category == "instrument_keys":
        params["instrument_keys"] = ",".join(instrument_keys or [])

    headers = {"Authorization": f"Bearer {auth_token}", "Accept": "application/json"}

    apply_rate_limit("standard")
    try:
        response = get_httpx_client().get(
            NEWS_URL, params=params, headers=headers, timeout=REQUEST_TIMEOUT_SECONDS
        )
    except httpx.HTTPError:
        logger.exception("Upstox news request did not complete")
        return NewsReply(outcome="unreachable")

    try:
        body: Any = response.json()
    except ValueError:
        body = None

    if is_rate_limited(response.status_code, body):
        return NewsReply(outcome="rate_limited", broker_message=_broker_message(body))
    if response.status_code == 401:
        return NewsReply(outcome="session_ended", broker_message=_broker_message(body))
    if response.status_code != 200 or not isinstance(body, dict) or body.get("status") != "success":
        message = _broker_message(body)
        logger.warning(f"Upstox news refused with status {response.status_code}: {message}")
        return NewsReply(outcome="refused", broker_message=message)

    articles, page = _articles_and_page(body)
    return NewsReply(outcome="ok", articles=articles, page=page)
