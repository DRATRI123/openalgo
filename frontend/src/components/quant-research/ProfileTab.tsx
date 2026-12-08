import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import {
  type Bucket,
  type GapSide,
  type Period,
  type Profile,
  quantResearchApi,
} from '@/api/quant-research'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  baseLayout,
  chartColors,
  downloadCsv,
  downloadJson,
  errorSentence,
  num,
  parseKey,
  pct,
  pctOf,
  reportCsv,
  tone,
} from '@/lib/quantResearch'
import {
  Chart,
  type InstrumentOption,
  InstrumentPicker,
  Notice,
  NumberField,
  Section,
  Stat,
  useChartTheme,
} from './Controls'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const METHOD = [
  'Daily returns are close to close between consecutive sessions Historify holds.',
  'Annualised with 252 sessions a year. Sharpe and Sortino use the risk-free rate entered.',
  'VaR and CVaR are historical: the 5th or 1st percentile return and the average below it.',
]

function heat(value: number | null): string {
  if (value === null) return 'transparent'
  const strength = Math.min(Math.abs(value) / 0.08, 1)
  return value >= 0
    ? `rgba(22,163,74,${(0.1 + strength * 0.6).toFixed(2)})`
    : `rgba(220,38,38,${(0.1 + strength * 0.6).toFixed(2)})`
}

