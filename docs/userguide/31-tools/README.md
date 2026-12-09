# 31 - Tools (Options & Portfolio Analytics Suite)

## Introduction

OpenAlgo ships with **22 built-in tools** for options, portfolio and investment analysis. They live under the `/tools` page and use the active broker's REST and WebSocket market data where each tool requires it.

Availability depends on the plugin's supported exchanges, broker response fields, account market-data entitlement, and the symbols or expiries requested. A plugin being installed does not guarantee that every analytical page has the data it needs.

## Accessing the Tools Page

Navigate to **Tools** in the navigation bar (or **More > Tools**), or go directly to `http://127.0.0.1:5000/tools`.

You will see a grid of tool cards. Click any card to open that tool.

## Tools Reference

### 1. Strategy Builder (`/strategybuilder`)

Build and analyze multi-leg option strategies end-to-end.

- Drag-and-drop legs with live Greeks (Delta, Gamma, Theta, Vega, Rho)
- Interactive **payoff diagram** with breakeven, max profit, and max loss
- **What-if simulator** to test price, time-to-expiry, and IV changes
- **Strategy Chart** tab for live strategy-level price and P&L curves
- **Multi Strike OI** tab for OI comparison across strikes in a single view
- **Basket order execution dialog** — review every leg and send them as a single basket order to the broker in one click

### 2. Strategy Portfolio (`/strategybuilder/portfolio`)

Your saved strategies at a glance.

- **MyTrades** watchlist — live strategies you are tracking with real positions
- **Simulation** watchlist — strategies saved for backtesting/simulation
- Quick reopen into Strategy Builder for further analysis or execution

### 3. Option Chain (`/optionchain`)

Real-time option chain with full order capability.

- Live Greeks per strike (Delta, Gamma, Theta, Vega, IV)
- OI, OI change, Volume, LTP, bid/ask — all streaming
- Quick order placement inline from the chain (click-to-trade)
- Supports the option expiries returned for the selected underlying and broker

### 4. Option Greeks (`/ivchart`)

Historical Greeks charts for ATM options.

- Time-series charts for IV, Delta, Theta, Vega, and Gamma
- ATM strike auto-rolls as spot moves
- Useful for IV regime analysis and decay studies

### 5. OI Tracker (`/oitracker`)

Open Interest analysis built for intraday decision-making.

- Side-by-side **CE/PE OI bars** across strikes
- **PCR (Put-Call Ratio)** overlay
- **ATM strike marker** that follows spot in real time
- Identify OI walls and shifts in positioning

### 6. Max Pain (`/maxpain`)

Max Pain strike calculation with visual distribution.

- Live computed Max Pain strike for the current expiry
- Pain distribution chart across all strikes
- Useful for expiry-day positioning and pinning analysis

### 7. Straddle Chart (`/straddle`)

Dynamic ATM Straddle chart with rolling strike logic.

- ATM CE + ATM PE combined straddle price
- Strike rolls automatically as spot moves
- **Spot** and **Synthetic Futures** overlays for context
- Essential for directional-neutral volatility trades

### 8. Straddle PnL (`/straddlepnl`)

Simulated intraday ATM straddle P&L with automation.

- Backtest-style intraday P&L simulation
- **Automated N-point adjustments** for delta management
- Complete **trade log** of every leg and adjustment
- Compare simulated performance vs. static straddle

### 9. Vol Surface (`/volsurface`)

3D Implied Volatility surface across strikes and expiries.

- Live-built surface from your broker's option chain data
- Rotate, zoom, and inspect IV across the entire surface
- Quickly spot skew, term structure, and volatility arbitrage zones

### 10. GEX Dashboard (`/gex`)

Gamma Exposure (GEX) analysis for market-maker positioning.

- **OI Walls** — strikes with the largest gamma exposure
- **Net GEX per strike** chart
- **Top Gamma Strikes** ranking
- Useful for identifying expected support/resistance zones

### 11. Strike Profile (`/strikeprofile`)

Gamma exposure (GEX) and delta exposure (DEX) for every strike of several expiries at once, as a strike by expiry heatmap.

