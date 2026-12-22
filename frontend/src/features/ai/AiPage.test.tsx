import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { aHome } from './testData'

const home = vi.fn()
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  aiApi: { home: (tz: string) => home(tz), chat: vi.fn(() => new Promise(() => undefined)), send: vi.fn(() => new Promise(() => undefined)) },
}))
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { first_name: 'Alex', last_name: 'Moreno' } }) }))

import { ToastProvider } from '@/components/ui/Toast'
import AiPage from './AiPage'

const show = (path = '/ai') =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <ToastProvider>
          <Routes>
            <Route path="/ai/:chatId?" element={<AiPage />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )

describe('docknAI start page', () => {
  beforeEach(() => void home.mockReset())

  it('greets the user and offers starters with the real numbers', async () => {
    home.mockResolvedValue(aHome())
    show()
    expect(await screen.findByRole('heading', { name: 'What can I take off your mind, Alex?' })).toBeTruthy()
    expect(home).toHaveBeenCalledWith('Asia/Dubai')
    expect(screen.getByRole('button', { name: /What did I get done today\?/ }).textContent).toContain('3 finished')
    expect(screen.getByRole('button', { name: /Plan the tasks left over/ }).textContent).toContain('2 left over')
    expect(screen.getByRole('button', { name: /Summarise this week in a notebook/ }).textContent).toContain('4 finished')
    expect(screen.getByRole('button', { name: new RegExp(`security vulnerabilities of ${new Date().getFullYear()}`) })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Passport renewal/ }).getAttribute('href')).toBe('/ai/c1')
  })

  it('leaves out starters that have nothing to work with', async () => {
    const settings = { ...aHome().settings, web_search: false }
    home.mockResolvedValue(aHome({ counts: { finished_today: 0, left_over: 0, finished_this_week: 1 }, settings, recent: [] }))
    show()
    await screen.findByRole('button', { name: /What did I get done today/ })
    expect(screen.queryByRole('button', { name: /left over/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /vulnerabilities/ })).toBeNull()
    expect(screen.queryByText('Recent chats')).toBeNull()
  })

  it('shows free users what it does, without a field to type in', async () => {
    home.mockResolvedValue(aHome({ is_pro: false, recent: [] }))
    show()
    expect(await screen.findByText('Comes with Pro.')).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(document.querySelectorAll('input, select, textarea').length).toBe(0)
  })

  it('explains a failed load and tries again', async () => {
    home.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(aHome())
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.getByLabelText('Your message')).toBeTruthy())
  })
})
