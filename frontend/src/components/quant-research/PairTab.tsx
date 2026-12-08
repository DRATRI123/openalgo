import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { type Choice, type PairResult, type Period, quantResearchApi } from '@/api/quant-research'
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
  correlationWords,
  downloadCsv,
  downloadJson,
  errorSentence,
  labelOf,
  lagSentence,
  num,
  parseKey,
  pct,
  pctOf,
  reportCsv,
  significance,
  TIMEFRAME_UNIT,
} from '@/lib/quantResearch'
import {
  Chart,
  ChoiceSelect,
  type InstrumentOption,
  InstrumentPicker,
  Notice,
  NumberField,
  Section,
  Stat,
  useChartTheme,
} from './Controls'

const METHOD = [
  'Returns run between the bars both instruments have. Intraday returns never span two sessions, and intraday lags never pair two sessions.',
  "Regression is ordinary least squares of A's returns on B's: A = alpha + beta x B. Beta near 1.3 means A moved 1.3% for each 1% of B on average.",
  'A positive lag pairs B at t with A at t + lag (B first). Lead-lag correlation is an association in the past, not a cause and not a forecast.',
  'A breakdown is a stretch where the rolling correlation fell the chosen amount below its full-period correlation; it counts as recovered once it came back within half that amount.',
]
const RETURNS: Choice[] = [
  { value: 'simple', label: 'Simple returns' },
  { value: 'log', label: 'Log returns' },
]

