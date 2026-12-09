import { useState } from 'react'
import type { Choice, Period } from '@/api/quant-research'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { keyOf, parseKey } from '@/lib/quantResearch'
import { ChoiceSelect, type InstrumentOption, InstrumentPicker, PeriodPicker } from '../Controls'
import type { StudyFilters } from './types'

export const ROLLING_WINDOWS = [5, 10, 14, 20, 30, 50, 100, 200]

/** A number box that applies its value when the trader leaves it or presses Enter. */
function CommitNumber({
  id,
  label,
  value,
  onCommit,
  step = '0.1',
}: {
  id: string
  label: string
  value: number
  onCommit: (value: number) => void
  step?: string
}) {
  const [text, setText] = useState(String(value))
  const commit = () => {
    const parsed = Number(text)
    if (Number.isFinite(parsed) && parsed !== value) onCommit(parsed)
    else setText(String(value))
  }
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="h-9 w-24"
        type="number"
        step={step}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
        }}
      />
    </div>
  )
}

export function FilterBar({
  filters,
  onChange,
  options,
  timeframes,
  presets,
}: {
  filters: StudyFilters
  onChange: (next: StudyFilters) => void
  options: InstrumentOption[]
  timeframes: Choice[]
  presets: Choice[]
}) {
  const set = (patch: Partial<StudyFilters>) => onChange({ ...filters, ...patch })
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="w-56">
        <InstrumentPicker
          label="Symbol"
          options={options}
          value={[keyOf(filters)]}
          onChange={(keys) => keys[0] && set(parseKey(keys[0]))}
          max={1}
        />
      </div>
      <ChoiceSelect
        label="Timeframe"
        value={filters.timeframe}
        choices={timeframes}
        onChange={(timeframe) => set({ timeframe })}
        width="w-32"
      />
      <PeriodPicker
        presets={presets}
        value={filters.period}
        onChange={(period: Period) => set({ period })}
      />
      <ChoiceSelect
        label="Rolling window"
        value={String(filters.rolling)}
        choices={ROLLING_WINDOWS.map((w) => ({ value: String(w), label: `${w} candles` }))}
        onChange={(v) => set({ rolling: Number(v) })}
        width="w-32"
      />
      <ChoiceSelect
        label="Returns"
        value={filters.kind}
        choices={[
          { value: 'simple', label: 'Simple' },
          { value: 'log', label: 'Log' },
        ]}
        onChange={(v) => set({ kind: v === 'log' ? 'log' : 'simple' })}
        width="w-28"
      />
      <div className="flex items-end gap-1">
        <div className="w-52">
          <InstrumentPicker
            label="Benchmark"
            options={options}
            value={filters.benchmark ? [keyOf(filters.benchmark)] : []}
            onChange={(keys) => keys[0] && set({ benchmark: parseKey(keys[0]) })}
            max={1}
          />
        </div>
        {filters.benchmark && (
          <Button
            variant="ghost"
            size="sm"
            className="h-9"
            onClick={() => set({ benchmark: null })}
          >
            Clear
          </Button>
        )}
      </div>
      <CommitNumber
        key={`rf-${filters.risk_free}`}
        id="qr-risk-free"
        label="Risk-free % a year"
        value={filters.risk_free}
        onCommit={(risk_free) => set({ risk_free })}
      />
      <CommitNumber
        key={`gap-${filters.gap_threshold}`}
        id="qr-gap"
        label="Gap threshold %"
        value={filters.gap_threshold}
        onCommit={(gap_threshold) => set({ gap_threshold })}
        step="0.05"
      />
    </div>
  )
}
