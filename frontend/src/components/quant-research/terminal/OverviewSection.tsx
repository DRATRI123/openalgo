import { num } from '@/lib/quantResearch'
import { Chart } from '../Controls'
import {
  DataTable,
  fracPct,
  fracSigned,
  Kpi,
  KpiGrid,
  lineTrace,
  Panel,
  propText,
  SectionState,
  signedPct,
  usePlotLayout,
  useSection,
} from './parts'
import type { OverviewData, StudyFilters } from './types'

const AVERAGE_COLORS: Record<string, string> = {
  '20': '#d97706',
  '50': '#7c3aed',
  '200': '#dc2626',
}
const ESTIMATOR_LABELS: [keyof OverviewData['estimators'], string][] = [
  ['close_to_close', 'Close to close'],
  ['parkinson', 'Parkinson'],
  ['garman_klass', 'Garman-Klass'],
  ['rogers_satchell', 'Rogers-Satchell'],
  ['yang_zhang', 'Yang-Zhang'],
]

export function OverviewSection({ filters }: { filters: StudyFilters }) {
  const query = useSection<OverviewData>('overview', filters)
  const layout = usePlotLayout()
  return (
    <SectionState
      query={query}
      name="overview"
      csv={(d) => ({
        method: [
          'Ratios use simple returns at the chosen timeframe, annualised by periods a year.',
        ],
        header: ['Measure', 'Value'],
        rows: [
          ['Close', d.close],
          ['Period return', d.period_return],
          ['CAGR', d.ratios.cagr ?? null],
          ['Annualised volatility', d.ratios.volatility ?? null],
          ['Sharpe', d.ratios.sharpe ?? null],
          ['Sortino', d.ratios.sortino ?? null],
          ['Max drawdown', d.ratios.max_drawdown ?? null],
          ['Skew', d.skew],
          ['Excess kurtosis', d.excess_kurtosis],
          ...ESTIMATOR_LABELS.map(([k, label]) => [`${label} volatility`, d.estimators[k]]),
        ],
      })}
    >
      {(d) => (
        <>
          <KpiGrid>
            <Kpi
              label="Last close"
              value={num(d.close)}
              hint={`${signedPct(d.change_pct)} on ${d.last}`}
              signed={d.change_pct}
            />
            <Kpi
              label="Period return"
              value={fracSigned(d.period_return)}
              signed={d.period_return}
            />
            <Kpi label="CAGR" value={fracSigned(d.ratios.cagr)} signed={d.ratios.cagr} />
            <Kpi label="Volatility (ann.)" value={fracPct(d.ratios.volatility)} />
            <Kpi
              label="Sharpe"
              value={num(d.ratios.sharpe)}
              hint={`Sortino ${num(d.ratios.sortino)}`}
            />
            <Kpi
              label="Max drawdown"
              value={fracPct(d.ratios.max_drawdown)}
              signed={d.ratios.max_drawdown}
            />
            <Kpi
              label="Off the high"
              value={signedPct(d.off_high_pct)}
              hint={`High ${num(d.high)}`}
            />
            <Kpi
              label="Up candles"
              value={propText(d.up)}
              hint={`of ${d.up.n.toLocaleString('en-IN')}`}
            />
            <Kpi label="Skew" value={num(d.skew, 3)} />
            <Kpi label="Excess kurtosis" value={num(d.excess_kurtosis, 3)} hint="0 for a normal" />
            <Kpi
              label="Volatility regime"
              value={d.regime ? d.regime.level : '-'}
              hint={
                d.regime
                  ? `${d.regime.trend}, ${num(d.regime.percentile, 0)}th percentile`
                  : 'Too little history'
              }
            />
            <Kpi
              label="Calmar"
              value={num(d.ratios.calmar)}
              hint={`Omega ${num(d.ratios.omega)}`}
            />
          </KpiGrid>
          <div className="grid gap-3 xl:grid-cols-3">
            <Panel title="Price and moving averages" className="xl:col-span-2">
              <Chart
                data={[
                  lineTrace(d.price, 'Close', '#2563eb'),
                  ...Object.entries(d.averages).map(([n, l]) =>
                    lineTrace(l, `SMA ${n}`, AVERAGE_COLORS[n] ?? '#64748b', {
                      line: { width: 1, color: AVERAGE_COLORS[n] },
                    })
                  ),
                ]}
                layout={layout('Price')}
                height={320}
              />
            </Panel>
            <Panel title="Trend" note="Distance of the last close from each simple moving average.">
              <DataTable
                header={['Average', 'Value', 'Distance', 'Close is']}
                rows={d.trend.map((t) => [
                  `SMA ${t.length}`,
                  num(t.value),
                  signedPct(t.distance_pct),
                  t.above ? 'Above' : 'Below',
                ])}
              />
              <div className="mt-3">
                <DataTable
                  header={['Volatility estimator', 'Annualised']}
                  rows={ESTIMATOR_LABELS.map(([k, label]) => [label, fracPct(d.estimators[k])])}
                />
              </div>
            </Panel>
          </div>
          <div className="grid gap-3 xl:grid-cols-2">
            <Panel title="Drawdown from the running peak">
              <Chart
                data={[lineTrace(d.drawdown, 'Drawdown', '#dc2626', { fill: 'tozeroy' })]}
                layout={layout('% below peak')}
                height={220}
              />
            </Panel>
            <Panel title="Returns per candle">
              <Chart
                data={[
                  {
                    ...lineTrace(d.returns_line, 'Return', '#475569'),
                    type: 'bar',
                    marker: { color: '#475569' },
                  },
                ]}
                layout={layout('%')}
                height={220}
              />
            </Panel>
          </div>
        </>
      )}
    </SectionState>
  )
}
