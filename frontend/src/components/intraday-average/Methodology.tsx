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

function Reading() {
  return (
    <div className="space-y-4">
      <Term name="1. Pick what to compare">
        <p>
          Choose the instrument, the session to compare (today by default), one to four periods and
          any filters, then press Calculate. The averages are built only from sessions before the
          compared date.
        </p>
      </Term>
      <Term name="2. The cards">
        <p>
          The first row answers: where is the market now, where does it usually stand by this
          minute, and how unusual is today. Green means up from the 09:15 open, red means down. The
          second row is about whole days in the first period: when the high and the low usually
          come, how wide a day usually is, the usual opening gap and the usual close.
        </p>
      </Term>
      <Term name="3. The chart">
        <p>
          Every line starts at zero at 09:15, because each one is the move from that day's own open.
          The thick dark line is the compared session. The coloured solid line is the average of
          past sessions, the dashed one the median, and the shaded band holds the middle half of
          past sessions (25th to 75th percentile).
        </p>
        <p>
          Reading it: a session line inside the band is an ordinary day so far; above the band it is
          stronger than three quarters of past sessions at that minute; below it, weaker. A median
          well away from the average means a few large days are pulling the average. When the band
          is wide, past sessions disagreed and the average says little on its own.
        </p>
      </Term>
      <Term name="4. Session windows">
        <p>
          How much the market usually moved inside each part of the day, and how often that part
          ended up. Up % near 50 means that window has no usual direction; well above or below 50
          means it often leans one way. The last column is the compared session's own move in the
          window once the window has ended.
        </p>
      </Term>
      <Term name="5. Most similar sessions">
        <p>
          The past days whose path from 09:15 to the current minute looked most like the compared
          session. Tick one to draw it, and read how those days went on to close. They show what
          happened after similar mornings, not what will happen.
        </p>
      </Term>
      <Term name="6. The minute table">
        <p>
          The same statistics, one row per minute. Sessions tells you how many days stand behind
          each row; a row built on few sessions deserves less weight. Diff is the compared session
          minus the average.
        </p>
      </Term>
    </div>
  )
}

function Calculation() {
  return (
    <div className="space-y-4">
      <Term name="Move from the open">
        <p>For each session, at every minute t from 09:15 to 15:29:</p>
        <Formula>
          {'points(t)  = close(t) - open(09:15)\npercent(t) = (close(t) / open(09:15) - 1) x 100'}
        </Formula>
        <p>
          Example: the 09:15 candle opens at 22,000.00 and the 10:00 candle closes at 22,066.00. The
          move at 10:00 is +66.00 points, or +0.30%. Each day is measured from its own open, so a
          day in 2018 and a day in 2026 are on the same scale. Percent is the fairer comparison
          across years, because 66 points meant more when the index was lower.
        </p>
      </Term>
      <Term name="Average, median and percentiles">
        <p>
          At each minute, the moves of every chosen session that has a candle at that minute are
          collected, and:
        </p>
        <Formula>
          {
            'average = sum of moves / number of sessions\nmedian  = the middle move when sorted\nP25, P75, P90 = the move below which 25%, 75%, 90% of sessions fall\nlowest, highest = the smallest and the largest move'
          }
        </Formula>
        <p>
          Example: five sessions moved +10, +4, -2, +30 and +8 by 10:00. The average is +10.00, the
          median +8.00. The median is lower because the +30 day pulls the average up.
        </p>
      </Term>
      <Term name="Standard deviation">
        <Formula>{'std = square root of ( sum of (move - average)^2 / (n - 1) )'}</Formula>
        <p>
          How far a typical session sits from the average at that minute. It needs at least two
          sessions; with one it is left blank.
        </p>
      </Term>
      <Term name="Up %, down %">
        <Formula>
          {
            'up %   = sessions with a move above 0 / sessions with a candle x 100\ndown % = sessions with a move below 0 / sessions with a candle x 100'
          }
        </Formula>
        <p>A session exactly at its open counts as neither.</p>
      </Term>
      <Term name="Difference and percentile of the compared session">
        <Formula>
          {
            'difference = compared move(t) - average move(t)\npercentile = past sessions whose move(t) <= compared move(t) / past sessions x 100'
          }
        </Formula>
        <p>
          Example: 240 past sessions, and 218 of them had moved no higher than today by 10:59. The
          percentile is 218 / 240 x 100 = 91, shown as the 91st percentile.
        </p>
      </Term>
      <Term name="Volatility and the ratio">
        <Formula>
          {
            '1-minute return r(t) = (close(t) / close(t-1) - 1) x 100\nvolatility = std of r from 09:15 to the current minute x square root of 374\nratio = compared session volatility / average volatility of past sessions to the same minute'
          }
        </Formula>
        <p>
          The square root of 374 scales the minute-to-minute spread to a whole session (374
          one-minute steps from 09:15 to 15:29), so a morning and a full day are on one scale. Both
          sides use the same minutes, so a ratio of 1.50 means the market is moving 50% more than
          usual for this time of day. Fewer than five returns leave it blank.
        </p>
      </Term>
      <Term name="Session windows">
        <Formula>{'window move = close of its last candle - open of its first candle'}</Formula>
        <p>
          Example: the first 15 minutes run from the open of the 09:15 candle to the close of the
          09:29 candle. The hourly windows are 10:00 to 10:59, 11:00 to 11:59 and so on, and 15:00
          to 15:30 ends with the close of the 15:29 candle.
        </p>
      </Term>
      <Term name="Day statistics">
        <Formula>
          {
            "high time    = the minute of the session's highest high (the first, if repeated)\nlow time     = the minute of the session's lowest low\nday range    = highest high - lowest low\ngap          = open(09:15) - previous session's last close\nclosing move = last close - open(09:15)"
          }
        </Formula>
        <p>
          Each is worked out per session, then averaged; the high and low times also show their
          median. A gap is only taken when the previous session is at most five calendar days
          earlier, so a hole in the data never shows as a huge gap.
        </p>
      </Term>
      <Term name="Similar sessions">
        <Formula>
          {
            "d = square root of the mean of (past percent(t) - compared percent(t))^2,\n    over the minutes from 09:15 to now where both have a candle\nm = the compared session's mean absolute percent move so far (at least 0.05%)\nsimilarity = 100 x (1 - d / (d + m))\ncorrelation = Pearson correlation of the two percent paths"
          }
        </Formula>
        <p>
          Identical paths score 100%. A typical gap as large as the compared session's own typical
          move scores 50%. Correlation looks at shape alone: 1.00 means the two moved up and down
          together, whatever the size. A past day needs candles on at least 90% of the minutes the
          compared session has, and the compared session needs at least five candles.
        </p>
      </Term>
      <Term name="Price mode">
        <Formula>{'price line(t) = compared session open(09:15) + average points(t)'}</Formula>
        <p>
          The historical moves are placed on today's own open, to read the average as a price level.
          With no compared session there is no open to place them on, so the chart shows the average
          close per minute instead.
        </p>
      </Term>
    </div>
  )
}

