"""Intraday Average tool: minute-by-minute history of an index against today.

Endpoints:
    GET  /intraday-average/api/options  - instruments with 1-minute history, and the choices
    POST /intraday-average/api/analysis - averages per period, the compared session, similar sessions
    POST /intraday-average/api/session  - one historical session's path
    POST /intraday-average/api/export   - the minute table as an Excel workbook
"""

from __future__ import annotations

from datetime import date

from flask import Blueprint, Response, jsonify, request, session

from database.auth_db import get_api_key_for_tradingview
from services.intraday_average_service import (
    analyse,
    export_xlsx,
    get_options,
    parse_instrument,
    parse_request,
    session_path,
)
from utils.logging import get_logger
from utils.session import check_session_validity

logger = get_logger(__name__)

intraday_average_bp = Blueprint("intraday_average_bp", __name__, url_prefix="/")

XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _error(message: str, status: int) -> tuple[Response, int]:
    return jsonify({"status": "error", "message": message}), status


def _api_key() -> tuple[str | None, tuple[Response, int] | None]:
    login_username = session.get("user")
    if not login_username:
        return None, _error("Sign in to OpenAlgo to use the Intraday Average tool.", 401)
    api_key = get_api_key_for_tradingview(login_username)
    if not api_key:
        return None, _error(
            "Generate an API key on the API Key page; the tool reads today's candles with it.",
            409,
        )
    return api_key, None


@intraday_average_bp.route("/intraday-average/api/options", methods=["GET"])
@check_session_validity
def options() -> tuple[Response, int]:
    """Instruments Historify holds 1-minute candles for, and the page's choices."""
    try:
        _, response, status = get_options()
        return jsonify(response), status
    except Exception:
        logger.exception("Error loading the intraday average options")
        return _error("The list of instruments could not be loaded. Try again.", 500)


@intraday_average_bp.route("/intraday-average/api/analysis", methods=["POST"])
@check_session_validity
def analysis() -> tuple[Response, int]:
    """Averages per period, the compared session and the most similar sessions."""
    try:
        api_key, refusal = _api_key()
        if refusal:
            return refusal
        parsed, message = parse_request(request.get_json(silent=True) or {})
        if parsed is None:
            return _error(message or "The request could not be read.", 400)
        _, response, status = analyse(str(api_key), parsed)
        return jsonify(response), status
    except Exception:
        logger.exception("Error in the intraday average analysis")
        return _error("The averages could not be calculated. Try again.", 500)


@intraday_average_bp.route("/intraday-average/api/session", methods=["POST"])
@check_session_validity
def historical_session() -> tuple[Response, int]:
    """One historical session's path from its 09:15 open."""
    try:
        api_key, refusal = _api_key()
        if refusal:
            return refusal
        data = request.get_json(silent=True) or {}
        instrument, message = parse_instrument(data)
        if instrument is None:
            return _error(message or "Pick the symbol from the list.", 400)
        try:
            day = date.fromisoformat(str(data.get("date", "")))
        except ValueError:
            return _error("Pick the session's date from the list or the calendar.", 400)
        _, response, status = session_path(str(api_key), instrument[0], instrument[1], day)
        return jsonify(response), status
    except Exception:
        logger.exception("Error loading an intraday session")
        return _error("The session could not be loaded. Try again.", 500)


@intraday_average_bp.route("/intraday-average/api/export", methods=["POST"])
@check_session_validity
def export() -> Response | tuple[Response, int]:
    """The minute table, as shown, as an Excel workbook."""
    try:
        workbook, message = export_xlsx(request.get_json(silent=True) or {})
        if workbook is None:
            return _error(message or "The table could not be exported.", 400)
        return Response(
            workbook,
            mimetype=XLSX_TYPE,
            headers={"Content-Disposition": 'attachment; filename="intraday-average.xlsx"'},
        )
    except Exception:
        logger.exception("Error exporting the intraday average table")
        return _error("The table could not be exported. Try again.", 500)