function Results({ data }: { data: PairResult }) {
  const theme = useChartTheme()
  const colors = chartColors(theme.isDark, theme.isAnalyzer)
  const a = parseKey(data.a).symbol
  const b = parseKey(data.b).symbol
  const unit = TIMEFRAME_UNIT[String(data.meta.timeframe)] ?? 'bar'
  const rs = data.rolling.summary
  const reg = data.regression
  const best = [...data.lead_lag]
    .filter((row) => row.lag !== 0 && row.r !== null)
    .sort((x, y) => Math.abs(y.r ?? 0) - Math.abs(x.r ?? 0))[0]
  const pearson = data.correlation.pearson
  const span = [
    data.rolling.dates[0] ?? '',
    data.rolling.dates[data.rolling.dates.length - 1] ?? '',
  ]

  const exportCsv = () => {
    const rows = data.rolling.dates.map((d, i) => [
      d,
      data.rolling.values[i],
      data.rolling_beta.beta[data.rolling_beta.dates.indexOf(d)] ?? null,
    ])
    downloadCsv(
      reportCsv(data.meta, METHOD, ['Date', 'Rolling correlation', 'Rolling beta'], rows),
      `pair-${a}-${b}`
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          A is {labelOf(data.a)}, B is {labelOf(data.b)}. {data.observations} paired returns.
        </span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={exportCsv}>
            Export CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadJson({ method: METHOD, ...data }, `pair-${a}-${b}`)}
          >
            Export full report
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Stat
          label="Correlation (Pearson)"
          value={num(pearson.r, 3)}
          hint={`${correlationWords(pearson.r)}; 95% ${num(pearson.ci_low)} to ${num(pearson.ci_high)}`}
        />
        <Stat
          label="Spearman / Kendall"
          value={`${num(data.correlation.spearman.r)} / ${num(data.correlation.kendall.r)}`}
          hint="Rank methods, less moved by outliers"
        />
        <Stat
          label={`Rolling (${rs.window}) now`}
          value={num(rs.current, 3)}
          hint={`${rs.current_regime ?? '-'}; change over the window ${num(rs.change_over_window)}`}
        />
        <Stat
          label="Rolling range"
          value={`${num(rs.min)} to ${num(rs.max)}`}
          hint={`Average ${num(rs.mean)}, instability ${num(rs.instability)}`}
        />
        <Stat
          label="Beta of A on B"
          value={num(reg.beta, 3)}
          hint={`95% ${num(reg.beta_ci_low)} to ${num(reg.beta_ci_high)}, R-squared ${num(reg.r_squared)}`}
        />
      </div>

      <Section title={`Rolling ${rs.window}-${unit} correlation`}>
        <Chart
          height={300}
          data={[
            {
              type: 'scatter',
              mode: 'lines',
              name: 'Rolling correlation',
              x: data.rolling.dates,
              y: data.rolling.values,
              line: { color: '#2563eb', width: 1.3 },
            },
            {
              type: 'scatter',
              mode: 'lines',
              name: 'Full-period correlation',
              x: span,
              y: [data.breakdowns.baseline, data.breakdowns.baseline],
              line: { color: '#64748b', dash: 'dash', width: 1 },
            },
            {
              type: 'scatter',
              mode: 'lines',
              name: 'Breakdown line',
              x: span,
              y: [
                data.breakdowns.baseline - data.breakdowns.drop,
                data.breakdowns.baseline - data.breakdowns.drop,
              ],
              line: { color: '#dc2626', dash: 'dot', width: 1 },
            },
          ]}
          layout={baseLayout(colors, 'Correlation', {
            yaxis: { range: [-1, 1], gridcolor: colors.grid, title: { text: 'Correlation' } },
          })}
        />
        {rs.time_in_regime && (
          <p className="text-xs text-muted-foreground">
            Time in each band:{' '}
            {Object.entries(rs.time_in_regime)
              .map(([k, v]) => `${k} ${pctOf(v, 0)}`)
              .join(', ')}
            .
          </p>
        )}
      </Section>

      <Section title={`Correlation breakdowns (${data.breakdowns.episodes.length})`}>
        {data.breakdowns.episodes.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            The rolling correlation never fell {num(data.breakdowns.drop)} below its full-period
            value of {num(data.breakdowns.baseline)} for long enough to count.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>From</TableHead>
                <TableHead>To</TableHead>
                <TableHead className="text-right">Length</TableHead>
                <TableHead className="text-right">Lowest</TableHead>
                <TableHead className="text-right">{a} return</TableHead>
                <TableHead className="text-right">{b} return</TableHead>
                <TableHead>Recovered</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.breakdowns.episodes.map((e) => (
                <TableRow key={e.start}>
                  <TableCell>{e.start.slice(0, 16)}</TableCell>
                  <TableCell>{e.end.slice(0, 16)}</TableCell>
                  <TableCell className="text-right">{e.observations}</TableCell>
                  <TableCell className="text-right">{num(e.lowest)}</TableCell>
                  <TableCell className="text-right">{pct(e.return_a)}</TableCell>
                  <TableCell className="text-right">{pct(e.return_b)}</TableCell>
                  <TableCell>
                    {e.recovered ? `Yes, ${e.observations_to_recover} ${unit}s later` : 'Not yet'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Regression of A on B">
          <Chart
            height={320}
            data={[
              {
                type: 'scatter',
                mode: 'markers',
                name: 'Returns',
                x: data.scatter.b.map((v) => v * 100),
                y: data.scatter.a.map((v) => v * 100),
                marker: { size: 3, color: '#6366f1', opacity: 0.5 },
              },
              ...(reg.beta !== undefined && reg.alpha !== undefined
                ? [
                    (() => {
                      const xs = data.scatter.b.map((v) => v * 100)
                      const lo = Math.min(...xs)
                      const hi = Math.max(...xs)
                      return {
                        type: 'scatter' as const,
                        mode: 'lines' as const,
                        name: 'Fitted line',
                        x: [lo, hi],
                        y: [
                          reg.alpha * 100 + (reg.beta ?? 0) * lo,
                          reg.alpha * 100 + (reg.beta ?? 0) * hi,
                        ],
                        line: { color: '#dc2626', width: 2 },
                      }
                    })(),
                  ]
                : []),
            ]}
            layout={baseLayout(colors, `${a} return %`, {
              hovermode: 'closest',
              xaxis: { title: { text: `${b} return %` }, gridcolor: colors.grid },
            })}
          />
          <Table>
            <TableBody>
              {[
                [
                  'Beta',
                  `${num(reg.beta, 3)} (standard error ${num(reg.beta_se, 3)}, ${significance(reg.beta_p_value)})`,
                ],
                ['Alpha per bar', `${pct(reg.alpha, 4)} (t ${num(reg.alpha_t)})`],
                ['Alpha a year', pct(reg.alpha_annual)],
                ['R-squared', num(reg.r_squared, 3)],
                ['Residual volatility a year', pct(reg.residual_vol_annual)],
                [
                  'Rolling beta now / average / instability',
                  `${num(data.rolling_beta.summary.current)} / ${num(data.rolling_beta.summary.mean)} / ${num(data.rolling_beta.summary.instability)}`,
                ],
              ].map(([k, v]) => (
                <TableRow key={k}>
                  <TableCell className="text-muted-foreground">{k}</TableCell>
                  <TableCell className="text-right tabular-nums">{v}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
        <Section title="Rolling beta">
          <Chart
            height={320}
            data={[
              {
                type: 'scatter',
                mode: 'lines',
                name: 'Rolling beta',
                x: data.rolling_beta.dates,
                y: data.rolling_beta.beta,
                line: { color: '#d97706', width: 1.2 },
              },
            ]}
            layout={baseLayout(colors, 'Beta')}
          />
        </Section>
      </div>

      <Section title={`Lead-lag: does B move before A? (lags in ${unit}s)`}>
        <Chart
          height={280}
          data={[
            {
              type: 'bar',
              name: 'Correlation',
              x: data.lead_lag.map((r) => r.lag),
              y: data.lead_lag.map((r) => r.r),
              marker: {
                color: data.lead_lag.map((r) =>
                  r.r !== null && r.band !== null && Math.abs(r.r) > r.band ? '#2563eb' : '#94a3b8'
                ),
              },
            },
            {
              type: 'scatter',
              mode: 'lines',
              name: '95% noise band',
              x: data.lead_lag.map((r) => r.lag),
              y: data.lead_lag.map((r) => r.band),
              line: { color: '#dc2626', dash: 'dot', width: 1 },
            },
            {
              type: 'scatter',
              mode: 'lines',
              showlegend: false,
              x: data.lead_lag.map((r) => r.lag),
              y: data.lead_lag.map((r) => (r.band === null ? null : -r.band)),
              line: { color: '#dc2626', dash: 'dot', width: 1 },
            },
          ]}
          layout={baseLayout(colors, 'Correlation', {
            hovermode: 'closest',
            xaxis: { title: { text: 'Lag (positive: B first)' }, gridcolor: colors.grid, dtick: 1 },
          })}
        />
        <p className="text-sm text-muted-foreground">
          Bars outside the dotted band are larger than chance alone would usually give for that many
          pairs (blue).{' '}
          {best
            ? `The strongest non-zero lag is ${best.lag}: ${lagSentence(best.lag, b, a, unit)}, r ${num(best.r, 3)} from ${best.n} pairs.`
            : 'No lag could be measured.'}{' '}
          With many lags tested, one may cross the band by chance; look for a lag that also holds in
          other periods.
        </p>
      </Section>
    </div>
  )
}

interface Props {
  dailyOptions: InstrumentOption[]
  minuteOptions: InstrumentOption[]
  timeframes: Choice[]
  period: Period
  initial: [string, string] | null
}

export function PairTab({ dailyOptions, minuteOptions, timeframes, period, initial }: Props) {
  const [timeframe, setTimeframe] = useState('D')
  const options =
    timeframe === 'D' || timeframe === 'W' || timeframe === 'M' ? dailyOptions : minuteOptions
  const [first, setFirst] = useState<string[]>(
    initial ? [initial[0]] : dailyOptions[1] ? [dailyOptions[1].key] : []
  )
  const [second, setSecond] = useState<string[]>(
    initial ? [initial[1]] : dailyOptions[0] ? [dailyOptions[0].key] : []
  )
  const [kind, setKind] = useState('simple')
  const [window, setWindow] = useState('20')
  const [maxLag, setMaxLag] = useState('5')
  const [drop, setDrop] = useState('0.4')
  const [request, setRequest] = useState<Parameters<typeof quantResearchApi.pair>[0] | null>(null)
  const query = useQuery({
    queryKey: ['quant-research', 'pair', request],
    queryFn: () => quantResearchApi.pair(request as NonNullable<typeof request>),
    enabled: request !== null,
    retry: false,
  })
  const run = () => {
    if (!first[0] || !second[0]) return
    setRequest({
      a: parseKey(first[0]),
      b: parseKey(second[0]),
      period,
      timeframe,
      returns: kind,
      window: Number(window),
      max_lag: Number(maxLag),
      drop: Number(drop),
    })
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        <InstrumentPicker
          label="A (the one explained)"
          options={options}
          value={first}
          onChange={setFirst}
          max={1}
        />
        <InstrumentPicker
          label="B (the benchmark or possible leader)"
          options={options}
          value={second}
          onChange={setSecond}
          max={1}
        />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <ChoiceSelect
          label="Timeframe"
          value={timeframe}
          choices={timeframes}
          onChange={setTimeframe}
        />
        <ChoiceSelect label="Returns" value={kind} choices={RETURNS} onChange={setKind} />
        <NumberField id="qr-window" label="Rolling window" value={window} onChange={setWindow} />
        <NumberField id="qr-lag" label="Largest lag" value={maxLag} onChange={setMaxLag} />
        <NumberField
          id="qr-drop"
          label="Breakdown drop"
          value={drop}
          onChange={setDrop}
          step="0.05"
        />
        <Button onClick={run} disabled={!first[0] || !second[0] || query.isFetching}>
          {query.isFetching ? 'Calculating' : 'Calculate'}
        </Button>
      </div>
      {options.length === 0 && (
        <Notice>
          Historify holds no 1-minute history yet, which intraday timeframes are built from.
        </Notice>
      )}
      {query.isError && (
        <Notice>
          {errorSentence(query.error, 'The pair analysis could not be calculated. Try again.')}
        </Notice>
      )}
      {query.data && <Results data={query.data} />}
    </div>
  )
}
