"""News tool: Upstox market news for the trader's holdings, positions or chosen symbols.

Endpoints:
    POST /news/api/news - one page of news
"""

from __future__ import annotations

import re
from typing import Any

from flask import Blueprint, Response, jsonify, request, session

from database.auth_db import get_api_key_for_tradingview
from services.news_service import MAX_SYMBOLS, NEWS_EXCHANGES, get_news
from utils.logging import get_logger
from utils.session import check_session_validity

logger = get_logger(__name__)

news_bp = Blueprint("news_bp", __name__, url_prefix="/")

_SYMBOL_PATTERN = re.compile(r"^[A-Z0-9&\-_.]{1,40}$")


def _error(message: str, status: int) -> tuple[Response, int]:
    return jsonify({"status": "error", "message": message}), status


def _whole_number(value: Any, default: int) -> int:
    if isinstance(value, bool):
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _symbols(raw: Any) -> tuple[list[dict[str, str]], str | None]:
    """The posted symbols, upper-cased, or the sentence naming the first malformed one."""
    if raw is None:
        return [], None
    if not isinstance(raw, list):
        return [], "Pick the symbols from the search list."
    if len(raw) > MAX_SYMBOLS:
        return [], f"Add at most {MAX_SYMBOLS} symbols at a time."
    symbols: list[dict[str, str]] = []
    for entry in raw:
        if not isinstance(entry, dict):
            return [], "Pick the symbols from the search list."
        symbol = str(entry.get("symbol", "")).strip().upper()
        exchange = str(entry.get("exchange", "")).strip().upper()
        if exchange not in NEWS_EXCHANGES:
            return [], f"{symbol or 'A symbol'} needs the NSE or BSE exchange."
        if not _SYMBOL_PATTERN.match(symbol):
            return [], (
                f"{symbol[:40] or 'A blank symbol'} is not an OpenAlgo symbol. "
                "Remove it and pick the symbol from the search list."
            )
        symbols.append({"symbol": symbol, "exchange": exchange})
    return symbols, None


@news_bp.route("/news/api/news", methods=["POST"])
@check_session_validity
def news() -> tuple[Response, int]:
    """One page of news for the logged-in Upstox account."""
    try:
        login_username = session.get("user")
        if not login_username:
            return _error("Sign in to OpenAlgo to see the news.", 401)

        api_key = get_api_key_for_tradingview(login_username)
        if not api_key:
            return _error("Generate an API key on the API Key page to see the news.", 409)

        data = request.get_json(silent=True) or {}
        symbols, refusal = _symbols(data.get("symbols"))
        if refusal:
            return _error(refusal, 400)

        _, response, status = get_news(
            api_key=api_key,
            category=str(data.get("category", "")).strip(),
            symbols=symbols,
            page_number=_whole_number(data.get("page_number"), 1),
            page_size=_whole_number(data.get("page_size"), 10),
        )
        return jsonify(response), status
    except Exception:
        logger.exception("Error in the news endpoint")
        return _error("The news could not be loaded. Try again.", 500)
