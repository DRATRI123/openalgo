import { isAxiosError } from 'axios'
import type * as PlotlyTypes from 'plotly.js'
import type { InstrumentRef, Meta, Num } from '@/api/quant-research'
import { UnreadableReply } from '@/api/quant-research'

export type Cell = string | number | null | undefined

export const LINE_COLORS = [
  '#2563eb',
  '#dc2626',
  '#16a34a',
  '#d97706',
  '#7c3aed',
  '#0891b2',
  '#db2777',
  '#65a30d',
  '#ea580c',
  '#475569',
]

export function keyOf(item: InstrumentRef): string {
  return `${item.symbol}:${item.exchange}`
}

export function parseKey(key: string): InstrumentRef {
  const at = key.lastIndexOf(':')
  return { symbol: key.slice(0, at), exchange: key.slice(at + 1) }
}

/** "NIFTY (NSE_INDEX)" for a key "NIFTY:NSE_INDEX". */
export function labelOf(key: string): string {
  const { symbol, exchange } = parseKey(key)
  return `${symbol} (${exchange})`
}

export function num(value: Num | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-'
  return value.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

/** A fraction as a signed percentage: 0.0123 is "+1.23%". */
export function pct(value: Num | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-'
  const scaled = value * 100
  const sign = scaled > 0 ? '+' : scaled < 0 ? '-' : ''
  return `${sign}${num(Math.abs(scaled), digits)}%`
}

/** A value already in percent: 12.5 is "12.5%". */
export function pctOf(value: Num | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '-'
  return `${num(value, digits)}%`
}

export function tone(value: Num | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) return ''
  return value > 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'
}

export type NormalizeMode = 'rebased' | 'percent' | 'zscore' | 'vol_adjusted'

export const NORMALIZE_LABELS: Record<NormalizeMode, string> = {
  rebased: 'Start = 100',
  percent: '% from start',
  zscore: 'Z-score of price',
  vol_adjusted: 'Return per unit of volatility',
}

/** One instrument's closes in a unit every instrument shares. */
export function normalizeLine(close: number[], mode: NormalizeMode, volatility: Num): Num[] {
  if (close.length === 0) return []
  const first = close[0]
  if (mode === 'rebased') return close.map((c) => (c / first) * 100)
  if (mode === 'percent') return close.map((c) => (c / first - 1) * 100)
  if (mode === 'vol_adjusted') {
    if (!volatility) return close.map(() => null)
    return close.map((c) => (c / first - 1) / volatility)
  }
  const mean = close.reduce((sum, c) => sum + c, 0) / close.length
  const variance = close.reduce((sum, c) => sum + (c - mean) ** 2, 0) / (close.length - 1 || 1)
  const std = Math.sqrt(variance)
  return close.map((c) => (std > 0 ? (c - mean) / std : null))
}

/** Blue for positive, red for negative, stronger for a larger correlation. */
export function correlationColor(r: Num): string {
  if (r === null || !Number.isFinite(r)) return 'transparent'
  const strength = Math.min(Math.abs(r), 1)
  const hue = r >= 0 ? 217 : 0
  return `hsla(${hue}, 80%, 50%, ${(0.08 + strength * 0.72).toFixed(3)})`
}

export function correlationWords(r: Num): string {
  if (r === null || !Number.isFinite(r)) return 'not measurable'
  const size = Math.abs(r)
  const strength = size >= 0.7 ? 'strong' : size >= 0.3 ? 'moderate' : 'weak or no'
  if (size < 0.3) return 'weak or no relationship'
  return `${strength} ${r > 0 ? 'positive' : 'negative'} relationship`
}

export function significance(p: Num | undefined): string {
  if (p === null || p === undefined) return '-'
  if (p < 0.001) return 'p < 0.001'
  return `p = ${p.toFixed(3)}`
}

