import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { aHome } from './testData'

const api = vi.hoisted(() => ({ home: vi.fn(), saveSettings: vi.fn(), deleteAllChats: vi.fn() }))
vi.mock('@/api/client', async (orig) => ({ ...(await orig<typeof import('@/api/client')>()), aiApi: api }))

import { ToastProvider } from '@/components/ui/Toast'
import { AiPane } from './AiPane'

notifyManager.setNotifyFunction((notify) => act(notify))

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/ai/c1?settings=ai']}>
        <ToastProvider>
          <AiPane onClose={() => undefined} />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
const box = (name: RegExp, role = 'switch') => screen.getByRole(role, { name }) as HTMLInputElement

describe('Settings, AI', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.home.mockResolvedValue(aHome({ percent_used: 38 }))
    api.saveSettings.mockResolvedValue({})
  })

  it('shows how much is used and when it starts again', async () => {
    show()
    expect(await screen.findByText('38% used. Starts again on 1 January.')).toBeTruthy()
    expect(screen.getByRole('meter', { name: 'AI allowance' }).getAttribute('aria-valuenow')).toBe('38')
  })

  it('saves each switch at once, and puts it back if saving fails', async () => {
    show()
    await screen.findByText(/38% used/)
    fireEvent.click(box(/Journal/))
    expect(box(/Journal/).checked).toBe(false)
    await waitFor(() => expect(api.saveSettings).toHaveBeenLastCalledWith({ read_journal: false }))
    api.saveSettings.mockRejectedValueOnce(new TypeError('offline'))
    fireEvent.click(box(/Look things up online/))
    expect(box(/Look things up online/).checked).toBe(false)
    expect(await screen.findByText(/Couldn’t reach dockn/)).toBeTruthy()
    expect(box(/Look things up online/).checked).toBe(true)
    expect(box(/Journal/).checked).toBe(false)
  })

  it('saves the model', async () => {
    show()
    await screen.findByText(/38% used/)
    expect(box(/Fast/, 'radio').checked).toBe(true)
    fireEvent.click(box(/Thorough/, 'radio'))
    expect(box(/Thorough/, 'radio').checked).toBe(true)
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith({ model: 'thorough' }))
  })

  it('asks before deleting all chats', async () => {
    api.deleteAllChats.mockResolvedValue(undefined)
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete all chats' }))
    expect(api.deleteAllChats).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Delete chats' }))
    await waitFor(() => expect(api.deleteAllChats).toHaveBeenCalled())
    expect(await screen.findByText('Chats deleted.')).toBeTruthy()
  })

  it('without Pro says so, and still deletes chats', async () => {
    api.home.mockResolvedValue(aHome({ is_pro: false }))
    show()
    expect(await screen.findByText('Comes with Pro.')).toBeTruthy()
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.getByRole('button', { name: 'Delete all chats' })).toBeTruthy()
  })
})
