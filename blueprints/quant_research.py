"""Quant Research tool: statistics on any instrument Historify holds.

Endpoints:
    GET  /quant-research/api/inventory   - datasets Historify holds, and the page's choices
    POST /quant-research/api/quality     - data-quality report for one dataset
    POST /quant-research/api/profile     - one instrument's statistical profile
    POST /quant-research/api/compare     - several instruments against a benchmark
    POST /quant-research/api/correlation - correlation matrix of returns
    POST /quant-research/api/pair        - rolling correlation, breakdowns, beta and lead-lag
    POST /quant-research/api/section/<name> - one terminal section for the shared filters
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from flask import Blueprint, Response, jsonify, request

from services.quant_research_service import (
    ServiceResult,
    get_compare,
    get_correlation,
    get_inventory,
    get_pair,
    get_profile,
    get_quality,
)
from services.quant_research_terminal_service import get_section
from utils.logging import get_logger
from utils.session import check_session_validity

logger = get_logger(__name__)

quant_research_bp = Blueprint("quant_research_bp", __name__, url_prefix="/")


def _respond(run: Callable[[dict[str, Any]], ServiceResult], failure: str) -> tuple[Response, int]:
    try:
        _, response, status = run(request.get_json(silent=True) or {})
        return jsonify(response), status
    except Exception:
        logger.exception("Quant Research request failed")
        return jsonify({"status": "error", "message": failure}), 500


@quant_research_bp.route("/quant-research/api/inventory", methods=["GET"])
@check_session_validity
def inventory() -> tuple[Response, int]:
    """Datasets Historify holds, and the periods, timeframes and methods offered."""
    return _respond(
        lambda _: get_inventory(), "The list of datasets could not be loaded. Try again."
    )


@quant_research_bp.route("/quant-research/api/quality", methods=["POST"])
@check_session_validity
def quality() -> tuple[Response, int]:
    """Data-quality report for one stored dataset."""
    return _respond(get_quality, "The data-quality check could not run. Try again.")


@quant_research_bp.route("/quant-research/api/profile", methods=["POST"])
@check_session_validity
def profile() -> tuple[Response, int]:
    """One instrument's statistical profile."""
    return _respond(get_profile, "The statistics could not be calculated. Try again.")


@quant_research_bp.route("/quant-research/api/compare", methods=["POST"])
@check_session_validity
def compare() -> tuple[Response, int]:
    """Several instruments side by side against a benchmark."""
    return _respond(get_compare, "The comparison could not be calculated. Try again.")


@quant_research_bp.route("/quant-research/api/correlation", methods=["POST"])
@check_session_validity
def correlation() -> tuple[Response, int]:
    """Correlation matrix of returns with sample sizes and tests."""
    return _respond(get_correlation, "The correlation matrix could not be calculated. Try again.")


@quant_research_bp.route("/quant-research/api/pair", methods=["POST"])
@check_session_validity
def pair() -> tuple[Response, int]:
    """Rolling correlation, breakdowns, regression and lead-lag of two instruments."""
    return _respond(get_pair, "The pair analysis could not be calculated. Try again.")


@quant_research_bp.route("/quant-research/api/section/<name>", methods=["POST"])
@check_session_validity
def section(name: str) -> tuple[Response, int]:
    """One section of the terminal (overview, returns, volatility, ...) for the filters sent."""
    return _respond(
        lambda body: get_section(name, body), "This section could not be calculated. Try again."
    )
