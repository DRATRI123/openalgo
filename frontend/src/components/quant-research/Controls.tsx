import type * as PlotlyTypes from 'plotly.js'
import { type ReactNode, useState } from 'react'
import type { Choice, Period } from '@/api/quant-research'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import Plot from '@/lib/Plot2D'
import { labelOf, PLOT_CONFIG } from '@/lib/quantResearch'
import { useThemeStore } from '@/stores/themeStore'

export interface InstrumentOption {
  key: string
  name: string | null
  assetClass: string
}

interface PickerProps {
  label: string
  options: InstrumentOption[]
  value: string[]
  onChange: (value: string[]) => void
  max: number
}

/** A searchable pick of instruments Historify holds. With max 1 it picks one. */
export function InstrumentPicker({ label, options, value, onChange, max }: PickerProps) {
  const [open, setOpen] = useState(false)
  const single = max === 1

  const toggle = (key: string) => {
    if (single) {
      onChange([key])
      setOpen(false)
      return
    }
    if (value.includes(key)) onChange(value.filter((k) => k !== key))
    else if (value.length < max) onChange([...value, key])
  }

  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" className="w-full justify-start font-normal">
            {single
              ? value[0]
                ? labelOf(value[0])
                : 'Pick a symbol'
              : `${value.length} of up to ${max} picked`}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80 p-0" align="start">
          <Command>
            <CommandInput placeholder="Search symbols" />
            <CommandList>
              <CommandEmpty>No symbol in Historify matches.</CommandEmpty>
              <CommandGroup>
                {options.map((option) => (
                  <CommandItem
                    key={option.key}
                    value={`${option.key} ${option.name ?? ''}`}
                    onSelect={() => toggle(option.key)}
                  >
                    <span className="flex-1">{labelOf(option.key)}</span>
                    <span className="text-xs text-muted-foreground">{option.assetClass}</span>
                    {value.includes(option.key) && <span className="ml-2 text-xs">picked</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {!single && value.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-1">
          {value.map((key) => (
            <Badge key={key} variant="secondary" className="gap-1">
              {labelOf(key)}
              <button
                type="button"
                aria-label={`Remove ${labelOf(key)}`}
                className="ml-1 text-muted-foreground hover:text-foreground"
                onClick={() => onChange(value.filter((k) => k !== key))}
              >
                x
              </button>
            </Badge>
          ))}
        </div>
      )}
    </div>
  )
}

interface PeriodProps {
  presets: Choice[]
  value: Period
  onChange: (value: Period) => void
}

export function PeriodPicker({ presets, value, onChange }: PeriodProps) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="space-y-1">
        <Label>Historical period</Label>
        <Select value={value.preset} onValueChange={(preset) => onChange({ ...value, preset })}>
          <SelectTrigger className="w-48" aria-label="Historical period">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {presets.map((p) => (
              <SelectItem key={p.value} value={p.value}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {value.preset === 'custom' && (
        <>
          <div className="space-y-1">
            <Label htmlFor="qr-start">From</Label>
            <Input
              id="qr-start"
              type="date"
              value={value.start ?? ''}
              onChange={(e) => onChange({ ...value, start: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="qr-end">To</Label>
            <Input
              id="qr-end"
              type="date"
              value={value.end ?? ''}
              onChange={(e) => onChange({ ...value, end: e.target.value })}
            />
          </div>
        </>
      )}
    </div>
  )
}

interface ChoiceProps {
  label: string
  value: string
  choices: Choice[]
  onChange: (value: string) => void
  width?: string
}

export function ChoiceSelect({ label, value, choices, onChange, width = 'w-40' }: ChoiceProps) {
  return (
    <div className="space-y-1">
      <Label>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className={width} aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map((c) => (
            <SelectItem key={c.value} value={c.value}>
              {c.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

interface NumberProps {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  step?: string
}

export function NumberField({ id, label, value, onChange, step = '1' }: NumberProps) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="w-28"
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

export function Stat({
  label,
  value,
  hint,
  className = '',
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  className?: string
}) {
  return (
    <div className="rounded-md border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-lg font-semibold tabular-nums ${className}`}>{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </div>
  )
}

export function Section({
  title,
  actions,
  children,
}: {
  title: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  )
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
      {children}
    </div>
  )
}

export function useChartTheme(): { isDark: boolean; isAnalyzer: boolean } {
  const { mode, appMode } = useThemeStore()
  const isAnalyzer = appMode === 'analyzer'
  return { isDark: mode === 'dark' || isAnalyzer, isAnalyzer }
}

export function Chart({
  data,
  layout,
  height = 340,
}: {
  data: Partial<PlotlyTypes.PlotData>[]
  layout: Partial<PlotlyTypes.Layout>
  height?: number
}) {
  return (
    <Plot
      data={data}
      layout={{ ...layout, autosize: true }}
      config={PLOT_CONFIG}
      useResizeHandler
      style={{ width: '100%', height }}
    />
  )
}
