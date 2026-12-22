import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const create = vi.fn(async (_: unknown) => ({}))
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  tasksApi: { list: vi.fn(async () => []), create: (b: unknown) => create(b) },
}))

import { ToastProvider } from '@/components/ui/Toast'
import Tasks from './Tasks'

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ToastProvider>
          <Tasks />
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )

describe('Tasks', () => {
  beforeEach(() => void create.mockClear())

  // The dialog's button once had type="button", so clicking it did nothing.
  it('the button in the New task dialog creates the task', async () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'New task' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Ship the fix' } })
    const button = screen.getByRole('button', { name: 'Add task' }) as HTMLButtonElement
    expect(button.type).toBe('submit')
    fireEvent.click(button)
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ title: 'Ship the fix' })))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('Escape closes the dialog without creating anything', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: 'New task' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(create).not.toHaveBeenCalled()
  })
})
