"""Print what Historify holds: datasets, symbols, intervals, coverage and data quality.

Run it on the machine that holds your data, from the OpenAlgo folder:

    uv run python scripts/historify_inventory.py
    uv run python scripts/historify_inventory.py --quality
    uv run python scripts/historify_inventory.py --quality --json inventory.json

Without ``--quality`` it reads Historify's catalog only, which takes a moment.
With it, every dataset's candles are read and checked: impossible prices,
duplicate sessions, sessions missing from the exchange calendar and, for
1-minute data, candles outside the session and thin sessions. That reads the
whole database, so expect it to take a while on many years of 1-minute data.
It only reads; nothing is changed.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from database.market_calendar_db import get_holidays_by_year  # noqa: E402 (after the path insert)
from services.quant_research import inventory  # noqa: E402 (after the path insert)


def _table(rows: list[dict[str, Any]]) -> None:
    header = (
        f"{'Symbol':<28}{'Exchange':<14}{'Interval':<10}{'First':<12}{'Last':<12}{'Candles':>12}"
    )
    print(header)
    print("-" * len(header))
    for row in rows:
        print(
            f"{row['symbol']:<28}{row['exchange']:<14}{row['interval']:<10}"
            f"{(row['first'] or '')[:10]:<12}{(row['last'] or '')[:10]:<12}{row['records']:>12,}"
        )


def _quality_line(report: dict[str, Any]) -> str:
    removed = sum(report.get("removed", {}).values())
    parts = [f"removed {removed}", f"zero volume {report.get('zero_volume_records', 0)}"]
    if report.get("calendar_checked"):
        parts.append(f"missing sessions {report['missing_sessions']}")
        parts.append(f"sessions on closed days {report['sessions_on_closed_days']}")
    if report.get("session_checked"):
        parts.append(f"off-session candles {report['off_session_candles']}")
        parts.append(f"sessions below 90% {report['sessions_below_90pct']}")
    return ", ".join(parts)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--quality", action="store_true", help="check every dataset's candles")
    parser.add_argument("--json", type=Path, help="also write the full inventory to this file")
    args = parser.parse_args()

    rows = inventory.catalog()
    if not rows:
        print("Historify holds no data yet. Download or import history on the Historify page.")
        return 0
    summary = inventory.summary(rows)
    print(
        f"{summary['datasets']} datasets, {summary['instruments']} instruments, "
        f"{summary['records']:,} candles"
    )
    print(f"Intervals: {', '.join(summary['intervals'])}")
    print(f"Exchanges: {', '.join(summary['exchanges'])}")
    print(f"Asset classes: {', '.join(summary['asset_classes'])}\n")
    _table(rows)

    reports = []
    if args.quality:
        print("\nData quality")
        for row in rows:
            if row["interval"] not in ("D", "1m"):
                continue
            report = inventory.quality(
                row["symbol"], row["exchange"], row["interval"], get_holidays_by_year
            )
            if report is None:
                continue
            reports.append(report)
            print(f"{row['symbol']} {row['exchange']} {row['interval']}: {_quality_line(report)}")

    if args.json:
        payload = {"summary": summary, "datasets": rows, "quality": reports}
        args.json.write_text(json.dumps(payload, indent=2, default=str), encoding="utf-8")
        print(f"\nWrote {args.json}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
