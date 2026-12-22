import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { aHome } from '@/features/ai/testData'

const update = vi.fn()
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  preferencesApi: { update: (...a: unknown[]) => update(...a) },
  aiApi: { home: async () => aHome({ is_pro: false }) },
}))
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', first_name: 'Alex', last_name: 'Moreno', email: 'alex@example.com', created_at: '', theme: 'lyngen', mode: 'dark', cover: null, is_pro: false },
    updateUser: vi.fn(),
  }),
}))

import { ToastProvider } from '@/components/ui/Toast'
import { ThemeProvider } from '@/themes/ThemeProvider'
import { SettingsDialog } from './SettingsDialog'

function renderAt(url: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <ToastProvider>
          <ThemeProvider>
            <SettingsDialog />
          </ThemeProvider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('SettingsDialog', () => {
  beforeEach(() => {
    update.mockReset()
    delete document.documentElement.dataset.theme
  })

  it('opens on the tab named in the URL', () => {
    renderAt('/today?settings=appearance')
    expect(screen.getByRole('heading', { name: 'Appearance' })).toBeTruthy()
  })

  it('previews a Pro theme without saving it, then restores on close', () => {
    renderAt('/today?settings=appearance')
    fireEvent.click(screen.getByRole('radio', { name: /Baikal/ }))
    expect(screen.getByText('Baikal comes with Pro.')).toBeTruthy()
    expect(document.documentElement.dataset.theme).toBe('baikal')
    expect(update).not.toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'Close settings' })[0])
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })

  it('has a tab for docknAI', async () => {
    renderAt('/today?settings=ai')
    expect(screen.getByRole('tab', { name: 'AI' }).getAttribute('aria-selected')).toBe('true')
    expect(await screen.findByText('Comes with Pro.')).toBeTruthy()
  })

  it('stays closed without the URL parameter', () => {
    renderAt('/today')
    expect(screen.queryByRole('heading', { name: 'Appearance' })).toBeNull()
  })
})
