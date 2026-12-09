import { type UseQueryResult, useQuery } from '@tanstack/react-query'
import type * as PlotlyTypes from 'plotly.js'
import type { ReactNode } from 'react'
import type { Num } from '@/api/quant-research'
import { quantResearchApi } from '@/api/quant-research'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  baseLayout,
  type Cell,
  chartColors,
  downloadCsv,
  downloadJson,
  errorSentence,
  num,
  reportCsv,
  tone,
} from '@/lib/quantResearch'
import { Chart, Notice, useChartTheme } from '../Controls'
import type {
  Histogram,
  Line,
  Proportion,
  SectionBase,
  StudyFilters,
  Summary,
  TestRow,
} from './types'

/** One section's data for the shared filters, fetched only while the section is open. */
export function useSection<T extends SectionBase>(
  name: string,
  filters: StudyFilters | null
): UseQueryResult<T> {
  return useQuery({
    queryKey: ['quant-research', 'section', name, filters],
    queryFn: () => quantResearchApi.section<T>(name, filters),
    enabled: filters !== null,
    staleTime: 5 * 60_000,
    retry: false,
  })
}

/** A value in percent with its sign: 1.234 is "+1.23%". */
export function signedPct(value: Num | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-'
  const sign = value > 0 ? '+' : value < 0 ? '-' : ''
  return `${sign}${num(Math.abs(value), digits)}%`
}

/** A fraction as a percentage with its sign: 0.0123 is "+1.23%". */
export function fracSigned(value: Num | undefined, digits = 2): string {
  return signedPct(value === null || value === undefined ? value : value * 100, digits)
}

/** A fraction as a plain percentage: 0.153 is "15.30%". */
export function fracPct(value: Num | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-'
  return `${num(value * 100, digits)}%`
}

export function pValue(value: Num | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-'
  return value < 0.0001 ? '< 0.0001' : value.toFixed(4)
}

export function propText(p: Proportion | undefined): string {
  if (!p || p.pct === null || p.n === 0) return '-'
  return `${num(p.pct, 1)}%`
}

export function PropCell({ p }: { p: Proportion | undefined }) {
  if (!p || p.pct === null || p.n === 0) return <span>-</span>
  return (
    <span className="tabular-nums">
      {num(p.pct, 1)}%
      <span className="ml-1 text-[11px] text-muted-foreground">
        {num(p.ci_low, 1)} to {num(p.ci_high, 1)}, n={p.n}
      </span>
    </span>
  )
}

