import type * as PlotlyTypes from 'plotly.js'
import { useMemo } from 'react'
import type { AnalysisData, Series } from '@/api/intraday-average'
import { type ChartUnit, candlesInUnit, inUnit, PERIOD_COLORS } from '@/lib/intradayAverage'
import Plot from '@/lib/Plot2D'

const OVERLAY_COLORS = ['#0ea5e9', '#a855f7', '#14b8a6', '#f97316', '#84cc16', '#e11d48']

export interface ChartLines {
  average: boolean
  median: boolean
  band: boolean
  range: boolean
  session: boolean
  overlays: boolean
}

export interface Overlay {
  date: string
  points: Series
  percent: Series
}

interface Props {
  data: AnalysisData
  unit: ChartUnit
  lines: ChartLines
  candles: boolean
  overlays: Overlay[]
  isDark: boolean
  isAnalyzer: boolean
}

const UNIT_TITLE: Record<ChartUnit, string> = {
  points: 'Points from 09:15 open',
  percent: '% from 09:15 open',
  price: 'Price',
}

function line(
  name: string,
  x: string[],
  y: Series,
  style: Partial<PlotlyTypes.ScatterLine>,
  extra: Partial<PlotlyTypes.PlotData> = {}
): Partial<PlotlyTypes.PlotData> {
  return {
    type: 'scatter',
    mode: 'lines',
    name,
    x,
    y,
    line: { width: 1.5, ...style },
    connectgaps: false,
    ...extra,
  }
}

function periodTraces(
  data: AnalysisData,
  unit: ChartUnit,
  lines: ChartLines,
  anchor: number | null
): Partial<PlotlyTypes.PlotData>[] {
  const x = data.labels
  const traces: Partial<PlotlyTypes.PlotData>[] = []
  data.periods.forEach((period, k) => {
    if (!period.points || !period.percent) return
    const color = PERIOD_COLORS[k % PERIOD_COLORS.length]
    const series = (key: 'mean' | 'median' | 'p25' | 'p75' | 'min' | 'max') =>
      inUnit(period.points?.[key], period.percent?.[key], unit, anchor)
    const noAnchor = unit === 'price' && anchor === null
    const suffix = data.periods.length > 1 ? ` (${period.label})` : ''

    if (k === 0 && lines.band && !noAnchor) {
      traces.push(
        line(
          'P75',
          x,
          series('p75'),
          { width: 0, color },
          { showlegend: false, hoverinfo: 'skip' }
        ),
        line(
          'P25 to P75',
          x,
          series('p25'),
          { width: 0, color },
          {
            fill: 'tonexty',
            fillcolor: `${color}26`,
            hoverinfo: 'skip',
          }
        )
      )
    }
    if (k === 0 && lines.range && !noAnchor) {
      traces.push(
        line(`Lowest${suffix}`, x, series('min'), { color, width: 1, dash: 'dot' }),
        line(`Highest${suffix}`, x, series('max'), { color, width: 1, dash: 'dot' })
      )
    }
    if (lines.average) {
      const y = noAnchor ? (period.price?.close ?? []) : series('mean')
      traces.push(line(`Average${suffix}`, x, y, { color, width: 2 }))
    }
    if (lines.median && !noAnchor) {
      traces.push(line(`Median${suffix}`, x, series('median'), { color, width: 1.5, dash: 'dash' }))
    }
  })
  return traces
}

export function ComparisonChart({
  data,
  unit,
  lines,
  candles,
  overlays,
  isDark,
  isAnalyzer,
}: Props) {
  const anchor = data.compared?.open[0] ?? null

  const figure = useMemo(() => {
    const text = isDark ? '#e0e0e0' : '#333333'
    const grid = isDark
      ? isAnalyzer
        ? 'rgba(180,160,255,0.1)'
        : 'rgba(255,255,255,0.1)'
      : 'rgba(0,0,0,0.08)'
    const sessionColor = isDark ? '#f8fafc' : '#0f172a'
    const x = data.labels
    const traces = periodTraces(data, unit, lines, anchor)

    if (lines.overlays && unit !== 'price') {
      overlays.forEach((overlay, i) => {
        traces.push(
          line(`Session ${overlay.date}`, x, unit === 'points' ? overlay.points : overlay.percent, {
            color: OVERLAY_COLORS[i % OVERLAY_COLORS.length],
            width: 1,
          })
        )
      })
    }

    const compared = data.compared
    if (lines.session && compared) {
      const name = compared.live ? `Today (${compared.date})` : `Session ${compared.date}`
      if (candles) {
        const c = candlesInUnit(compared, unit)
        traces.push({
          type: 'candlestick',
          name,
          x,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          increasing: { line: { color: '#16a34a' } },
          decreasing: { line: { color: '#dc2626' } },
        } as Partial<PlotlyTypes.PlotData>)
      } else {
        const y =
          unit === 'price' ? compared.close : unit === 'points' ? compared.points : compared.percent
        traces.push(line(name, x, y, { color: sessionColor, width: 2.5 }))
      }
    }

    const layout: Partial<PlotlyTypes.Layout> = {
      paper_bgcolor: 'rgba(0,0,0,0)',
      plot_bgcolor: 'rgba(0,0,0,0)',
      font: { color: text, family: 'system-ui, sans-serif' },
      hovermode: 'x unified',
      dragmode: 'zoom',
      margin: { l: 60, r: 20, t: 20, b: 50 },
      legend: { orientation: 'h', y: -0.15, font: { size: 11 } },
      xaxis: {
        type: 'category',
        tickvals: x.filter((_, i) => i % 30 === 0),
        gridcolor: grid,
        showspikes: true,
        spikemode: 'across',
        spikesnap: 'cursor',
        spikethickness: 1,
        rangeslider: { visible: false },
      },
      yaxis: {
        title: { text: UNIT_TITLE[unit] },
        gridcolor: grid,
        zerolinecolor: grid,
        showspikes: true,
        spikemode: 'across',
        spikethickness: 1,
      },
    }
    return { traces, layout }
  }, [data, unit, lines, candles, overlays, isDark, isAnalyzer, anchor])

  const config: Partial<PlotlyTypes.Config> = useMemo(
    () => ({
      displayModeBar: true,
      displaylogo: false,
      responsive: true,
      scrollZoom: true,
      toImageButtonOptions: {
        format: 'png',
        filename: `intraday-average-${data.symbol}-${data.compare_date}`,
        scale: 2,
      },
    }),
    [data.symbol, data.compare_date]
  )

  return (
    <Plot
      data={figure.traces as PlotlyTypes.Data[]}
      layout={figure.layout}
      config={config}
      useResizeHandler
      style={{ width: '100%', height: '520px' }}
    />
  )
}
