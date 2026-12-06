/**
 * What this pins.
 *
 * The API module is stubbed, the broker store and the page are real. The
 * page asks for news only while Upstox is the logged-in broker, opens each
 * article in a new tab without handing it OpenAlgo's window, sends the
 * symbols a trader picks from the master-contract search and never typed
 * text, and shows the server's own sentence when it refuses.
 */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toolsForBroker, toolsForEveryBroker } from '@/lib/tools'
import { useBrokerStore } from '@/stores/brokerStore'
import News, { formatPublished } from './News'

const harness = vi.hoisted(() => ({ getNews: vi.fn(), searchSymbols: vi.fn() }))

vi.mock('@/api/news', () => ({ newsApi: { getNews: harness.getNews } }))
vi.mock('@/api/chartink', () => ({ chartinkApi: { searchSymbols: harness.searchSymbols } }))

const ARTICLE = {
  heading: 'Company posts record quarter',
  summary: 'Revenue rose on strong demand.',
  thumbnail: null,
  article_link: 'https://news.example/article',
  published_time: '2025-12-06T11:16:40+05:30',
}

function loginAs(broker: string) {
  useBrokerStore.setState({
    capabilities: {
      broker_name: broker,
      broker_type: 'IN_stock',
      supported_exchanges: ['NSE', 'BSE'],
      leverage_config: false,
    },
    isLoaded: true,
  })
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <News />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  harness.getNews.mockResolvedValue({
    status: 'success',
    data: [ARTICLE],
    page: { page_number: 1, page_size: 10, total_records: 1, total_pages: 1 },
  })
  harness.searchSymbols.mockResolvedValue([
    { symbol: 'RELIANCE', name: 'RELIANCE INDUSTRIES LTD', exchange: 'NSE' },
  ])
})

afterEach(() => {
  vi.clearAllMocks()
  useBrokerStore.setState({ capabilities: null, isLoaded: false })
})

describe('News', () => {
  it('asks nothing and explains why when another broker is logged in', () => {
    loginAs('zerodha')

    renderPage()

    expect(screen.getByText(/only while you are logged in with Upstox/)).toBeInTheDocument()
    expect(harness.getNews).not.toHaveBeenCalled()
  })

  it('shows holdings news for Upstox, each article opening in a new tab', async () => {
    loginAs('upstox')

    renderPage()

    const link = await screen.findByRole('link', { name: ARTICLE.heading })
    expect(link).toHaveAttribute('href', ARTICLE.article_link)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(harness.getNews).toHaveBeenCalledWith({
      category: 'holdings',
      symbols: undefined,
      page_number: 1,
      page_size: 10,
    })
  })

  it('sends the OpenAlgo symbol a trader picks from the search', async () => {
    loginAs('upstox')
    renderPage()
    await screen.findByRole('link', { name: ARTICLE.heading })

    fireEvent.click(screen.getByRole('button', { name: 'Symbols' }))
    fireEvent.change(screen.getByLabelText('Search symbol'), { target: { value: 'relia' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: /RELIANCE INDUSTRIES/ }))

    await waitFor(() =>
      expect(harness.getNews).toHaveBeenLastCalledWith({
        category: 'instrument_keys',
        symbols: [{ symbol: 'RELIANCE', exchange: 'NSE' }],
        page_number: 1,
        page_size: 10,
      })
    )
    expect(harness.searchSymbols).toHaveBeenCalledWith('RELIA', 'NSE')
  })

  it('never adds typed text that the search did not find', async () => {
    loginAs('upstox')
    harness.searchSymbols.mockResolvedValue([])
    renderPage()
    await screen.findByRole('link', { name: ARTICLE.heading })
    fireEvent.click(screen.getByRole('button', { name: 'Symbols' }))
    const box = screen.getByLabelText('Search symbol')

    fireEvent.change(box, { target: { value: 'BSE LIMITED' } })
    expect(await screen.findByText(/Nothing on NSE matches BSE LIMITED/)).toBeInTheDocument()
    fireEvent.keyDown(box, { key: 'Enter' })

    expect(screen.queryByText(/BSE LIMITED NSE/)).not.toBeInTheDocument()
    expect(harness.getNews).not.toHaveBeenCalledWith(
      expect.objectContaining({ category: 'instrument_keys' })
    )
  })

  it('names the symbols the server left out', async () => {
    loginAs('upstox')
    renderPage()
    await screen.findByRole('link', { name: ARTICLE.heading })
    harness.getNews.mockResolvedValue({
      status: 'success',
      data: [ARTICLE],
      page: { page_number: 1, page_size: 10, total_records: 1, total_pages: 1 },
      not_found: ['OLDNAME NSE'],
    })

    fireEvent.click(screen.getByRole('button', { name: 'Symbols' }))
    fireEvent.change(screen.getByLabelText('Search symbol'), { target: { value: 'relia' } })
    fireEvent.mouseDown(await screen.findByRole('option', { name: /RELIANCE INDUSTRIES/ }))

    expect(await screen.findByText(/left out: OLDNAME NSE/)).toBeInTheDocument()
  })

  it("shows the server's sentence when it refuses", async () => {
    loginAs('upstox')
    harness.getNews.mockRejectedValue({
      response: {
        status: 409,
        data: {
          status: 'error',
          message: 'Your Upstox session has ended. Log in to Upstox again.',
        },
      },
    })

    renderPage()

    expect(await screen.findByRole('alert')).toHaveTextContent('Your Upstox session has ended.')
  })
})

describe('formatPublished', () => {
  it('shows an ISO time in IST and leaves other text as it came', () => {
    expect(formatPublished('2025-12-06T11:16:40+05:30')).toMatch(/6 Dec 2025.*11:16.*IST/)
    expect(formatPublished('yesterday')).toBe('yesterday')
    expect(formatPublished(null)).toBe('')
  })
})

describe('tools for a broker', () => {
  it('offers News to Upstox alone and leaves it out of the home page count', () => {
    expect(toolsForBroker('upstox').some((tool) => tool.href === '/news')).toBe(true)
    expect(toolsForBroker('zerodha').some((tool) => tool.href === '/news')).toBe(false)
    expect(toolsForBroker(undefined).some((tool) => tool.href === '/news')).toBe(false)
    expect(toolsForEveryBroker.some((tool) => tool.href === '/news')).toBe(false)
  })
})
