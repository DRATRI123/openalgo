import type { AnalysisData, PeriodResult, SimilarSession } from '@/api/intraday-average'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { formatValue, ordinal, sessionWindowMove } from '@/lib/intradayAverage'

function signed(value: number | null | undefined, digits: number, suffix = ''): string {
  if (value === null || value === undefined) return '-'
  const text = formatValue(Math.abs(value), digits)
  return `${value > 0 ? '+' : value < 0 ? '-' : ''}${text}${suffix}`
}

function tone(value: number | null | undefined): string {
  if (value === null || value === undefined || value === 0) return ''
  return value > 0 ? 'text-green-600' : 'text-red-600'
}

function StatCard({
  label,
  value,
  note,
  className = '',
}: {
  label: string
  value: string
  note?: string
  className?: string
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className={`text-xl font-semibold tabular-nums ${className}`}>{value}</div>
        {note && <div className="text-xs text-muted-foreground">{note}</div>}
      </CardContent>
    </Card>
  )
}

export function SummaryCards({ data }: { data: AnalysisData }) {
  const period = data.periods[0]
  const c = period?.comparison
  const day = period?.day
  const at = c ? ` at ${c.minute}` : ''
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
      <StatCard
        label={data.compared?.live ? 'Today' : 'Compared session'}
        value={c ? formatValue(c.value, 2) : '-'}
        note={c ? `${data.compared?.date}${at}` : (data.compared_message ?? undefined)}
      />
      <StatCard
        label={`Move from open${at}`}
        value={signed(c?.points, 2)}
        note={c ? signed(c.percent, 3, '%') : undefined}
        className={tone(c?.points)}
      />
      <StatCard
        label={`Average move${at}`}
        value={signed(c?.average_points, 2)}
        note={c ? `median ${signed(c.median_points, 2)}` : undefined}
        className={tone(c?.average_points)}
      />
      <StatCard
        label="Difference from average"
        value={signed(c?.difference_points, 2)}
        note={c ? signed(c.difference_percent, 3, '%') : undefined}
        className={tone(c?.difference_points)}
      />
      <StatCard
        label="Historical percentile"
        value={c?.percentile_points != null ? ordinal(c.percentile_points) : '-'}
        note={c ? `of ${c.sessions_at_minute} sessions at this minute` : undefined}
      />
      <StatCard
        label="Volatility vs history"
        value={c?.volatility_ratio != null ? `${formatValue(c.volatility_ratio, 2)}x` : '-'}
        note={
          c
            ? `${formatValue(c.volatility_percent, 2)}% vs ${formatValue(c.historical_volatility_percent, 2)}%`
            : undefined
        }
      />
      <StatCard
        label="Sessions in period"
        value={formatValue(period?.sessions ?? 0, 0)}
        note={period?.first_date ? `${period.first_date} to ${period.last_date}` : period?.label}
      />
      <StatCard
        label="Average high time"
        value={day?.high_time_mean ?? '-'}
        note={day?.high_time_median ? `median ${day.high_time_median}` : undefined}
      />
      <StatCard
        label="Average low time"
        value={day?.low_time_mean ?? '-'}
        note={day?.low_time_median ? `median ${day.low_time_median}` : undefined}
      />
      <StatCard
        label="Average day range"
        value={formatValue(day?.range_points ?? null, 2)}
        note={day ? `${formatValue(day.range_percent ?? null, 2)}% of the open` : undefined}
      />
      <StatCard
        label="Average opening gap"
        value={signed(day?.gap_points, 2)}
        note={
          day
            ? `${signed(day.gap_percent, 3, '%')} over ${day.gap_sessions ?? 0} sessions`
            : undefined
        }
      />
      <StatCard
        label="Average closing move"
        value={signed(day?.closing_points, 2)}
        note={
          day
            ? `${signed(day.closing_percent, 3, '%')}, up on ${formatValue(day.closing_positive_pct ?? null, 0)}% of days`
            : undefined
        }
        className={tone(day?.closing_points)}
      />
    </div>
  )
}

