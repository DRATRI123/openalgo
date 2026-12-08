import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import {
  type CompareRow,
  type Comparison,
  type Period,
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
  LINE_COLORS,
  labelOf,
  NORMALIZE_LABELS,
  type NormalizeMode,
  normalizeLine,
  num,
  parseKey,
  pct,
  pctOf,
  reportCsv,
  tone,
} from '@/lib/quantResearch'
import {
  Chart,
  ChoiceSelect,
  type InstrumentOption,
  InstrumentPicker,
  Notice,
  NumberField,
  Section,
  useChartTheme,
} from './Controls'

const METHOD = [
  'Lines start on the first session every instrument has, and are drawn only on sessions each instrument traded.',
  "Table figures use each instrument's own sessions in the period; beta, correlation and relative return use the sessions it shares with the benchmark.",
  'Relative strength is (1 + own return) / (1 + benchmark return) over the shared sessions; above 1 means it beat the benchmark.',
]
const COLUMNS: {
  key: keyof CompareRow
  label: string
  format: (v: number | null | undefined) => string
  colour?: boolean
}[] = [
  { key: 'last_close', label: 'Last close', format: (v) => num(v) },
  { key: 'period_return', label: 'Return', format: (v) => pct(v), colour: true },
  { key: 'cagr', label: 'CAGR', format: (v) => pct(v), colour: true },
  { key: 'volatility', label: 'Volatility', format: (v) => pct(v) },
  { key: 'max_drawdown', label: 'Max drawdown', format: (v) => pct(v) },
  { key: 'average_range_pct', label: 'Avg range', format: (v) => pctOf(v, 2) },
  { key: 'volatility_percentile', label: 'Vol percentile', format: (v) => pctOf(v, 0) },
  { key: 'sharpe', label: 'Sharpe', format: (v) => num(v) },
  { key: 'sortino', label: 'Sortino', format: (v) => num(v) },
  { key: 'beta', label: 'Beta', format: (v) => num(v) },
  { key: 'correlation', label: 'Correlation', format: (v) => num(v) },
  { key: 'relative_return', label: 'vs benchmark', format: (v) => pct(v), colour: true },
  { key: 'relative_strength', label: 'Rel. strength', format: (v) => num(v, 3) },
]
const MODES = Object.entries(NORMALIZE_LABELS).map(([value, label]) => ({ value, label }))

function numeric(row: CompareRow, key: keyof CompareRow): number | null {
  const value = row[key]
  return typeof value === 'number' ? value : null
}

