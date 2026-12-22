import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatEntry } from './types'

const api = vi.hoisted(() => ({ chats: vi.fn(), deleteChat: vi.fn() }))
vi.mock('@/api/client', async (orig) => ({ ...(await orig<typeof import('@/api/client')>()), aiApi: api }))

import { ToastProvider } from '@/components/ui/Toast'
import { ChatsPanel, groupChats } from './ChatsPanel'

notifyManager.setNotifyFunction((notify) => act(notify))

const chat = (id: string, title: string, at: Date): ChatEntry => ({ id, title, updated_at: at.toISOString() })
const close = vi.fn()
const Where = () => <p data-testid="where">{useLocation().pathname}</p>

const show = (openChat?: string) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[openChat ? `/ai/${openChat}` : '/ai']}>
        <ToastProvider>
          <Routes>
            <Route path="/ai/:chatId?" element={<ChatsPanel open onClose={close} chatId={openChat} />} />
          </Routes>
          <Where />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )

describe('groupChats', () => {
  it('groups by today, yesterday, this month, then month', () => {
    const now = new Date(2026, 11, 22, 9)
    const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 8)
    const chats = [chat('1', 'a', at(2026, 12, 22)), chat('2', 'b', at(2026, 12, 21)), chat('3', 'c', at(2026, 12, 2)), chat('4', 'd', at(2026, 11, 30)), chat('5', 'e', at(2026, 11, 1)), chat('6', 'f', at(2025, 12, 5))]
    expect(groupChats(chats, now).map((g) => [g.label, g.chats.map((c) => c.id).join()])).toEqual([
      ['Today', '1'],
      ['Yesterday', '2'],
      ['This month', '3'],
      ['November', '4,5'],
      ['December 2025', '6'],
    ])
  })
})

describe('ChatsPanel', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.chats.mockResolvedValue([chat('c1', 'Passport renewal', new Date()), chat('c2', 'Gift ideas', new Date())])
    api.deleteChat.mockResolvedValue(undefined)
  })

  it('lists chats as links and searches them', async () => {
    show('c1')
    const link = await screen.findByRole('link', { name: 'Passport renewal' })
    expect([link.getAttribute('href'), link.getAttribute('aria-current')]).toEqual(['/ai/c1', 'page'])
    fireEvent.click(screen.getByRole('link', { name: 'Gift ideas' }))
    expect(close).toHaveBeenCalled()
    api.chats.mockResolvedValue([])
    fireEvent.change(screen.getByLabelText('Search chats'), { target: { value: 'boiler' } })
    expect(await screen.findByText('No chats with “boiler”.')).toBeTruthy()
    expect(api.chats).toHaveBeenLastCalledWith('boiler')
  })

  it('deleting the open chat leads to the start page', async () => {
    show('c1')
    fireEvent.click(await screen.findByRole('button', { name: 'Delete “Passport renewal”' }))
    expect(api.deleteChat).not.toHaveBeenCalled()
    api.chats.mockResolvedValue([chat('c2', 'Gift ideas', new Date())])
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/ai'))
    expect(api.deleteChat).toHaveBeenCalledWith('c1')
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Passport renewal' })).toBeNull())
  })

  it('deleting another chat stays here, and a failure is said', async () => {
    show('c1')
    fireEvent.click(await screen.findByRole('button', { name: 'Delete “Gift ideas”' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(screen.getByRole('link', { name: 'Gift ideas' })).toBeTruthy()
    api.deleteChat.mockRejectedValue(new TypeError('offline'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete “Gift ideas”' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(/Couldn’t reach dockn/)).toBeTruthy()
    expect(screen.getByTestId('where').textContent).toBe('/ai/c1')
  })
})
