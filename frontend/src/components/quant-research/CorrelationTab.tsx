import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import {
  type Choice,
  type CorrelationResult,
  type PairCell,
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
  correlationColor,
  correlationWords,
  downloadCsv,
  downloadJson,
  errorSentence,
  num,
  parseKey,
  reportCsv,
  significance,
} from '@/lib/quantResearch'
import { ChoiceSelect, type InstrumentOption, InstrumentPicker, Notice, Section } from './Controls'

const METHOD = [
  'Correlations are of returns, never of price levels.',
  'Each pair uses the sessions both instruments have; returns run between those shared sessions, so a missing day is never a zero return.',
  'n is the number of paired returns. The 95% interval uses the Fisher transform. Adjusted p-values control the false discovery rate across every pair in the matrix (Benjamini-Hochberg).',
]
const METHODS: Choice[] = [
  { value: 'pearson', label: 'Pearson' },
  { value: 'spearman', label: 'Spearman (rank)' },
  { value: 'kendall', label: 'Kendall (rank)' },
]
const RETURNS: Choice[] = [
  { value: 'simple', label: 'Simple returns' },
  { value: 'log', label: 'Log returns' },
]
const ORDERS: Choice[] = [
  { value: 'picked', label: 'As picked' },
  { value: 'average', label: 'Highest average first' },
  { value: 'name', label: 'By name' },
]

function orderOf(result: CorrelationResult, order: string): number[] {
  const m = result.matrix
  const idx = m.labels.map((_, i) => i)
  if (order === 'name') return idx.sort((a, b) => m.labels[a].localeCompare(m.labels[b]))
  if (order === 'average') {
    const avg = (i: number) => {
      const vals = m.r[i].filter((v, j) => j !== i && v !== null) as number[]
      return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : -Infinity
    }
    return idx.sort((a, b) => avg(b) - avg(a))
  }
  return idx
}