- Values are in rupees crore. **GEX** is what hedgers would trade for a 1% move in the underlying (calls positive, puts negative). **DEX** is the delta-weighted open interest (call delta x OI + put delta x OI, times spot).
- One column per expiry, labelled with days to expiry, so a near expiry and a far one sit side by side.
- **Peaks** marks each expiry's own largest positive and negative strike (All), only the larger of the two (Max), or none (Off). A near expiry always carries far more gamma than a far one, so the peaks are what make a level on a far expiry visible.
- **Shade** colours cells against the whole grid (Global) or against each expiry's own largest value (Per expiry).
- **Flip** is the underlying price at which total GEX across the selected expiries changes sign, found by re-pricing every option's gamma at nearby prices. **C wall** and **P wall** are the strikes with the most call and put GEX.
- Range buttons (2%, 5%, 10%, All) choose the strikes shown around spot; Chart shows the net per strike summed across expiries; two panes show GEX and DEX together.
- Each selected expiry is one option chain request, so the nearest six are selected by default. Select more from the expiry list when your broker answers quickly.

### 12. IV Smile (`/ivsmile`)

Implied Volatility smile curve with skew analysis.

- Separate **Call IV** and **Put IV** curves
- **ATM IV** marker
- Skew measurement between OTM puts and OTM calls
- Per-expiry toggle

### 13. OI Profile (`/oiprofile`)

Futures candlestick with OI profile overlay.

- Futures candles as the primary price chart
- **OI butterfly** showing CE vs PE OI distribution
- **Daily OI change** across strikes
- Combines price action with positioning data in one view

### 14. Sector Rotation (`/sector-rotation`)

A relative rotation map: the NSE sector indices brokers commonly publish, or any stocks and indices you add, placed on four quadrants against a benchmark, with the trail each took to get there.

- **RS-Ratio** (horizontal) shows whether the symbol's recent relative strength against the benchmark is running above its longer trend. **RS-Momentum** (vertical) shows whether that relative strength is still accelerating. Both are centred on 100, and recent bars count most.
- The quadrants read clockwise: **Improving** (weak but turning up), **Leading** (strong and rising), **Weakening** (strong but slowing), **Lagging** (weak and falling).
- **Benchmark**: Nifty 50, Nifty 500, Bank Nifty, Sensex, Nifty Next 50, Midcap Nifty or Fin Nifty. **Timeframe**: daily, or weekly bars ending Friday built from daily closes. **Tail** sets how many bars of trail to draw.
- **Data source**: **Broker API** needs an active broker login; **Historify** works without one, once you have downloaded daily history for the indices in Historify. Consumer Durables, Healthcare, India Defence and Oil & Gas are left off the default map because many brokers do not publish them; add them from search when your source has them. A symbol with no history is listed under *Not on the map* with the reason instead of failing the whole map.
- **Add symbols** with the search box: pick the exchange (NSE or BSE equity, NSE, BSE, MCX or global indices) and search the master contract. Remove a row with the cross on hover, or go back to the sector set with **Reset to sectors**. Up to 40 symbols per map; on the broker source each is one history request.
- The ranking table toggles each symbol on or off the map and shows how many days (or weeks) it has spent in its current quadrant.
- Your benchmark, timeframe, tail, data source, symbol list and hidden rows are saved in the browser and restored on your next visit.
- **Save image** downloads the map and the ranking as a PNG, titled with the benchmark, timeframe and date.
- The map describes where symbols stand today; it does not predict what happens next.

### 15. Portfolio Backtester (`/portfolio-backtester`)

Build a weighted NSE/BSE equity or ETF portfolio and simulate it against a benchmark.

- Choose dates, weights, buy-and-hold or monthly/quarterly/yearly rebalancing, and a risk-free rate.
- Configure delivery-trading costs rather than assuming cost-free returns.
- Use Broker API history or downloaded Historify data; inspect performance, risk, crisis-period analysis and the tearsheet.
- This is a historical simulation, not an order-placement workflow.

### 16. SIP Backtester (`/sip-backtester`)

Simulate a systematic investment in one NSE/BSE instrument.

- Choose weekly, fortnightly, monthly or quarterly contributions, contribution amount and optional annual step-up.
- Compare with a benchmark and lumpsum, inspect XIRR, rupee-cost averaging and start-date sensitivity.
- Choose Broker API or Historify history and configure transaction costs.
- Running a backtest does not schedule or place an actual SIP.

### 17. Portfolio Analyzer (`/portfolio-analyzer`)

Analyze the holdings returned by your connected broker.