function BucketTable({ rows, title }: { rows: Bucket[]; title: string }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{title}</TableHead>
          <TableHead className="text-right">Sessions</TableHead>
          <TableHead className="text-right">Mean</TableHead>
          <TableHead className="text-right">Median</TableHead>
          <TableHead className="text-right">Std dev</TableHead>
          <TableHead className="text-right">Up</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.label}>
            <TableCell>{r.label}</TableCell>
            <TableCell className="text-right tabular-nums">{r.n}</TableCell>
            <TableCell className={`text-right tabular-nums ${tone(r.mean)}`}>
              {pct(r.mean)}
            </TableCell>
            <TableCell className={`text-right tabular-nums ${tone(r.median)}`}>
              {pct(r.median)}
            </TableCell>
            <TableCell className="text-right tabular-nums">{pct(r.std)}</TableCell>
            <TableCell className="text-right tabular-nums">{pctOf(r.positive_pct)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function GapColumn({ side, title }: { side: GapSide; title: string }) {
  if (side.n === 0) return <Stat label={title} value="None" hint="No gap of that size" />
  return (
    <div className="space-y-1 rounded-md border p-3 text-sm">
      <div className="font-medium">
        {title}: {side.n} sessions, average {pctOf(side.average_gap_pct, 2)}
      </div>
      <div>Filled in the same session: {pctOf(side.filled_same_session_pct)}</div>
      <div>Kept going from the open: {pctOf(side.continued_pct)}</div>
      <div>
        Closed back beyond the previous close: {pctOf(side.closed_beyond_previous_close_pct)}
      </div>
      <div>Closed above the previous close: {pctOf(side.closed_positive_pct)}</div>
      <div>
        Open to close: mean {pctOf(side.open_to_close_mean_pct, 2)}, median{' '}
        {pctOf(side.open_to_close_median_pct, 2)}
      </div>
      <div>
        Average best move from the open {pctOf(side.max_favourable_pct, 2)}, worst{' '}
        {pctOf(side.max_adverse_pct, 2)}
      </div>
    </div>
  )
}

function Results({ data }: { data: Profile }) {
  const theme = useChartTheme()
  const colors = chartColors(theme.isDark, theme.isAnalyzer)
  const p = data.performance
  const r = data.returns
  const v = data.volatility
  const name = `${data.meta.symbol} ${data.meta.exchange}`

  const histogram = useMemo(() => {
    const e = data.histogram.edges
    return data.histogram.counts.map((_, i) => ((e[i] + e[i + 1]) / 2) * 100)
  }, [data.histogram])

  const exportCsv = () => {
    const rows = data.series.dates.map((d, i) => [
      d,
      data.series.close[i],
      data.series.drawdown[i],
      data.series.volatility[i],
    ])
    downloadCsv(
      reportCsv(data.meta, METHOD, ['Date', 'Close', 'Drawdown', 'Volatility 20 sessions'], rows),
      `profile-${data.meta.symbol}`
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          {name}: {data.coverage.sessions} sessions from {data.coverage.first} to{' '}
          {data.coverage.last}
          {Object.keys(data.quality).length > 0 &&
            `. Left out as impossible: ${Object.entries(data.quality)
              .map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}`)
              .join(', ')}`}
        </span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={exportCsv}>
            Export CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadJson({ method: METHOD, ...data }, `profile-${data.meta.symbol}`)}
          >
            Export full report
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Stat
          label="Last close"
          value={num(data.levels.last_close)}
          hint={data.levels.last_session}
        />
        <Stat
          label="Return over the period"
          value={pct(p.period_return)}
          className={tone(p.period_return)}
        />
        <Stat label="Annual growth (CAGR)" value={pct(p.cagr)} className={tone(p.cagr)} />
        <Stat label="Annual volatility" value={pct(p.volatility)} />
        <Stat
          label="Sharpe / Sortino"
          value={`${num(p.sharpe)} / ${num(p.sortino)}`}
          hint={`Risk-free ${pct(p.risk_free)}`}
        />
        <Stat
          label="Deepest drawdown"
          value={pct(p.max_drawdown)}
          className="text-red-600 dark:text-red-400"
          hint={`${p.peak_at} to ${p.trough_at}${p.recovered_at ? `, recovered ${p.recovered_at}` : ', not yet recovered'}`}
        />
        <Stat
          label="From the highest"
          value={pctOf(data.levels.from_highest_pct, 2)}
          hint={`${num(data.levels.highest)} on ${data.levels.highest_at}`}
        />
        <Stat
          label="From the lowest"
          value={pctOf(data.levels.from_lowest_pct, 2)}
          hint={`${num(data.levels.lowest)} on ${data.levels.lowest_at}`}
        />
        <Stat
          label="Volatility now"
          value={pct(v.current)}
          hint={`${v.state ?? '-'}: ${pctOf(v.percentile, 0)} percentile of the period`}
        />
        <Stat label="ATR (14)" value={num(v.atr)} hint={`${pctOf(v.atr_pct, 2)} of price`} />
      </div>

      <Section title="Price and drawdown">
        <Chart
          data={[
            {
              type: 'scatter',
              mode: 'lines',
              name: 'Close',
              x: data.series.dates,
              y: data.series.close,
              line: { color: '#2563eb', width: 1.5 },
            },
            {
              type: 'scatter',
              mode: 'lines',
              name: 'Drawdown %',
              x: data.series.dates,
              y: data.series.drawdown.map((d) => (d === null ? null : d * 100)),
              yaxis: 'y2',
              line: { color: '#dc2626', width: 1 },
              fill: 'tozeroy',
            },
          ]}
          layout={baseLayout(colors, 'Close', {
            yaxis2: {
              title: { text: 'Drawdown %' },
              overlaying: 'y',
              side: 'right',
              showgrid: false,
            },
          })}
        />
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Daily return distribution">
          <Chart
            height={300}
            data={[
              {
                type: 'bar',
                name: 'Sessions',
                x: histogram,
                y: data.histogram.counts,
                marker: { color: '#6366f1' },
              },
            ]}
            layout={baseLayout(colors, 'Sessions', {
              xaxis: { title: { text: 'Daily return %' }, gridcolor: colors.grid },
              hovermode: 'closest',
            })}
          />
        </Section>
        <Section title="Distribution figures">
          <Table>
            <TableBody>
              {[
                ['Sessions', num(r.n, 0)],
                ['Mean / median', `${pct(r.mean, 3)} / ${pct(r.median, 3)}`],
                ['Standard deviation', pct(r.std, 3)],
                ['Skew / excess kurtosis', `${num(r.skew)} / ${num(r.excess_kurtosis)}`],
                ['Up / down sessions', `${pctOf(r.positive_pct)} / ${pctOf(r.negative_pct)}`],
                ['Worst session', `${pct(r.min)} on ${r.min_at}`],
                ['Best session', `${pct(r.max)} on ${r.max_at}`],
                [
                  '5th / 95th percentile',
                  `${pct(r.percentiles?.['5'])} / ${pct(r.percentiles?.['95'])}`,
                ],
                ['VaR 95% / CVaR 95%', `${pct(r.var_95)} / ${pct(r.cvar_95)}`],
                ['VaR 99% / CVaR 99%', `${pct(r.var_99)} / ${pct(r.cvar_99)}`],
              ].map(([k, value]) => (
                <TableRow key={k}>
                  <TableCell className="text-muted-foreground">{k}</TableCell>
                  <TableCell className="text-right tabular-nums">{value}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      </div>

      <Section title={`Volatility: ${v.window}-session rolling, annualised`}>
        <Chart
          height={260}
          data={[
            {
              type: 'scatter',
              mode: 'lines',
              name: 'Volatility %',
              x: data.series.dates,
              y: data.series.volatility.map((x) => (x === null ? null : x * 100)),
              line: { color: '#d97706', width: 1.2 },
            },
          ]}
          layout={baseLayout(colors, 'Volatility %')}
        />
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Stat label="Average over the period" value={pct(v.average)} />
          <Stat label="Parkinson (high-low)" value={pct(v.parkinson)} />
          <Stat label="Garman-Klass (OHLC)" value={pct(v.garman_klass)} />
          <Stat label="Rogers-Satchell (OHLC, drift)" value={pct(v.rogers_satchell)} />
        </div>
      </Section>

      <Section title="Returns by year and month">
        <div className="overflow-auto rounded-md border">
          <table className="w-full text-xs tabular-nums">
            <thead>
              <tr>
                <th className="p-1 text-left">Year</th>
                {MONTHS.map((m) => (
                  <th key={m} className="p-1 text-right">
                    {m}
                  </th>
                ))}
                <th className="p-1 text-right">Year</th>
              </tr>
            </thead>
            <tbody>
              {data.years.map((y) => (
                <tr key={y.year}>
                  <td className="p-1">
                    {y.year}
                    {y.partial ? ' (part)' : ''}
                  </td>
                  {(data.month_grid[String(y.year)] ?? Array(12).fill(null)).map((m, i) => (
                    <td key={MONTHS[i]} className="p-1 text-right" style={{ background: heat(m) }}>
                      {m === null ? '' : pct(m, 1)}
                    </td>
                  ))}
                  <td className="p-1 text-right font-medium" style={{ background: heat(y.return) }}>
                    {pct(y.return, 1)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Daily returns by weekday">
          <BucketTable rows={data.seasonality.weekday} title="Weekday" />
        </Section>
        <Section title="Monthly returns by calendar month">
          <BucketTable rows={data.seasonality.month} title="Month" />
        </Section>
      </div>

      <Section
        title={`Opening gaps of at least ${data.gaps.threshold_pct}% from the previous close`}
      >
        <p className="text-sm text-muted-foreground">
          Gap up on {pctOf(data.gaps.gap_up_pct_of_sessions)} and gap down on{' '}
          {pctOf(data.gaps.gap_down_pct_of_sessions)} of {data.gaps.sessions} sessions. Daily
          candles show whether a gap filled during the session, not when; use the Intraday Average
          tool for minute timing.
        </p>
        <div className="grid gap-2 md:grid-cols-2">
          <GapColumn side={data.gaps.up} title="Gap up" />
          <GapColumn side={data.gaps.down} title="Gap down" />
        </div>
      </Section>
    </div>
  )
}

interface Props {
  options: InstrumentOption[]
  period: Period
}

export function ProfileTab({ options, period }: Props) {
  const [picked, setPicked] = useState<string[]>(options[0] ? [options[0].key] : [])
  const [riskFree, setRiskFree] = useState('0')
  const [gap, setGap] = useState('0.25')
  const [request, setRequest] = useState<Parameters<typeof quantResearchApi.profile>[0] | null>(
    null
  )
  const query = useQuery({
    queryKey: ['quant-research', 'profile', request],
    queryFn: () => quantResearchApi.profile(request as NonNullable<typeof request>),
    enabled: request !== null,
    retry: false,
  })

  const run = () => {
    if (!picked[0]) return
    setRequest({
      ...parseKey(picked[0]),
      period,
      risk_free: Number(riskFree),
      gap_threshold: Number(gap),
    })
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-72">
          <InstrumentPicker
            label="Symbol"
            options={options}
            value={picked}
            onChange={setPicked}
            max={1}
          />
        </div>
        <NumberField
          id="qr-rf"
          label="Risk-free rate %"
          value={riskFree}
          onChange={setRiskFree}
          step="0.25"
        />
        <NumberField
          id="qr-gap"
          label="Gap threshold %"
          value={gap}
          onChange={setGap}
          step="0.05"
        />
        <Button onClick={run} disabled={!picked[0] || query.isFetching}>
          {query.isFetching ? 'Calculating' : 'Calculate'}
        </Button>
      </div>
      {query.isError && (
        <Notice>
          {errorSentence(query.error, 'The statistics could not be calculated. Try again.')}
        </Notice>
      )}
      {query.data && <Results data={query.data} />}
    </div>
  )
}