function Sessions() {
  return (
    <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
      <li>
        Times are India Standard Time. The session is 09:15 to 15:30: 375 one-minute candles, each
        stamped with the minute it opens, so the 15:29 candle closes at 15:30.
      </li>
      <li>
        A missing candle is skipped at that minute, never counted as zero or filled with the price
        before it. The Sessions column shows how many days each minute is built from.
      </li>
      <li>
        A session is used only with its 09:15 candle and at least 90% of its candles (adjustable to
        80%, 95% or every candle). Shorter days, such as broken downloads and special sessions, are
        left out whole.
      </li>
      <li>Candles on an exchange holiday in the market calendar are left out.</li>
      <li>
        Candles outside 09:15 to 15:29, duplicates (the last one is kept) and candles with an
        impossible price (zero, or a high below the low) are dropped. The footer counts each.
      </li>
      <li>
        Only sessions before the compared date are used, so a session never feeds its own average
        and nothing from later in the day leaks into a morning comparison.
      </li>
      <li>
        Year periods count back from the compared date (Last 1 year on 6 March 2026 starts on 6
        March 2025). Session periods take the latest usable sessions. Filters apply after the
        period.
      </li>
      <li>
        The same candles and choices always give the same figures. Today's candles come from the
        broker and are read again every minute while the market is open.
      </li>
    </ul>
  )
}

function Limits() {
  return (
    <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
      <li>
        These figures describe how the market moved in the past. They are not a forecast and not
        advice to trade.
      </li>
      <li>
        With fewer than about 30 sessions behind a minute, percentiles and similar sessions are
        rough. Use a longer period or fewer filters.
      </li>
      <li>
        The averages are only as long as the 1-minute history in Historify. Most brokers serve a few
        years of 1-minute candles, so 5 and 10 years need an imported file.
      </li>
      <li>
        Holidays in years the market calendar does not hold are caught only by the 90% candle rule.
      </li>
    </ul>
  )
}

export function Methodology() {
  return (
    <Card>
      <CardContent className="pt-6">
        <Accordion type="multiple">
          <AccordionItem value="reading">
            <AccordionTrigger>How to read this page</AccordionTrigger>
            <AccordionContent className="text-sm">
              <Reading />
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="calculation">
            <AccordionTrigger>How each number is calculated</AccordionTrigger>
            <AccordionContent className="text-sm">
              <Calculation />
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="sessions">
            <AccordionTrigger>Which sessions and candles are used</AccordionTrigger>
            <AccordionContent className="text-sm">
              <Sessions />
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="limits">
            <AccordionTrigger>Limits</AccordionTrigger>
            <AccordionContent className="text-sm">
              <Limits />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </CardContent>
    </Card>
  )
}