- Inspect current weights and concentration, co-movement, risk metrics and behavior in past crises.
- Select Historify or Broker API for price history and set the lookback.
- Historical results apply today's holdings to past prices. They are not your account's realized performance or purchase history.
- A broker holdings connection is still needed even when historical prices come from Historify.

### 18. OI Range (`/oirange`)

Inspect open interest by strike for a selected underlying and expiry.

- Choose custom strike boundaries or quick ranges relative to ATM.
- Compare call and put OI over that range.
- **Auto-refresh (1m)** is optional and off by default; it is not a tick-by-tick OI stream.

### 19. Gamma Density (`/gammadensity`)

Inspect gamma-times-OI density and convexity zones.

- Compare intraday and to-expiry views.
- Read ATM IV and expected-move bands at one and two standard deviations.
- Data requires the selected option chain and its quote/Greek inputs; the zones are analytical estimates.

### 20. Arbitrage (`/arbitrage`)

Scan NFO and MCX futures calendar spreads using near/far expiry pairs.

- Rank pairs by executable bid/ask spread percentage and check the quote freshness indicator.
- Open the two-leg order dialog, choose the spread direction, lots, NRML/MIS and order prices, and review both legs before submitting.
- Orders use the basket service, which processes BUY legs first. The legs are independent: acceptance of one does not guarantee the other fills, and the displayed spread is not a guaranteed profit after costs.

### 21. Intraday Average (`/intraday-average`)

How NIFTY (or any NSE or BSE index, stock or contract you hold history for) has moved, minute by minute from its 09:15 open, over the sessions you choose, set against today or any past session.

- **Data.** The averages use the real 1-minute candles that Historify holds; nothing is sample data. Download NIFTY on NSE_INDEX at the 1 minute interval in Historify, or import a CSV or Parquet file of 1-minute candles there. Most brokers serve only a few years of 1-minute history, so for 5 or 10 years import a file. With no 1-minute history the page sends you to Historify.
- **Movement is measured from each session's own 09:15 open**, in points (close minus open) and in percent. Raw prices from different years are not averaged for the comparison, because the index level moves over the years; average open, high, low and close per minute are offered as reference columns in the table.
- **Each minute shows** the average, median, lowest, highest, standard deviation, 25th, 75th and 90th percentile, how many sessions had a candle there, and how many and what share were up or down.
- **Periods**: 1, 2, 3, 5 or 10 years, the last 30, 60, 90 or 180 sessions, all sessions, or a custom range. Add up to four periods to draw their averages together. **Filters** leave out the current year or month, or keep only the years, months or weekdays you tick.
- **The compared session** is today by default, read from your broker's 1-minute history and refreshed every minute while the market is open. Pick a past date to compare with a session Historify holds. Only sessions before the compared date feed the averages, so a session never feeds its own average.
- **Dashboard cards** show the compared session's move from the open, the average and median at the same minute, the difference, where it ranks among past sessions at that minute (its percentile), its volatility against the historical average, and day statistics: average high and low times, day range, opening gap, realised volatility and closing move.
- **The chart** draws the average, the median, the 25th to 75th percentile band, the lowest and highest, and the compared session as a line or as candles, in points, percent or price. Price places the historical movement on the compared session's own open. Drag or scroll to zoom, double-click to reset, and save a PNG with the camera button.
- **Session windows** give the average move over the opening candle, the first 5, 15, 30 and 60 minutes, each hour, and 15:00 to 15:30, with the compared session's own move once it has reached the window's end.
- **Most similar sessions** lists the ten past sessions whose path to the current minute most resembles the compared one, with a similarity score, correlation and how each one closed. Tick one to lay it over the chart, or add any past date under the chart.
- **The minute table** shows every 1 to 60 minutes inside a time range, sorts by any column, lets you choose the columns, and exports what you see as CSV or Excel.
- **Data quality.** All times are IST and the session is 09:15 to 15:30 (375 one-minute candles). A missing candle is skipped, never counted as zero. A session with less than 90% of its candles (adjustable), with no 09:15 candle, or on an exchange holiday in the market calendar is left out; candles outside the session, duplicates (the last one kept) and candles with impossible prices are dropped. The footer counts each.
- **Reading the numbers** above the cards says, in plain sentences, where the compared session stands, how that compares with the average and median at the same minute, its percentile and how busy the market is against usual. **How to read this page**, **How each number is calculated**, **Which sessions and candles are used** and **Limits** open under the page title, with worked examples.
- These figures describe how the market moved in the past. They are not a forecast.

