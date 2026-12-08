"""Quant Research: statistics on the history Historify holds, for one symbol or many.

The modules here perform no Flask work and hold no state of their own:

- ``data``: reads candles from Historify and aligns instruments on shared sessions.
- ``inventory``: what Historify holds, and the quality checks on one dataset.
- ``single``: the statistical profile of one instrument.
- ``compare``: several instruments side by side against a benchmark.
- ``relations``: correlation, rolling correlation, regression and lead-lag.

``services/quant_research_service.py`` validates requests, caches and shapes
the results for the page.
"""
