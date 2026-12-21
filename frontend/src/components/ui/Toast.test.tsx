import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ToastProvider, useToast } from './Toast'

function Fire({ onUndo }: { onUndo: () => void }) {
  const toast = useToast()
  return (
    <>
      <button onClick={() => toast.success('Task moved to today.', { label: 'Undo', onClick: onUndo })}>ok</button>
      <button onClick={() => toast.error('Couldn’t save.')}>bad</button>
    </>
  )
}

describe('toasts', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('shows the message with its action as a status', () => {
    render(<ToastProvider><Fire onUndo={() => {}} /></ToastProvider>)
    fireEvent.click(screen.getByText('ok'))
    expect(screen.getByRole('status').textContent).toContain('Task moved to today.')
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy()
  })

  it('runs the action and dismisses', () => {
    const undo = vi.fn()
    render(<ToastProvider><Fire onUndo={undo} /></ToastProvider>)
    fireEvent.click(screen.getByText('ok'))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(undo).toHaveBeenCalledOnce()
    expect(screen.queryByText('Task moved to today.')).toBeNull()
  })

  it('dismisses itself after five seconds', () => {
    render(<ToastProvider><Fire onUndo={() => {}} /></ToastProvider>)
    fireEvent.click(screen.getByText('ok'))
    act(() => { vi.advanceTimersByTime(5100) })
    expect(screen.queryByText('Task moved to today.')).toBeNull()
  })

  it('announces errors as alerts', () => {
    render(<ToastProvider><Fire onUndo={() => {}} /></ToastProvider>)
    fireEvent.click(screen.getByText('bad'))
    expect(screen.getByRole('alert').textContent).toContain('Couldn’t save.')
  })
})
