"""Minute-by-minute intraday statistics for the Intraday Average tool.

Everything in this package is pure: candles, dates and settings come in as
arguments and results go out as return values, with no database, broker,
clock or logging. The service in ``services/intraday_average_service.py`` does
the I/O around it. That keeps every number the page shows reproducible from
its inputs and testable without a running platform.
"""