function PairList({
  title,
  cells,
  onInspect,
}: {
  title: string
  cells: PairCell[]
  onInspect: (a: string, b: string) => void
}) {
  return (
    <Section title={title}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Pair</TableHead>
            <TableHead className="text-right">r</TableHead>
            <TableHead className="text-right">n</TableHead>
            <TableHead className="text-right">Adjusted p</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {cells.map((c) => (
            <TableRow
              key={`${c.a}-${c.b}`}
              className="cursor-pointer"
              onClick={() => onInspect(c.a, c.b)}
            >
              <TableCell>
                {parseKey(c.a).symbol} / {parseKey(c.b).symbol}
              </TableCell>
              <TableCell className="text-right tabular-nums">{num(c.r)}</TableCell>
              <TableCell className="text-right tabular-nums">{c.n}</TableCell>
              <TableCell className="text-right tabular-nums">
                {significance(c.p_adjusted)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  )
}

function Results({
  data,
  onPair,
}: {
  data: CorrelationResult
  onPair: (a: string, b: string) => void
}) {
  const [order, setOrder] = useState('picked')
  const [selected, setSelected] = useState<[number, number] | null>(null)
  const m = data.matrix
  const idx = useMemo(() => orderOf(data, order), [data, order])
  const inspect = (a: string, b: string) => setSelected([m.labels.indexOf(a), m.labels.indexOf(b)])

  const exportCsv = () => {
    const header = ['Symbol A', 'Symbol B', 'r', 'n', 'p', 'Adjusted p', 'CI low', 'CI high']
    const rows = []
    for (let i = 0; i < m.labels.length; i++)
      for (let j = i + 1; j < m.labels.length; j++)
        rows.push([
          m.labels[i],
          m.labels[j],
          m.r[i][j],
          m.n[i][j],
          m.p_value[i][j],
          m.p_adjusted[i][j],
          m.ci_low[i][j],
          m.ci_high[i][j],
        ])
    downloadCsv(reportCsv(data.meta, METHOD, header, rows), 'correlation-matrix')
  }

  const cell = selected
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <ChoiceSelect
          label="Order"
          value={order}
          choices={ORDERS}
          onChange={setOrder}
          width="w-48"
        />
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={exportCsv}>
            Export CSV
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => downloadJson({ method: METHOD, ...data }, 'correlation-matrix')}
          >
            Export full report
          </Button>
        </div>
      </div>
      <div className="overflow-auto rounded-md border">
        <table className="text-xs tabular-nums">
          <thead>
            <tr>
              <th className="sticky left-0 bg-background p-1" />
              {idx.map((j) => (
                <th key={m.labels[j]} className="p-1 font-medium [writing-mode:vertical-rl]">
                  {parseKey(m.labels[j]).symbol}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {idx.map((i) => (
              <tr key={m.labels[i]}>
                <th className="sticky left-0 bg-background p-1 text-left font-medium">
                  {parseKey(m.labels[i]).symbol}
                </th>
                {idx.map((j) => (
                  <td key={m.labels[j]} className="p-0">
                    <button
                      type="button"
                      className="h-9 w-12 border border-background text-center"
                      style={{ background: i === j ? 'transparent' : correlationColor(m.r[i][j]) }}
                      title={i === j ? '' : `r ${num(m.r[i][j])}, n ${m.n[i][j]}`}
                      disabled={i === j}
                      onClick={() => setSelected([i, j])}
                    >
                      {i === j ? '' : num(m.r[i][j])}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Blue is positive, red negative; the deeper the colour, the stronger. Click a cell for its
        sample size and tests.
      </p>
      {cell && (
        <div className="space-y-2 rounded-md border p-4 text-sm">
          <div className="font-medium">
            {parseKey(m.labels[cell[0]]).symbol} and {parseKey(m.labels[cell[1]]).symbol}: r ={' '}
            {num(m.r[cell[0]][cell[1]], 3)}, a {correlationWords(m.r[cell[0]][cell[1]])}
          </div>
          <div>
            From {m.n[cell[0]][cell[1]]} paired returns. 95% interval{' '}
            {num(m.ci_low[cell[0]][cell[1]], 3)} to {num(m.ci_high[cell[0]][cell[1]], 3)};{' '}
            {significance(m.p_value[cell[0]][cell[1]])}, adjusted for the{' '}
            {(m.labels.length * (m.labels.length - 1)) / 2} pairs tested:{' '}
            {significance(m.p_adjusted[cell[0]][cell[1]])}.
          </div>
          {m.n[cell[0]][cell[1]] < 60 && (
            <div className="text-amber-600">
              Fewer than 60 pairs: treat this correlation as rough.
            </div>
          )}
          <Button size="sm" onClick={() => onPair(m.labels[cell[0]], m.labels[cell[1]])}>
            Open in pair analysis
          </Button>
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-3">
        <PairList title="Strongest positive" cells={data.strongest} onInspect={inspect} />
        <PairList title="Most negative" cells={data.weakest} onInspect={inspect} />
        <PairList title="Closest to zero" cells={data.near_zero} onInspect={inspect} />
      </div>
    </div>
  )
}

interface Props {
  dailyOptions: InstrumentOption[]
  minuteOptions: InstrumentOption[]
  timeframes: Choice[]
  period: Period
  onPair: (a: string, b: string) => void
}

export function CorrelationTab({ dailyOptions, minuteOptions, timeframes, period, onPair }: Props) {
  const [timeframe, setTimeframe] = useState('D')
  const options = ['D', 'W', 'M'].includes(timeframe) ? dailyOptions : minuteOptions
  const [picked, setPicked] = useState<string[]>(() => dailyOptions.slice(0, 5).map((o) => o.key))
  const [method, setMethod] = useState('pearson')
  const [kind, setKind] = useState('simple')
  const [request, setRequest] = useState<Parameters<typeof quantResearchApi.correlation>[0] | null>(
    null
  )
  const query = useQuery({
    queryKey: ['quant-research', 'correlation', request],
    queryFn: () => quantResearchApi.correlation(request as NonNullable<typeof request>),
    enabled: request !== null,
    retry: false,
  })
  const run = () =>
    setRequest({ instruments: picked.map(parseKey), period, timeframe, method, returns: kind })

  return (
    <div className="space-y-4">
      <InstrumentPicker
        label="Symbols (2 to 50; 10 on intraday timeframes)"
        options={options}
        value={picked}
        onChange={setPicked}
        max={50}
      />
      <div className="flex flex-wrap items-end gap-3">
        <ChoiceSelect
          label="Timeframe"
          value={timeframe}
          choices={timeframes}
          onChange={setTimeframe}
        />
        <ChoiceSelect
          label="Method"
          value={method}
          choices={METHODS}
          onChange={setMethod}
          width="w-44"
        />
        <ChoiceSelect label="Returns" value={kind} choices={RETURNS} onChange={setKind} />
        <Button onClick={run} disabled={picked.length < 2 || query.isFetching}>
          {query.isFetching ? 'Calculating' : 'Calculate'}
        </Button>
      </div>
      {query.isError && (
        <Notice>
          {errorSentence(query.error, 'The correlation matrix could not be calculated. Try again.')}
        </Notice>
      )}
      {query.data && <Results data={query.data} onPair={onPair} />}
    </div>
  )
}