export function Panel({
  title,
  note,
  actions,
  children,
  className = '',
}: {
  title: string
  note?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <Card className={`gap-2 py-3 ${className}`}>
      <CardHeader className="px-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-sm">{title}</CardTitle>
            {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
          </div>
          {actions}
        </div>
      </CardHeader>
      <CardContent className="px-4">{children}</CardContent>
    </Card>
  )
}

export function Kpi({
  label,
  value,
  hint,
  signed,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  signed?: Num
}) {
  return (
    <div className="rounded-md border bg-card px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={`text-base font-semibold tabular-nums ${tone(signed ?? null)}`}>{value}</div>
      {hint && <div className="text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  )
}

export function KpiGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
      {children}
    </div>
  )
}

export function DataTable({
  header,
  rows,
  dense = true,
}: {
  header: string[]
  rows: ReactNode[][]
  dense?: boolean
}) {
  const pad = dense ? 'px-2 py-1' : 'px-3 py-2'
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            {header.map((h) => (
              <th key={h} className={`${pad} font-medium whitespace-nowrap`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-b last:border-0 hover:bg-muted/40">
              {row.map((cell, j) => (
                <td key={j} className={`${pad} tabular-nums whitespace-nowrap`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export const SUMMARY_HEADER = [
  'Measure',
  'n',
  'Mean',
  'Median',
  'Std dev',
  'Min',
  'P5',
  'P25',
  'P75',
  'P95',
  'Max',
  'Skew',
  'Excess kurt.',
]

export function summaryCells(label: string, s: Summary | null | undefined, digits = 3): Cell[] {
  if (!s || s.n === 0) return [label, 0, ...Array(11).fill(null)]
  const p = s.percentiles ?? {}
  return [
    label,
    s.n,
    s.mean ?? null,
    s.median ?? null,
    s.std ?? null,
    s.min ?? null,
    p['5'] ?? null,
    p['25'] ?? null,
    p['75'] ?? null,
    p['95'] ?? null,
    s.max ?? null,
    s.skew ?? null,
    s.excess_kurtosis ?? null,
  ].map((v, i) => (i < 2 || typeof v !== 'number' ? v : Number(v.toFixed(digits))))
}

export function SummaryTable({
  rows,
  digits = 3,
}: {
  rows: { label: string; summary: Summary | null | undefined }[]
  digits?: number
}) {
  return (
    <DataTable
      header={SUMMARY_HEADER}
      rows={rows.map((r) =>
        summaryCells(r.label, r.summary, digits).map((cell, i) =>
          i >= 2 && typeof cell === 'number' ? num(cell, digits) : (cell ?? '-')
        )
      )}
    />
  )
}

export function TestTable({ tests }: { tests: TestRow[] }) {
  return (
    <DataTable
      header={['Test', 'Statistic', 'p-value', 'Null hypothesis', 'At 5%']}
      rows={tests.map((t) => [
        t.name,
        num(t.statistic, 4),
        pValue(t.p_value),
        <span key="null" className="whitespace-normal text-muted-foreground">
          {t.null}
        </span>,
        verdict(t.p_value),
      ])}
    />
  )
}

export function verdict(p: Num | undefined): ReactNode {
  if (p === null || p === undefined) return '-'
  return p < 0.05 ? (
    <span className="font-medium text-amber-600 dark:text-amber-400">Rejected</span>
  ) : (
    <span className="text-muted-foreground">Not rejected</span>
  )
}

export function usePlotLayout() {
  const { isDark, isAnalyzer } = useChartTheme()
  const colors = chartColors(isDark, isAnalyzer)
  return (yTitle: string, extra: Partial<PlotlyTypes.Layout> = {}) =>
    baseLayout(colors, yTitle, { margin: { l: 56, r: 16, t: 8, b: 36 }, ...extra })
}

export function lineTrace(
  data: Line | undefined,
  name: string,
  color: string,
  extra: Partial<PlotlyTypes.PlotData> = {}
): Partial<PlotlyTypes.PlotData> {
  return {
    type: 'scatter',
    mode: 'lines',
    name,
    x: data?.x ?? [],
    y: data?.y ?? [],
    line: { color, width: 1.4 },
    ...extra,
  }
}

export function histogramTraces(
  hist: Histogram,
  name: string,
  color = '#2563eb'
): Partial<PlotlyTypes.PlotData>[] {
  const traces: Partial<PlotlyTypes.PlotData>[] = [
    {
      type: 'bar',
      name,
      x: hist.centers,
      y: hist.counts,
      width: hist.width ?? undefined,
      marker: { color, opacity: 0.55 },
    },
  ]
  if (hist.normal)
    traces.push({
      type: 'scatter',
      mode: 'lines',
      name: 'Fitted normal',
      x: hist.centers,
      y: hist.normal,
      line: { color: '#dc2626', width: 1.5, dash: 'dash' },
    })
  if (hist.student_t)
    traces.push({
      type: 'scatter',
      mode: 'lines',
      name: 'Fitted Student-t',
      x: hist.centers,
      y: hist.student_t,
      line: { color: '#16a34a', width: 1.5 },
    })
  return traces
}

export function HistogramChart({
  hist,
  name,
  xTitle,
  height = 260,
}: {
  hist: Histogram
  name: string
  xTitle: string
  height?: number
}) {
  const layout = usePlotLayout()
  return (
    <Chart
      data={histogramTraces(hist, name)}
      layout={layout('Count', {
        xaxis: { title: { text: xTitle } },
        bargap: 0.02,
        hovermode: 'closest',
      })}
      height={height}
    />
  )
}

/** Loading, refusal and the footer every section shares around its own content. */
export function SectionState<T extends SectionBase>({
  query,
  name,
  children,
  csv,
}: {
  query: UseQueryResult<T>
  name: string
  children: (data: T) => ReactNode
  csv?: (data: T) => { header: string[]; rows: Cell[][]; method: string[] }
}) {
  if (query.isLoading) return <p className="p-4 text-sm text-muted-foreground">Calculating</p>
  if (query.isError)
    return (
      <Notice>
        {errorSentence(query.error, 'This section could not be calculated. Try again.')}
      </Notice>
    )
  if (!query.data) return null
  const data = query.data
  const meta = data.meta
  const filename = `${meta.symbol}-${name}-${meta.timeframe}-${meta.start}-${meta.end}`
  const removed = Object.entries(data.quality ?? {})
  return (
    <div className="space-y-3">
      {children(data)}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-[11px] text-muted-foreground">
        <span>
          {meta.symbol} ({meta.exchange}), {meta.timeframe_label}, {meta.preset_label} ({meta.start}{' '}
          to {meta.end}), {meta.candles.toLocaleString('en-IN')} candles from {meta.source}
          {removed.length > 0 &&
            `. Removed before calculating: ${removed.map(([k, v]) => `${v} ${k.replace(/_/g, ' ')}`).join(', ')}`}
          .
        </span>
        <span className="flex gap-1">
          {csv && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => {
                const table = csv(data)
                downloadCsv(reportCsv(meta, table.method, table.header, table.rows), filename)
              }}
            >
              CSV
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => downloadJson(data, filename)}
          >
            JSON
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => window.print()}
          >
            Print or PDF
          </Button>
        </span>
      </div>
    </div>
  )
}
