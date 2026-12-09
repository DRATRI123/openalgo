import { num } from '@/lib/quantResearch'
import { Chart, Notice } from '../Controls'
import {
  DataTable,
  Kpi,
  KpiGrid,
  lineTrace,
  Panel,
  pValue,
  SectionState,
  usePlotLayout,
  useSection,
  verdict,
} from './parts'
import type { StudyFilters, TimeSeriesData } from './types'

function hurstWords(h: number | null | undefined): string {
  if (h === null || h === undefined) return 'Too little data'
  if (h > 0.55) return 'Persistent: moves tend to follow moves'
  if (h < 0.45) return 'Anti-persistent: moves tend to reverse'
  return 'Close to a random walk'
}

export function TimeSeriesSection({ filters }: { filters: StudyFilters }) {
  const query = useSection<TimeSeriesData>('timeseries', filters)
  const layout = usePlotLayout()
  return (
    <SectionState
      query={query}
      name="time-series"
      csv={(d) => ({
        method: [
          'Log returns. ADF and Phillips-Perron assume a unit root; KPSS assumes stationarity.',
        ],
        header: ['Series', 'Test', 'Statistic', 'p-value', 'Lags', 'Critical 5%', 'Null'],
        rows: (d.unit_roots ?? []).map((u) => [
          u.series,
          u.test,
          u.statistic,
          u.p_value,
          u.lags,
          u.critical_5pct,
          u.null,
        ]),
      })}
    >
      {(d) => {
        if (!d.correlogram)
          return (
            <Notice>
              At least {d.minimum} returns are needed for these tests. Pick a longer period.
            </Notice>
          )
        const c = d.correlogram
        const band = c.pacf_band
        return (
          <>
            <KpiGrid>
              <Kpi
                label="Hurst (R/S)"
                value={num(d.hurst?.hurst, 3)}
                hint={hurstWords(d.hurst?.hurst)}
              />
              <Kpi label="DFA exponent" value={num(d.dfa, 3)} hint="about 0.5 for no memory" />
              <Kpi
                label="Lag-1 autocorrelation"
                value={num(c.acf[0], 4)}
                hint={`band +-${num(band, 4)}`}
              />
              <Kpi
                label="Runs test"
                value={d.runs ? pValue(d.runs.p_value) : '-'}
                hint="p-value, sign order random"
              />
              <Kpi label="Returns" value={d.n.toLocaleString('en-IN')} />
            </KpiGrid>
            <div className="grid gap-3 xl:grid-cols-2">
              {(['acf', 'pacf'] as const).map((kind) => (
                <Panel
                  key={kind}
                  title={
                    kind === 'acf' ? 'Autocorrelation (ACF)' : 'Partial autocorrelation (PACF)'
                  }
                  note={kind === 'acf' ? 'Bartlett 95% band.' : '95% band of +-1.96 / sqrt(n).'}
                >
                  <Chart
                    data={[
                      {
                        type: 'bar',
                        name: kind.toUpperCase(),
                        x: c.lags,
                        y: c[kind],
                        marker: { color: '#2563eb' },
                      },
                      ...(kind === 'acf'
                        ? [
                            {
                              type: 'scatter' as const,
                              mode: 'lines' as const,
                              name: 'Band',
                              x: c.lags,
                              y: c.acf_band,
                              line: { color: '#94a3b8', dash: 'dot' as const, width: 1 },
                            },
                            {
                              type: 'scatter' as const,
                              mode: 'lines' as const,
                              name: 'Band',
                              x: c.lags,
                              y: c.acf_band.map((v) => -v),
                              line: { color: '#94a3b8', dash: 'dot' as const, width: 1 },
                              showlegend: false,
                            },
                          ]
                        : []),
                    ]}
                    layout={layout(kind.toUpperCase(), {
                      xaxis: { title: { text: 'Lag' } },
                      showlegend: false,
                      shapes:
                        kind === 'pacf'
                          ? [
                              {
                                type: 'line',
                                xref: 'paper',
                                x0: 0,
                                x1: 1,
                                y0: band,
                                y1: band,
                                line: { dash: 'dot', color: '#94a3b8', width: 1 },
                              },
                              {
                                type: 'line',
                                xref: 'paper',
                                x0: 0,
                                x1: 1,
                                y0: -band,
                                y1: -band,
                                line: { dash: 'dot', color: '#94a3b8', width: 1 },
                              },
                            ]
                          : [],
                    })}
                    height={230}
                  />
                </Panel>
              ))}
            </div>
            <div className="grid gap-3 xl:grid-cols-2">
              <Panel
                title="Stationarity"
                note="ADF and Phillips-Perron assume a unit root; KPSS assumes stationarity. A price that is non-stationary with stationary returns is the usual case."
              >
                <DataTable
                  header={[
                    'Series',
                    'Test',
                    'Statistic',
                    'p-value',
                    'Lags',
                    '5% critical',
                    'Null',
                    'At 5%',
                  ]}
                  rows={(d.unit_roots ?? []).map((u) => [
                    u.series,
                    u.test,
                    num(u.statistic, 3),
                    pValue(u.p_value),
                    u.lags,
                    num(u.critical_5pct, 3),
                    <span key="n" className="whitespace-normal text-muted-foreground">
                      {u.null}
                    </span>,
                    verdict(u.p_value),
                  ])}
                />
              </Panel>
              <Panel title="Randomness and dependence">
                <DataTable
                  header={['Test', 'Statistic', 'p-value', 'At 5%']}
                  rows={[
                    ...(d.ljung_box ?? []).map((l) => [
                      `Ljung-Box, ${l.series.toLowerCase()}, lag ${l.lag}`,
                      num(l.statistic, 2),
                      pValue(l.p_value),
                      verdict(l.p_value),
                    ]),
                    ...(d.runs
                      ? [
                          [
                            `Runs: ${d.runs.runs} against ${num(d.runs.expected, 1)} expected`,
                            num(d.runs.z, 3),
                            pValue(d.runs.p_value),
                            verdict(d.runs.p_value),
                          ],
                        ]
                      : []),
                    ...(d.variance_ratios ?? []).map((v) => [
                      `Variance ratio, ${v.lag} candles (VR ${num(v.ratio, 3)})`,
                      num(v.statistic, 3),
                      pValue(v.p_value),
                      verdict(v.p_value),
                    ]),
                  ]}
                />
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Ljung-Box: no autocorrelation up to the lag. Runs: up and down moves in random
                  order. Variance ratio (Lo-MacKinlay, robust): log price is a random walk; above 1
                  trends, below 1 reverts.
                </p>
              </Panel>
            </div>
            <div className="grid gap-3 xl:grid-cols-2">
              {d.hurst && (
                <Panel
                  title="Rescaled range"
                  note="Slope of log R/S on log window size is the Hurst exponent. Classical R/S reads a little high on short samples."
                >
                  <Chart
                    data={[
                      {
                        type: 'scatter',
                        mode: 'markers',
                        name: 'R/S',
                        x: d.hurst.windows,
                        y: d.hurst.rs,
                        marker: { color: '#2563eb' },
                      },
                      {
                        type: 'scatter',
                        mode: 'lines',
                        name: 'Fit',
                        x: d.hurst.windows,
                        y: d.hurst.fit.map((v) => Math.exp(v)),
                        line: { color: '#dc2626', dash: 'dash' },
                      },
                    ]}
                    layout={layout('R/S', {
                      xaxis: { type: 'log', title: { text: 'Window' } },
                      yaxis: { type: 'log' },
                      hovermode: 'closest',
                    })}
                    height={230}
                  />
                </Panel>
              )}
              {d.rolling_autocorrelation && (
                <Panel title={`Rolling lag-1 autocorrelation, ${d.rolling_autocorrelation.window}`}>
                  <Chart
                    data={[lineTrace(d.rolling_autocorrelation, 'Lag-1', '#7c3aed')]}
                    layout={layout('Autocorrelation')}
                    height={230}
                  />
                </Panel>
              )}
            </div>
          </>
        )
      }}
    </SectionState>
  )
}