/** What a lead-lag row says, in words. */
export function lagSentence(lag: number, leader: string, follower: string, unit: string): string {
  if (lag === 0) return `${leader} and ${follower} in the same ${unit}`
  if (lag > 0) return `${leader} first, ${follower} ${lag} ${unit}${lag > 1 ? 's' : ''} later`
  const steps = -lag
  return `${follower} first, ${leader} ${steps} ${unit}${steps > 1 ? 's' : ''} later`
}

export const TIMEFRAME_UNIT: Record<string, string> = {
  D: 'session',
  W: 'week',
  M: 'month',
  '1m': 'minute',
  '2m': '2-minute bar',
  '3m': '3-minute bar',
  '5m': '5-minute bar',
  '10m': '10-minute bar',
  '15m': '15-minute bar',
  '30m': '30-minute bar',
  '1h': 'hour bar',
  '2h': '2-hour bar',
  '4h': '4-hour bar',
}

function csvCell(value: Cell): string {
  if (value === null || value === undefined) return ''
  const text = String(value)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * A CSV report: the settings and method lines first, a blank line, then the
 * table, so every export says what it was calculated from.
 */
export function reportCsv(meta: Meta, method: string[], header: string[], rows: Cell[][]): string {
  const lines: Cell[][] = [
    ['Source', meta.source],
    ['Period', `${meta.preset_label} (${meta.start} to ${meta.end})`],
  ]
  for (const [key, value] of Object.entries(meta)) {
    if (['source', 'start', 'end', 'preset', 'preset_label'].includes(key)) continue
    lines.push([key, typeof value === 'object' ? JSON.stringify(value) : (value as Cell)])
  }
  for (const line of method) lines.push(['Method', line])
  lines.push([])
  lines.push(header)
  lines.push(...rows)
  return lines.map((row) => row.map(csvCell).join(',')).join('\n')
}

export function download(content: BlobPart, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

export function downloadCsv(csv: string, filename: string): void {
  download(csv, `${filename}.csv`, 'text/csv;charset=utf-8')
}

export function downloadJson(payload: unknown, filename: string): void {
  download(JSON.stringify(payload, null, 2), `${filename}.json`, 'application/json')
}

export function errorSentence(error: unknown, fallback: string): string {
  if (error instanceof UnreadableReply) return error.message
  if (isAxiosError(error) && !error.response)
    return 'OpenAlgo did not answer. Check that it is still running, then refresh this page.'
  const data = (error as { response?: { data?: unknown } })?.response?.data
  const message = (data as { message?: unknown } | undefined)?.message
  return typeof message === 'string' && message.trim() ? message.trim() : fallback
}

export interface ChartColors {
  text: string
  grid: string
}

export function chartColors(isDark: boolean, isAnalyzer: boolean): ChartColors {
  return {
    text: isDark ? '#e0e0e0' : '#333333',
    grid: isDark
      ? isAnalyzer
        ? 'rgba(180,160,255,0.1)'
        : 'rgba(255,255,255,0.1)'
      : 'rgba(0,0,0,0.08)',
  }
}

export function baseLayout(
  colors: ChartColors,
  yTitle: string,
  extra: Partial<PlotlyTypes.Layout> = {}
): Partial<PlotlyTypes.Layout> {
  return {
    paper_bgcolor: 'rgba(0,0,0,0)',
    plot_bgcolor: 'rgba(0,0,0,0)',
    font: { color: colors.text, family: 'system-ui, sans-serif', size: 11 },
    hovermode: 'x unified',
    margin: { l: 60, r: 20, t: 10, b: 40 },
    legend: { orientation: 'h', y: -0.18 },
    xaxis: { gridcolor: colors.grid, showspikes: true, spikemode: 'across', spikethickness: 1 },
    yaxis: { title: { text: yTitle }, gridcolor: colors.grid, zerolinecolor: colors.grid },
    ...extra,
  }
}

export const PLOT_CONFIG: Partial<PlotlyTypes.Config> = {
  displaylogo: false,
  responsive: true,
  toImageButtonOptions: { format: 'png', filename: 'quant-research' },
}