function Results({ data, mode }: { data: Comparison; mode: NormalizeMode }) {
  const theme = useChartTheme()
  const colors = chartColors(theme.isDark, theme.isAnalyzer)
  const [sortBy, setSortBy] = useState<keyof CompareRow>('period_return')
  const keys = Object.keys(data.chart.lines)
  const rows = [...data.rows].sort(
    (a, b) => (numeric(b, sortBy) ?? -Infinity) - (numeric(a, sortBy) ?? -Infinity)
  )

  const exportCsv = () => {
    const header = [
      'Symbol',
      'Exchange',
      'First',
      'Last',
      'Sessions',
      ...COLUMNS.map((c) => c.label),
    ]
    const body = rows.map((r) => [
      r.symbol,
      r.exchange,
      r.first,
      r.last,
      r.sessions,
      ...COLUMNS.map((c) => numeric(r, c.key)),
    ])
    downloadCsv(reportCsv(data.meta, METHOD, header, body), 'comparison')
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          Lines start on {data.chart.start}, the first session all {keys.length} share.
          {data.benchmark && ` Benchmark: ${labelOf(data.benchmark)}.`}
        </span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={exportCsv}>
            Export CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadJson({ method: METHOD, ...data }, 'comparison')}
          >
            Export full report
          </Button>
        </div>
      </div>
      <Section title={NORMALIZE_LABELS[mode]}>
        <Chart
          height={380}
          data={keys.map((key, i) => ({
            type: 'scatter',
            mode: 'lines',
            name: labelOf(key),
            x: data.chart.lines[key].dates,
            y: normalizeLine(data.chart.lines[key].close, mode, data.chart.lines[key].volatility),
            line: { color: LINE_COLORS[i % LINE_COLORS.length], width: 1.5 },
          }))}
          layout={baseLayout(colors, NORMALIZE_LABELS[mode])}
        />
      </Section>
      <Section title="Drawdown from each one's running peak">
        <Chart
          height={260}
          data={keys.map((key, i) => ({
            type: 'scatter',
            mode: 'lines',
            name: labelOf(key),
            x: data.chart.lines[key].dates,
            y: data.drawdowns[key].map((d) => d * 100),
            line: { color: LINE_COLORS[i % LINE_COLORS.length], width: 1 },
          }))}
          layout={baseLayout(colors, 'Drawdown %')}
        />
      </Section>
      <Section title="Comparison table (click a column to rank by it)">
        <div className="overflow-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Instrument</TableHead>
                {COLUMNS.map((c) => (
                  <TableHead key={c.key} className="text-right">
                    <button
                      type="button"
                      className={sortBy === c.key ? 'font-semibold underline' : ''}
                      onClick={() => setSortBy(c.key)}
                    >
                      {c.label}
                    </button>
                  </TableHead>
                ))}
                <TableHead className="text-right">Coverage</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.key}>
                  <TableCell className="font-medium">{labelOf(r.key)}</TableCell>
                  {COLUMNS.map((c) => (
                    <TableCell
                      key={c.key}
                      className={`text-right tabular-nums ${c.colour ? tone(numeric(r, c.key)) : ''}`}
                    >
                      {c.format(numeric(r, c.key))}
                    </TableCell>
                  ))}
                  <TableCell className="text-right text-xs text-muted-foreground">
                    {r.sessions} sessions, {r.first} to {r.last}
                    {r.benchmark_sessions !== undefined &&
                      `; ${r.benchmark_sessions} shared with the benchmark`}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <p className="text-xs text-muted-foreground">
          Sharpe and Sortino assume the risk-free rate entered (
          {pct(Number(data.meta.risk_free ?? 0))}). A volatility percentile of 90 means the last 20
          sessions were more volatile than 90% of the 20-session stretches in the period.
        </p>
      </Section>
    </div>
  )
}

interface Props {
  options: InstrumentOption[]
  period: Period
}

export function CompareTab({ options, period }: Props) {
  const [picked, setPicked] = useState<string[]>(() => options.slice(0, 3).map((o) => o.key))
  const [benchmark, setBenchmark] = useState<string[]>(options[0] ? [options[0].key] : [])
  const [riskFree, setRiskFree] = useState('0')
  const [mode, setMode] = useState<NormalizeMode>('rebased')
  const [request, setRequest] = useState<Parameters<typeof quantResearchApi.compare>[0] | null>(
    null
  )
  const query = useQuery({
    queryKey: ['quant-research', 'compare', request],
    queryFn: () => quantResearchApi.compare(request as NonNullable<typeof request>),
    enabled: request !== null,
    retry: false,
  })

  const run = () =>
    setRequest({
      instruments: picked.map(parseKey),
      benchmark: benchmark[0] ? parseKey(benchmark[0]) : null,
      period,
      risk_free: Number(riskFree),
    })

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
        <InstrumentPicker
          label="Symbols to compare (2 to 20)"
          options={options}
          value={picked}
          onChange={setPicked}
          max={20}
        />
        <InstrumentPicker
          label="Benchmark"
          options={options}
          value={benchmark}
          onChange={setBenchmark}
          max={1}
        />
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <ChoiceSelect
          label="Chart in"
          value={mode}
          choices={MODES}
          onChange={(v) => setMode(v as NormalizeMode)}
          width="w-60"
        />
        <NumberField
          id="qr-cmp-rf"
          label="Risk-free rate %"
          value={riskFree}
          onChange={setRiskFree}
          step="0.25"
        />
        <Button onClick={run} disabled={picked.length < 2 || query.isFetching}>
          {query.isFetching ? 'Calculating' : 'Calculate'}
        </Button>
      </div>
      {query.isError && (
        <Notice>
          {errorSentence(query.error, 'The comparison could not be calculated. Try again.')}
        </Notice>
      )}
      {query.data && <Results data={query.data} mode={mode} />}
    </div>
  )
}
