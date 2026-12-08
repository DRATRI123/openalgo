/**
 * What this pins: a server started before Quant Research existed answers its
 * address with the app's own page, and the trader is told to restart OpenAlgo
 * rather than to refresh a page that will fail the same way.
 */

import { AxiosError } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { errorSentence } from '@/lib/quantResearch'
import { quantResearchApi, UnreadableReply } from './quant-research'

const client = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))

vi.mock('./client', () => ({ webClient: client }))

describe('quant research replies', () => {
  beforeEach(() => {
    client.get.mockReset()
    client.post.mockReset()
  })

  it('asks for a restart when the dataset list comes back as a page', async () => {
    client.get.mockResolvedValue({ data: '<!doctype html><html></html>' })
    const failure = await quantResearchApi.inventory().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(UnreadableReply)
    expect(errorSentence(failure, 'fallback')).toMatch(/Stop OpenAlgo, start it again/)
  })

  it('asks for a restart when an analysis comes back as a page', async () => {
    client.post.mockResolvedValue({ data: '<!doctype html><html></html>' })
    await expect(
      quantResearchApi.profile({
        symbol: 'NIFTY',
        exchange: 'NSE_INDEX',
        period: { preset: '1y' },
        risk_free: 6.5,
        gap_threshold: 0.5,
      })
    ).rejects.toBeInstanceOf(UnreadableReply)
  })

  it('says OpenAlgo did not answer when no reply arrives at all', () => {
    const failure = new AxiosError('Network Error', 'ERR_NETWORK')
    expect(errorSentence(failure, 'fallback')).toMatch(/OpenAlgo did not answer/)
  })

  it('shows the server sentence when it refuses', () => {
    const failure = new AxiosError('Request failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
      data: { status: 'error', message: 'Your session has expired. Please log in again.' },
      status: 401,
      statusText: '',
      headers: {},
      config: {} as never,
    })
    expect(errorSentence(failure, 'fallback')).toBe(
      'Your session has expired. Please log in again.'
    )
  })

  it('returns the data of a normal reply', async () => {
    const data = { datasets: [] }
    client.get.mockResolvedValue({ data: { status: 'success', data } })
    await expect(quantResearchApi.inventory()).resolves.toBe(data)
  })
})
