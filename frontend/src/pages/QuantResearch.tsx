import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { type Dataset, type Period, quantResearchApi } from '@/api/quant-research'
import { CompareTab } from '@/components/quant-research/CompareTab'
import { type InstrumentOption, Notice, PeriodPicker } from '@/components/quant-research/Controls'
import { CorrelationTab } from '@/components/quant-research/CorrelationTab'
import { InventoryTab } from '@/components/quant-research/InventoryTab'
import { Methodology } from '@/components/quant-research/Methodology'
import { PairTab } from '@/components/quant-research/PairTab'
import { ProfileTab } from '@/components/quant-research/ProfileTab'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { errorSentence } from '@/lib/quantResearch'

function optionsFor(datasets: Dataset[], interval: string): InstrumentOption[] {
  return datasets
    .filter((d) => d.interval === interval)
    .map((d) => ({ key: `${d.symbol}:${d.exchange}`, name: d.name, assetClass: d.asset_class }))
}

export default function QuantResearch() {
  const inventory = useQuery({
    queryKey: ['quant-research', 'inventory'],
    queryFn: quantResearchApi.inventory,
  })
  const [period, setPeriod] = useState<Period>({ preset: '1y' })
  const [tab, setTab] = useState('inventory')
  const [pair, setPair] = useState<[string, string] | null>(null)

  const daily = useMemo(() => optionsFor(inventory.data?.datasets ?? [], 'D'), [inventory.data])
  const minute = useMemo(() => optionsFor(inventory.data?.datasets ?? [], '1m'), [inventory.data])

  const openPair = (a: string, b: string) => {
    setPair([a, b])
    setTab('pair')
  }

  return (
    <div className="space-y-4 p-4">
      <div>
        <h1 className="text-2xl font-bold">Quant Research</h1>
        <p className="text-sm text-muted-foreground">
          Statistics on any symbol Historify holds, alone or together: returns, risk, seasonality,
          comparison, correlation, beta and lead-lag. Calculated from your stored history only; no
          broker connection needed.
        </p>
      </div>
      <Methodology />
      {inventory.isError && (
        <Notice>
          {errorSentence(
            inventory.error,
            'The list of datasets could not be loaded. Refresh the page.'
          )}
        </Notice>
      )}
      {inventory.isLoading && <p className="text-sm text-muted-foreground">Reading Historify</p>}
      {inventory.data && (
        <Card>
          <CardContent className="space-y-4 pt-4">
            <PeriodPicker
              presets={inventory.data.choices.presets}
              value={period}
              onChange={setPeriod}
            />
            <Tabs value={tab} onValueChange={setTab}>
              <TabsList className="flex-wrap">
                <TabsTrigger value="inventory">Data inventory</TabsTrigger>
                <TabsTrigger value="single">Single symbol</TabsTrigger>
                <TabsTrigger value="compare">Compare</TabsTrigger>
                <TabsTrigger value="correlation">Correlation matrix</TabsTrigger>
                <TabsTrigger value="pair">Pair analysis</TabsTrigger>
              </TabsList>
              <TabsContent value="inventory" className="pt-4">
                <InventoryTab inventory={inventory.data} />
              </TabsContent>
              {daily.length === 0 && tab !== 'inventory' ? (
                <TabsContent value={tab} className="pt-4">
                  <Notice>
                    Historify holds no daily (D) history yet. Download or import it on the Historify
                    page, then come back.
                  </Notice>
                </TabsContent>
              ) : (
                <>
                  <TabsContent value="single" className="pt-4">
                    <ProfileTab options={daily} period={period} />
                  </TabsContent>
                  <TabsContent value="compare" className="pt-4">
                    <CompareTab options={daily} period={period} />
                  </TabsContent>
                  <TabsContent value="correlation" className="pt-4">
                    <CorrelationTab
                      dailyOptions={daily}
                      minuteOptions={minute}
                      timeframes={inventory.data.choices.timeframes}
                      period={period}
                      onPair={openPair}
                    />
                  </TabsContent>
                  <TabsContent value="pair" className="pt-4">
                    <PairTab
                      key={pair ? pair.join('|') : 'default'}
                      dailyOptions={daily}
                      minuteOptions={minute}
                      timeframes={inventory.data.choices.timeframes}
                      period={period}
                      initial={pair}
                    />
                  </TabsContent>
                </>
              )}
            </Tabs>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
