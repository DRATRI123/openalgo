import { num } from '@/lib/quantResearch'
import { Chart, Notice } from '../Controls'
import {
  DataTable,
  fracPct,
  HistogramChart,
  Kpi,
  KpiGrid,
  lineTrace,
  Panel,
  pValue,
  SectionState,
  SummaryTable,
  usePlotLayout,
  useSection,
  verdict,
} from './parts'
import type { Estimators, GarchData, StudyFilters, VolatilityData } from './types'

const ESTIMATORS: [keyof Estimators, string, string][] = [
  ['close_to_close', 'Close to close', '#2563eb'],
  ['parkinson', 'Parkinson', '#d97706'],
  ['garman_klass', 'Garman-Klass', '#16a34a'],
  ['rogers_satchell', 'Rogers-Satchell', '#7c3aed'],
  ['yang_zhang', 'Yang-Zhang', '#dc2626'],
]

function Garch({ filters }: { filters: StudyFilters }) {
  const query = useSection<GarchData>('garch', filters)
  const layout = usePlotLayout()
  return (
    <SectionState query={query} name="garch">
      {(g) =>
        !g.available ? (
          <Notice>
            GARCH models need at least {g.minimum} returns; this period has {g.n}. Pick a longer
            period.
          </Notice>
        ) : (
          <>
            <Panel
              title="GARCH family"
              note={`Fitted by maximum likelihood on percent log returns with ${g.distribution} errors. Persistence near 1 means shocks to volatility fade slowly; half-life is in candles. The next-candle figure is the model's output, not a forecast to trade on.`}
            >
              <DataTable
                header={[
                  'Model',
                  'Converged',
                  'Log-lik.',
                  'AIC',
                  'BIC',
                  'Persistence',
                  'Half-life',
                  'Long-run vol',
                  'Next vol',
                  'LB resid p',
                  'LB resid^2 p',
                ]}
                rows={(g.models ?? []).map((m) => [
                  m.model === g.best_by_aic ? `${m.model} (best AIC)` : m.model,
                  m.converged ? 'Yes' : m.error ? 'Failed' : 'No',
                  num(m.log_likelihood, 1),
                  num(m.aic, 1),
                  num(m.bic, 1),
                  num(m.persistence, 4),
                  num(m.half_life, 1),
                  fracPct(m.unconditional_vol),
                  fracPct(m.next_vol),
                  pValue(m.ljung_box_resid_p),
                  pValue(m.ljung_box_sq_resid_p),
                ])}
              />
              <p className="mt-2 text-[11px] text-muted-foreground">
                LB: Ljung-Box at lag 10 on standardised residuals. A small p-value on squared
                residuals means the model has not captured all the clustering.
              </p>
            </Panel>
            <div className="grid gap-3 xl:grid-cols-2">
              {(g.models ?? [])
                .filter((m) => m.parameters)
                .map((m) => (
                  <Panel key={m.model} title={`${m.model} parameters`}>
                    <DataTable
                      header={['Parameter', 'Estimate', 'Std error', 'p-value']}
                      rows={(m.parameters ?? []).map((p) => [
                        p.name,
                        num(p.value, 5),
                        num(p.std_error, 5),
                        pValue(p.p_value),
                      ])}
                    />
                  </Panel>
                ))}
            </div>
            {g.conditional_line && (
              <Panel title={`Conditional volatility, ${g.conditional_line.model}`}>
                <Chart
                  data={[lineTrace(g.conditional_line, 'Annualised', '#dc2626')]}
                  layout={layout('Annualised volatility', { yaxis: { tickformat: '.0%' } })}
                  height={240}
                />
              </Panel>
            )}
          </>
        )
      }
    </SectionState>
  )
}