#### How the Intraday Average numbers are calculated

| Figure | Calculation |
| --- | --- |
| Move in points at minute t | close(t) - open(09:15) of the same session |
| Move in percent | (close(t) / open(09:15) - 1) x 100 |
| Average, median, P25, P75, P90, lowest, highest | across the chosen sessions that have a candle at that minute |
| Standard deviation | sample standard deviation (n - 1), blank with fewer than two sessions |
| Up %, down % | sessions above, below zero / sessions with a candle x 100 |
| Difference | compared session move(t) - average move(t) |
| Percentile | past sessions whose move(t) is at or below the compared move / past sessions x 100 |
| Volatility | standard deviation of 1-minute percent returns to the current minute x square root of 374 |
| Volatility ratio | compared session volatility / average of past sessions to the same minute |
| Window move | close of the window's last candle - open of its first candle |
| Day range, gap, closing move | highest high - lowest low; open(09:15) - previous close (previous session at most five days earlier); last close - open(09:15) |
| Similarity | 100 x (1 - d / (d + m)): d is the root-mean-square gap between the two percent paths to now, m the compared session's mean absolute percent move (at least 0.05%) |
| Price mode | compared session open(09:15) + average points(t) |

Example: five sessions moved +10, +4, -2, +30 and +8 points by 10:00. The average is +10, the median +8: the +30 day pulls the average up, which is why both are shown.

### 22. Quant Research (`/quant-research`)

Statistics on any symbol Historify holds, alone or together. Everything is calculated from your stored history, so it needs no broker connection; add a symbol by downloading or importing its daily (D) candles in Historify. Intraday timeframes use Historify's 1-minute candles.

- **Data inventory**: every dataset Historify holds (symbol, exchange, asset class, interval, first and last candle, count), with a quality check per dataset: impossible prices, sessions stamped twice, sessions missing from the exchange's holiday calendar, sessions on closed days and, for 1-minute data, candles outside the session and thin sessions. To check everything at once, run `uv run python scripts/historify_inventory.py --quality` (add `--json inventory.json` for a file).
- **Single instrument**: pick the symbol, timeframe (1, 2, 3, 5, 10, 15 and 30 minutes, 1, 2 and 4 hours, daily, weekly, monthly), period, rolling window, simple or log returns, an optional benchmark, the risk-free rate and the gap threshold once at the top; every section below uses them.
  - **Overview**: last close, period return, CAGR, volatility, Sharpe, Sortino, Calmar, drawdown, skew, kurtosis and the volatility regime, with price, moving averages and drawdown charts.
  - **Price statistics**: body, wicks, range, true range, gap and the moves from open and to close, in percent or points; candle types (doji, inside and outside bars, close location) and streaks, with how often a run of a given length continued.
  - **Returns**: the distribution with five normality tests, a normal and a Student-t fit, a Q-Q plot, tail counts against what a normal would give, the largest moves, and returns after an up or a down candle.
  - **Volatility**: five estimators, ATR, a table of windows from 5 to 200 candles, clustering tests, Low, Normal and High regimes with how often each turns into another, and on daily, weekly or monthly data the ARCH, GARCH, GJR-GARCH and EGARCH fits with persistence and half-life.
  - **Intraday** (needs 1-minute candles): each candle slot across sessions, the latest session against the earlier ones (z-score and percentile, unusual slots marked), opening range breakouts for 5 to 60 minutes, and when the high and low of the day formed.
  - **Seasonality**: weekday, month, week of month, turn of the month and the sessions around holidays, each with a test and a p-value adjusted for the number of tests.
  - **Gaps and ranges**: gap fill by size, weekday and volatility regime, and how often the range exceeded given percentages and points.
  - **Time series**: autocorrelation and partial autocorrelation, Ljung-Box, runs test, variance ratios, ADF, Phillips-Perron and KPSS, Hurst and DFA.
  - **Risk**: drawdown episodes, VaR and expected shortfall (historical, normal and Cornish-Fisher), the risk ratios, and beta, capture and tracking error against the benchmark.
  - **Metric reference** gives every figure's formula, inputs, unit, how missing data is handled and its limits.
