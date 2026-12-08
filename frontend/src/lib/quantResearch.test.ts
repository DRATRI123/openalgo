import { describe, expect, it } from 'vitest'
import {
  correlationColor,
  correlationWords,
  keyOf,
  labelOf,
  lagSentence,
  normalizeLine,
  parseKey,
  pct,
  reportCsv,
} from './quantResearch'

describe('quant research helpers', () => {
  it('round-trips an instrument key, even when the symbol has a colon-free exchange', () => {
    const key = keyOf({ symbol: 'M&M', exchange: 'NSE' })
    expect(key).toBe('M&M:NSE')
    expect(parseKey(key)).toEqual({ symbol: 'M&M', exchange: 'NSE' })
    expect(labelOf('NIFTY:NSE_INDEX')).toBe('NIFTY (NSE_INDEX)')
  })

  it('formats a fraction as a signed percentage and leaves gaps as a dash', () => {
    expect(pct(0.0123)).toBe('+1.23%')
    expect(pct(-0.5, 0)).toBe('-50%')
    expect(pct(null)).toBe('-')
  })

  it('rebases every line to the same start so raw prices are never compared', () => {
    const close = (got: (number | null)[], want: number[]) =>
      want.forEach((w, i) => expect(got[i]).toBeCloseTo(w, 9))
    close(normalizeLine([200, 220, 180], 'rebased', null), [100, 110, 90])
    close(normalizeLine([200, 220], 'percent', null), [0, 10])
    close(normalizeLine([100, 110], 'vol_adjusted', 0.2), [0, 0.5])
    expect(normalizeLine([100, 110], 'vol_adjusted', null)).toEqual([null, null])
    const z = normalizeLine([1, 2, 3], 'zscore', null)
    expect(z[1]).toBe(0)
    expect(z[0]).toBeCloseTo(-1)
  })

  it('colours positive blue and negative red, stronger for larger values', () => {
    expect(correlationColor(0.9)).toContain('hsla(217')
    expect(correlationColor(-0.9)).toContain('hsla(0')
    expect(correlationColor(null)).toBe('transparent')
    expect(correlationWords(0.82)).toBe('strong positive relationship')
    expect(correlationWords(-0.4)).toBe('moderate negative relationship')
    expect(correlationWords(0.1)).toBe('weak or no relationship')
  })

  it('says which instrument moved first for each lag', () => {
    expect(lagSentence(2, 'NIFTY', 'BANKNIFTY', 'session')).toBe(
      'NIFTY first, BANKNIFTY 2 sessions later'
    )
    expect(lagSentence(-1, 'NIFTY', 'BANKNIFTY', 'session')).toBe(
      'BANKNIFTY first, NIFTY 1 session later'
    )
  })

  it('puts the period, settings and method above every exported table', () => {
    const csv = reportCsv(
      {
        source: 'Historify',
        start: '2025-01-01',
        end: '2026-01-01',
        preset: '1y',
        preset_label: '1 year',
        method: 'pearson',
      },
      ['Correlations are of returns.'],
      ['A', 'B, with comma'],
      [[1, null]]
    )
    const lines = csv.split('\n')
    expect(lines[0]).toBe('Source,Historify')
    expect(lines[1]).toBe('Period,1 year (2025-01-01 to 2026-01-01)')
    expect(lines).toContain('method,pearson')
    expect(lines).toContain('Method,Correlations are of returns.')
    expect(lines.at(-2)).toBe('A,"B, with comma"')
    expect(lines.at(-1)).toBe('1,')
  })
})
