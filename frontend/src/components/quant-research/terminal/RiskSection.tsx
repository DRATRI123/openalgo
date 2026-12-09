import { num } from '@/lib/quantResearch'
import { Chart, Notice } from '../Controls'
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
  usePlotLayout,
  useSection,
} from './parts'
import type { RiskData, StudyFilters } from './types'

export function RiskSection({ filters }: { filters: StudyFilters }) {
  const query = useSection<RiskData>('risk', filters)
  const layout = usePlotLayout()
  return (
    <SectionState
      query={query}
      name="risk"
      csv={(d) => ({
        method: [
          'Risk of holding one unit of the instrument, no costs or leverage: not a portfolio.',
          `Risk-free rate ${d.meta.risk_free_pct}% a year, spread evenly over the timeframe's periods.`,
        ],
        header: ['Measure', 'Value'],
        rows: Object.entries(d.ratios ?? {}).map(([k, v]) => [
          k,
          typeof v === 'object' && v ? v.pct : (v as number | null),
        ]),
      })}
    >
      {(d) => {
        const r = d.ratios
        if (!r)
          return <Notice>At least {d.minimum} returns are needed. Pick a longer period.</Notice>
        const b = d.benchmark
        return (
          <>
            <Notice>
              This is the risk of the instrument's own price, one unit held throughout with no costs
              or leverage. It is not the risk of a portfolio.
            </Notice>
            <KpiGrid>
              <Kpi label="CAGR" value={fracSigned(r.cagr)} signed={r.cagr} />
              <Kpi
                label="Volatility"
                value={fracPct(r.volatility)}
                hint={`Downside ${fracPct(r.downside_deviation)}`}
              />
              <Kpi label="Sharpe" value={num(r.sharpe)} />
              <Kpi label="Sortino" value={num(r.sortino)} />
              <Kpi label="Calmar" value={num(r.calmar)} />
              <Kpi label="Omega" value={num(r.omega)} hint="at the risk-free rate" />
              <Kpi label="Max drawdown" value={fracPct(r.max_drawdown)} signed={r.max_drawdown} />
              <Kpi label="Max run-up" value={fracPct(r.max_run_up)} signed={r.max_run_up} />
              <Kpi label="Ulcer index" value={num(r.ulcer_index)} />
              <Kpi
                label="CDaR 95"
                value={fracPct(r.conditional_drawdown_95)}
                hint="mean of the worst 5% of drawdowns"
              />
              <Kpi label="Gain to pain" value={num(r.gain_to_pain)} />
              <Kpi label="Time under water" value={propText(r.time_underwater)} />
            </KpiGrid>
            <div className="grid gap-3 xl:grid-cols-3">
              <Panel title="Drawdown from the running peak" className="xl:col-span-2">
                <Chart
                  data={[lineTrace(d.drawdown_line, 'Drawdown', '#dc2626', { fill: 'tozeroy' })]}
                  layout={layout('% below peak')}
                  height={260}
                />
              </Panel>
              <Panel
                title="Value at risk and expected shortfall"
                note="Loss on one candle, as a positive percent. Cornish-Fisher adjusts the normal for skew and kurtosis."
              >
                <DataTable
                  header={[
                    'Level',
                    'Historical',
                    'Normal',
                    'Cornish-Fisher',
                    'ES hist.',
                    'ES normal',
                  ]}
                  rows={(d.var ?? []).map((v) => [
                    `${v.level}%`,
                    fracPct(v.historical_var),
                    fracPct(v.normal_var),
                    fracPct(v.cornish_fisher_var),
                    fracPct(v.historical_es),
                    fracPct(v.normal_es),
                  ])}
                />
                <p className="mt-2 text-xs text-muted-foreground">
                  Down candles {propText(r.downside_frequency)}. Best {fracSigned(r.best)}, worst{' '}
                  {fracSigned(r.worst)}.
                </p>
              </Panel>
            </div>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel
                title="Deepest drawdowns"
                note={`${d.episode_count ?? 0} drawdowns in the period, mean length ${num(d.mean_episode_length, 1)} candles. Durations are in candles.`}
              >
                <DataTable
                  header={['Peak', 'Trough', 'Recovered', 'Depth', 'To trough', 'To recover']}
                  rows={(d.episodes ?? []).map((e) => [
                    e.start,
                    e.trough,
                    e.recovered ?? 'Not yet',
                    fracPct(e.depth),
                    e.to_trough,
                    e.to_recover ?? '-',
                  ])}
                />
              </Panel>
              <Panel title="Against the benchmark" note="On the candles both instruments printed.">
                {!b ? (
                  <p className="text-sm text-muted-foreground">
                    Pick a benchmark in the filters to compare.
                  </p>
                ) : !b.available ? (
                  <Notice>{b.reason ?? `Too few common candles (${b.n}).`}</Notice>
                ) : (
                  <DataTable
                    header={['Measure', 'Value']}
                    rows={[
                      ['Beta', num(b.beta, 3)],
                      ['Alpha (annual, Jensen)', fracPct(b.alpha)],
                      ['Correlation', num(b.correlation, 3)],
                      ['Tracking error', fracPct(b.tracking_error)],
                      ['Information ratio', num(b.information_ratio, 3)],
                      ['Up capture', num(b.up_capture, 3)],
                      ['Down capture', num(b.down_capture, 3)],
                      ['Common candles', b.n],
                    ]}
                  />
                )}
              </Panel>
            </div>
          </>
        )
      }}
    </SectionState>
  )
}
