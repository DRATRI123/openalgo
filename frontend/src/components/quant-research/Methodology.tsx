import type { ReactNode } from 'react'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Card, CardContent } from '@/components/ui/card'

function Formula({ children }: { children: ReactNode }) {
  return (
    <code className="block whitespace-pre-wrap rounded bg-muted px-3 py-2 font-mono text-xs">
      {children}
    </code>
  )
}

function Term({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="font-medium">{name}</div>
      <div className="space-y-2 text-muted-foreground">{children}</div>
    </div>
  )
}

export function Methodology() {
  return (
    <Card>
      <CardContent className="pt-2">
        <Accordion type="multiple">
          <AccordionItem value="read">
            <AccordionTrigger>How to use this page</AccordionTrigger>
            <AccordionContent className="space-y-4 text-sm">
              <Term name="Data inventory">
                <p>
                  Everything here is calculated from the history Historify holds on this machine:
                  daily candles for the single-symbol, comparison, correlation and pair tabs, and
                  1-minute candles for the intraday timeframes. Add a symbol by downloading or
                  importing it in Historify; no code changes. Check a dataset's quality before
                  relying on it.
                </p>
              </Term>
              <Term name="Single symbol">
                <p>
                  One instrument's returns, risk, drawdowns, volatility, calendar returns, weekday
                  and month seasonality and opening gaps over the period chosen at the top.
                </p>
              </Term>
              <Term name="Compare">
                <p>
                  Several instruments on one chart in a shared unit (never raw prices), with a table
                  against a benchmark. Click a column heading to rank by it.
                </p>
              </Term>
              <Term name="Correlation matrix">
                <p>
                  How the returns of every pair moved together. Click a cell for its sample size,
                  interval and tests, then open the pair for its history.
                </p>
              </Term>
              <Term name="Pair analysis">
                <p>
                  Two instruments in depth: correlation over time, the stretches when it broke down,
                  the regression of A on B (beta) and whether B tended to move first.
                </p>
              </Term>
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="calc">
            <AccordionTrigger>How each number is calculated</AccordionTrigger>
            <AccordionContent className="space-y-4 text-sm">
              <Term name="Returns">
                <Formula>
                  {
                    'simple return = close(t) / close(t-1) - 1\nlog return    = ln(close(t) / close(t-1))'
                  }
                </Formula>
                <p>
                  Weekly and monthly returns use the last close of each week (to Friday) or month.
                  Example: a close of 22,000 then 22,220 is a return of +1.00%.
                </p>
              </Term>
              <Term name="Annual figures">
                <Formula>
                  {
                    'CAGR       = (last close / first close) ^ (1 / years) - 1\nvolatility = std dev of daily returns x sqrt(252)\nSharpe     = (mean daily return x 252 - risk-free) / volatility\nSortino    = (mean daily return x 252 - risk-free) / downside deviation'
                  }
                </Formula>
                <p>
                  The downside deviation counts only returns below the daily risk-free rate. The
                  risk-free rate is the one you enter (0% unless you change it).
                </p>
              </Term>
              <Term name="Drawdown">
                <Formula>{'drawdown(t) = close(t) / highest close so far - 1'}</Formula>
                <p>
                  Example: closes 100, 120, 90, 130 give a deepest drawdown of 90 / 120 - 1 = -25%.
                </p>
              </Term>
              <Term name="Value at risk">
                <p>
                  Historical, not from a normal curve: VaR 95% is the 5th percentile daily return,
                  and CVaR 95% the average of the returns at or below it.
                </p>
              </Term>
              <Term name="Range volatility">
                <Formula>
                  {
                    'Parkinson       = sqrt(252 x mean(ln(H/L)^2) / (4 ln 2))\nGarman-Klass    = sqrt(252 x mean(0.5 ln(H/L)^2 - (2 ln 2 - 1) ln(C/O)^2))\nRogers-Satchell = sqrt(252 x mean(ln(H/C) ln(H/O) + ln(L/C) ln(L/O)))'
                  }
                </Formula>
              </Term>
              <Term name="Gaps">
                <Formula>{'gap % = (open - previous close) / previous close x 100'}</Formula>
                <p>
                  A gap up is filled when the session's low reaches the previous close; a gap down
                  when its high does.
                </p>
              </Term>
              <Term name="Correlation">
                <p>
                  Pearson measures straight-line co-movement; Spearman and Kendall use ranks, so a
                  few extreme days move them less. The 95% interval uses the Fisher transform:
                </p>
                <Formula>
                  {'interval = tanh(atanh(r) +/- 1.96 x se),  se = 1 / sqrt(n - 3) for Pearson'}
                </Formula>
                <p>
                  Adjusted p-values (Benjamini-Hochberg) allow for testing many pairs at once: in a
                  matrix of 20 symbols, 190 pairs are tested and some will look significant by
                  chance.
                </p>
              </Term>
              <Term name="Beta and regression">
                <Formula>
                  {
                    'return(A) = alpha + beta x return(B) + residual\nbeta = covariance(A, B) / variance(B)'
                  }
                </Formula>
                <p>
                  R-squared is the share of A's movement the line explains. Rolling beta repeats the
                  fit over each trailing window.
                </p>
              </Term>
              <Term name="Lead-lag">
                <Formula>{'r(lag) = correlation(return B at t, return A at t + lag)'}</Formula>
                <p>
                  The noise band is +/- 1.96 / sqrt(n): with no relationship at all, about 95% of
                  lags fall inside it.
                </p>
              </Term>
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="data">
            <AccordionTrigger>Which data is used</AccordionTrigger>
            <AccordionContent className="space-y-2 text-sm text-muted-foreground">
              <p>
                A daily candle's session is its date in IST, whichever way the broker stamped it.
                Candles with a missing, zero or negative price, or an open or close outside the
                high-low range, are left out and counted on the page. A session stamped twice keeps
                the later write.
              </p>
              <p>
                Nothing is filled. Two instruments are paired only on sessions both have, and
                returns run between those shared sessions, so a holiday on one exchange is never a
                zero return. Intraday returns and lags never cross from one session into the next.
              </p>
              <p>
                Prices are as Historify stores them. Equity history from a broker is usually not
                adjusted for splits and bonuses, and an index is usually its price index, not total
                return. A split shows up as one very large daily move: check the worst session on
                the single-symbol tab.
              </p>
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="limits">
            <AccordionTrigger>Limits</AccordionTrigger>
            <AccordionContent className="space-y-2 text-sm text-muted-foreground">
              <p>
                These are descriptions of the past, not forecasts. A correlation, beta or lead-lag
                found in one period can change in the next; the rolling charts show how much it has
                moved before.
              </p>
              <p>
                Below about 60 paired returns a correlation is rough, and below about 30 sessions
                most other figures are too. Intraday timeframes cover at most two years and ten
                symbols at a time.
              </p>
              <p>
                Futures and options are compared as stored, one contract at a time; no continuous
                series is built across expiries.
              </p>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </CardContent>
    </Card>
  )
}