export function WindowTable({ data, period }: { data: AnalysisData; period: PeriodResult }) {
  if (!period.windows) return null
  return (
    <Card>
      <CardContent className="space-y-2 pt-6">
        <h2 className="text-lg font-semibold">Session windows ({period.label})</h2>
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-muted-foreground">
                <th className="px-2 py-1 text-left">Window</th>
                <th className="px-2 py-1 text-right">Avg pts</th>
                <th className="px-2 py-1 text-right">Median pts</th>
                <th className="px-2 py-1 text-right">Avg %</th>
                <th className="px-2 py-1 text-right">Up %</th>
                <th className="px-2 py-1 text-right">Sessions</th>
                <th className="px-2 py-1 text-right">Compared session</th>
              </tr>
            </thead>
            <tbody>
              {period.windows.map((w) => {
                const own = sessionWindowMove(data.compared, data.labels, w.start, w.end)
                return (
                  <tr key={w.window} className="border-t">
                    <td className="px-2 py-1">{w.window}</td>
                    <td className={`px-2 py-1 text-right tabular-nums ${tone(w.points.mean)}`}>
                      {signed(w.points.mean, 2)}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {signed(w.points.median, 2)}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {signed(w.percent.mean, 3, '%')}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {formatValue(w.points.positive_pct, 1)}
                    </td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {formatValue(w.points.count, 0)}
                    </td>
                    <td className={`px-2 py-1 text-right tabular-nums ${tone(own?.points)}`}>
                      {own ? signed(own.points, 2) : '-'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">
          A window's move runs from the open of its first candle to the close of its last. The 15:29
          candle closes at 15:30.
        </p>
      </CardContent>
    </Card>
  )
}

export function SimilarTable({
  sessions,
  shown,
  onToggle,
  periodLabel,
  upto,
}: {
  sessions: SimilarSession[]
  shown: string[]
  onToggle: (date: string, on: boolean) => void
  periodLabel: string
  upto: string | null
}) {
  return (
    <Card>
      <CardContent className="space-y-2 pt-6">
        <h2 className="text-lg font-semibold">Most similar sessions</h2>
        {sessions.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Similar sessions appear once the compared session has at least five candles.
          </p>
        ) : (
          <>
            <div className="overflow-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="px-2 py-1 text-left">On chart</th>
                    <th className="px-2 py-1 text-left">Date</th>
                    <th className="px-2 py-1 text-right">Similarity</th>
                    <th className="px-2 py-1 text-right">Correlation</th>
                    <th className="px-2 py-1 text-right">Diff pts</th>
                    <th className="px-2 py-1 text-right">Diff %</th>
                    <th className="px-2 py-1 text-right">Closed at pts</th>
                    <th className="px-2 py-1 text-right">Closed at %</th>
                  </tr>
                </thead>
                <tbody>
                  {sessions.map((s) => (
                    <tr key={s.date} className="border-t">
                      <td className="px-2 py-1">
                        <Checkbox
                          aria-label={`Show ${s.date} on the chart`}
                          checked={shown.includes(s.date)}
                          onCheckedChange={(on) => onToggle(s.date, on === true)}
                        />
                      </td>
                      <td className="px-2 py-1">
                        {s.date}{' '}
                        <span className="text-muted-foreground">{s.weekday.slice(0, 3)}</span>
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">
                        {formatValue(s.similarity, 1)}%
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">
                        {formatValue(s.correlation, 2)}
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">
                        {signed(s.difference_points, 2)}
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">
                        {signed(s.difference_percent, 3, '%')}
                      </td>
                      <td className={`px-2 py-1 text-right tabular-nums ${tone(s.close_points)}`}>
                        {signed(s.close_points, 2)}
                      </td>
                      <td className="px-2 py-1 text-right tabular-nums">
                        {signed(s.close_percent, 3, '%')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              Compared in percent from each session's own open, from 09:15 to{' '}
              {upto ?? 'the latest candle'}, within {periodLabel}. Similarity is 100% for an
              identical path and 50% when the typical gap equals the compared session's own typical
              move. Correlation compares shape alone.
            </p>
          </>
        )}
      </CardContent>
    </Card>
  )
}