- **Compare**: 2 to 20 symbols on one chart rebased to 100, in percent, as a z-score or per unit of volatility (never raw prices), each one's drawdown, and a table against a benchmark (beta, correlation, relative return and relative strength).
- **Correlation matrix**: up to 50 symbols (10 on intraday timeframes), Pearson, Spearman or Kendall, on daily, weekly, monthly or intraday returns. Every cell has its number of paired returns, a 95% interval and a p-value adjusted for the number of pairs tested. Click a cell, then open the pair.
- **Pair analysis**: rolling correlation with its range and the time spent in each band, breakdown episodes (when it fell a chosen amount below its full-period value, how long, how low, and whether it recovered), the regression of A on B (beta, alpha, R-squared, residual volatility) with rolling beta, and lead-lag correlation for lags either way, with a 95% noise band.
- Every section exports CSV (the period, settings and method first, then the table) and a full report as JSON, and **Print or PDF** prints it from the browser.

How the Quant Research numbers are calculated:

| Figure | Calculation |
| --- | --- |
| Return | close(t) / close(t-1) - 1, or ln of the same for log returns; weekly and monthly from the last close of each week or month |
| CAGR | (last close / first close) ^ (1 / years) - 1 |
| Volatility | standard deviation of daily returns x square root of 252 |
| Sharpe, Sortino | (mean daily return x 252 - risk-free rate) / volatility, or / downside deviation of returns below the daily risk-free rate |
| Drawdown | close / highest close so far - 1 |
| VaR, CVaR 95% | the 5th percentile daily return; the average of the returns at or below it |
| Gap | (open - previous close) / previous close x 100; filled when the session's low (gap up) or high (gap down) reaches the previous close |
| Correlation interval | tanh(atanh(r) +/- 1.96 x se), se = 1 / sqrt(n - 3) for Pearson |
| Adjusted p-value | Benjamini-Hochberg across every pair in the matrix |
| Beta, alpha | ordinary least squares: return(A) = alpha + beta x return(B) |
| Lead-lag | correlation of B's return at t with A's at t + lag; noise band +/- 1.96 / sqrt(n) |

Two instruments are paired only on sessions both have, and returns run between those shared sessions, so a holiday on one exchange is never a zero return. Intraday returns and lags never cross from one session into the next. Prices are as stored: broker equity history is usually not adjusted for splits and bonuses, and a split shows as one very large daily move. These figures describe the past and are not forecasts.

### News (`/news`), Upstox only

Market news from Upstox's news feed. Upstox is the one supported broker that publishes news, so the card appears on the Tools page only while you are logged in with Upstox, and the page asks you to log in with Upstox otherwise. It is not counted among the 22 tools above.

- **My Holdings** shows news about the stocks you hold, and **My Positions** about your open positions. Upstox chooses the stocks from your account.
- **Symbols** shows news for up to 10 NSE or BSE symbols. Type part of a name in the search box and pick the OpenAlgo symbol from the list, for example BSE for BSE Limited; OpenAlgo maps it to Upstox for you. Typed text that is not in the list is never added. A symbol later missing from the master contract is left out and named above the news.
- Each article shows its heading, summary, picture and published time in IST. The heading opens the full article on the publisher's site in a new tab.
- Pages of 10 articles move with **Previous** and **Next**. **Refresh** asks Upstox again.
- When the Upstox session ends, at about 3:00 AM IST each day, the page says so. Log in to Upstox again to see the news.

## Tips

- Live analytics need the broker data each tool requests. Keep its WebSocket connected when the page streams prices; OI Range and history-based tools also use request/refresh workflows.
- For missing data, check the page's server message, symbol/expiry, broker entitlement and feed status. For Historify, download the required daily histories first; it does not fetch missing local data automatically.
- Use the **Strategy Builder** + **Strategy Portfolio** pair as your end-to-end workflow: design a strategy, save it to a watchlist, then execute the full basket with one click when conditions align.
- Portfolio and SIP backtests, and Sector Rotation with Historify, can use downloaded history without an active broker data session. Live order buttons still follow the instance's Live/Analyze and Auto/Semi-Auto settings. Check order, trade and position books after submission.

## Related Guides

- [Module 11 - Order Types](../11-order-types/README.md) — understand the order types used by Strategy Builder basket orders
- [Module 13 - Basket Orders](../13-basket-orders/README.md) — how multi-leg baskets are routed to the broker
- [Module 21 - Flow Visual Builder](../21-flow-visual-builder/README.md) — for automating tool-driven strategies
- [Module 24 - PnL Tracker](../24-pnl-tracker/README.md) — track realized P&L after execution