export function VolatilitySection({ filters }: { filters: StudyFilters }) {
  const query = useSection<VolatilityData>('volatility', filters)
  const layout = usePlotLayout()
  const daily = !/m$|h$/.test(filters.timeframe)
  return (
    <div className="space-y-3">
      <SectionState
        query={query}
        name="volatility"
        csv={(d) => ({
          method: ['Annualised by the square root of the timeframe periods a year.'],
          header: ['Window', 'Current', 'Percentile', 'Min', 'Median', 'Max', 'Observations'],
          rows: d.windows.map((w) => [
            w.window,
            w.current,
            w.percentile,
            w.min,
            w.median,
            w.max,
            w.observations,
          ]),
        })}
      >
        {(d) => {
          const regime = d.regimes
          return (
            <>
              <KpiGrid>
                {ESTIMATORS.map(([k, label]) => (
                  <Kpi
                    key={k}
                    label={`${label}, ${d.window}`}
                    value={fracPct(d.current[k])}
                    hint={`Full period ${fracPct(d.full_sample[k])}`}
                  />
                ))}
                <Kpi
                  label="Regime now"
                  value={regime.current ? `${regime.current.level}, ${regime.current.trend}` : '-'}
                  hint={
                    regime.current
                      ? `${num(regime.current.percentile, 0)}th percentile`
                      : 'Too little history'
                  }
                />
              </KpiGrid>
              <Panel
                title={`Rolling ${d.window}-candle volatility by estimator`}
                note="Parkinson uses the range; Garman-Klass adds open and close; Rogers-Satchell allows for drift; Yang-Zhang adds the jump between candles."
              >
                <Chart
                  data={ESTIMATORS.map(([k, label, color]) => lineTrace(d.lines[k], label, color))}
                  layout={layout('Annualised', { yaxis: { tickformat: '.0%' } })}
                  height={300}
                />
              </Panel>
              <div className="grid gap-3 xl:grid-cols-2">
                <Panel
                  title="Every standard window"
                  note="Close-to-close volatility now, and where it sits in its own history."
                >
                  <DataTable
                    header={['Window', 'Now', 'Percentile', 'Min', 'Median', 'Max']}
                    rows={d.windows.map((w) => [
                      w.window,
                      fracPct(w.current),
                      `${num(w.percentile, 0)}`,
                      fracPct(w.min),
                      fracPct(w.median),
                      fracPct(w.max),
                    ])}
                  />
                </Panel>
                <Panel
                  title={`Average true range, ${d.atr.window}`}
                  note={`Now ${num(d.atr.current_points)} points, ${num(d.atr.current_pct, 2)}% of the close. Wilder's smoothing.`}
                >
                  <Chart
                    data={[lineTrace(d.atr.atr_pct_line, 'ATR %', '#0891b2')]}
                    layout={layout('% of close')}
                    height={200}
                  />
                  <SummaryTable
                    rows={[{ label: 'True range, % of close', summary: d.atr.true_range_pct }]}
                  />
                </Panel>
              </div>
              <div className="grid gap-3 xl:grid-cols-2">
                <Panel
                  title="Volatility clustering"
                  note="Autocorrelation of absolute and squared returns. Bars outside the band mean calm and stormy spells bunch together."
                >
                  {Array.isArray(d.clustering.lags) && d.clustering.abs_acf ? (
                    <>
                      <Chart
                        data={[
                          {
                            type: 'bar',
                            name: '|r|',
                            x: d.clustering.lags,
                            y: d.clustering.abs_acf,
                            marker: { color: '#2563eb' },
                          },
                          {
                            type: 'bar',
                            name: 'r squared',
                            x: d.clustering.lags,
                            y: d.clustering.squared_acf,
                            marker: { color: '#d97706' },
                          },
                        ]}
                        layout={layout('Autocorrelation', {
                          xaxis: { title: { text: 'Lag' } },
                          shapes: [
                            {
                              type: 'line',
                              xref: 'paper',
                              x0: 0,
                              x1: 1,
                              y0: d.clustering.band,
                              y1: d.clustering.band,
                              line: { dash: 'dot', color: '#94a3b8', width: 1 },
                            },
                            {
                              type: 'line',
                              xref: 'paper',
                              x0: 0,
                              x1: 1,
                              y0: -(d.clustering.band ?? 0),
                              y1: -(d.clustering.band ?? 0),
                              line: { dash: 'dot', color: '#94a3b8', width: 1 },
                            },
                          ],
                        })}
                        height={220}
                      />
                      <DataTable
                        header={['Test', 'Statistic', 'p-value', 'Null', 'At 5%']}
                        rows={[
                          ...(d.clustering.ljung_box_squared
                            ? [
                                [
                                  `Ljung-Box on r squared, lag ${d.clustering.ljung_box_squared.lag}`,
                                  num(d.clustering.ljung_box_squared.statistic, 2),
                                  pValue(d.clustering.ljung_box_squared.p_value),
                                  d.clustering.ljung_box_squared.null,
                                  verdict(d.clustering.ljung_box_squared.p_value),
                                ],
                              ]
                            : []),
                          ...(d.clustering.arch_lm
                            ? [
                                [
                                  `Engle ARCH-LM, ${d.clustering.arch_lm.lags} lags`,
                                  num(d.clustering.arch_lm.statistic, 2),
                                  pValue(d.clustering.arch_lm.p_value),
                                  d.clustering.arch_lm.null,
                                  verdict(d.clustering.arch_lm.p_value),
                                ],
                              ]
                            : []),
                        ]}
                      />
                    </>
                  ) : (
                    <Notice>Too few returns to measure clustering.</Notice>
                  )}
                </Panel>
                <Panel
                  title="Volatility regimes"
                  note="Each candle is placed by where its rolling volatility ranks among all values up to it, so no regime uses later data. Below the 33rd percentile is Low, above the 67th High."
                >
                  {regime.available && regime.transitions ? (
                    <>
                      <Chart
                        data={[lineTrace(regime.percentile_line, 'Percentile', '#7c3aed')]}
                        layout={layout('Percentile', { yaxis: { range: [0, 100] } })}
                        height={170}
                      />
                      <DataTable
                        header={[
                          'From \\ to',
                          ...regime.transitions.states,
                          'Time in',
                          'Mean spell',
                        ]}
                        rows={regime.transitions.states.map((s, i) => [
                          s,
                          ...(regime.transitions?.matrix[i] ?? []).map((v) => `${num(v, 1)}%`),
                          `${num(regime.share?.[s], 1)}%`,
                          num(regime.durations?.[s]?.mean, 1),
                        ])}
                      />
                    </>
                  ) : (
                    <Notice>Too little history for regimes at this window.</Notice>
                  )}
                </Panel>
              </div>
              {d.realized && (
                <Panel
                  title="Realised volatility per session"
                  note="From the session's own intraday returns, annualised by 252 sessions."
                >
                  <Chart
                    data={[lineTrace(d.realized.line, 'Realised', '#0891b2')]}
                    layout={layout('Annualised', { yaxis: { tickformat: '.0%' } })}
                    height={200}
                  />
                  <SummaryTable
                    rows={[{ label: 'Realised volatility', summary: d.realized.summary }]}
                  />
                </Panel>
              )}
              <Panel title="True range distribution" note="Percent of close.">
                <HistogramChart
                  hist={d.atr.true_range_histogram}
                  name="Candles"
                  xTitle="True range, %"
                  height={220}
                />
              </Panel>
            </>
          )
        }}
      </SectionState>
      {daily && query.isSuccess && <Garch filters={filters} />}
    </div>
  )
}
