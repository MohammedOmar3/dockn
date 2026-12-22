import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Composer } from './Composer'

const box = () => screen.getByLabelText('Your message') as HTMLTextAreaElement
const type = (value: string) => fireEvent.change(box(), { target: { value } })

describe('Composer', () => {
  it('Enter sends the trimmed text and empties the field', () => {
    const send = vi.fn()
    render(<Composer onSend={send} />)
    type('  Plan my week ')
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(send).toHaveBeenCalledWith('Plan my week')
    expect(box().value).toBe('')
  })

  it('does not send on Shift+Enter, while composing, or when empty', () => {
    const send = vi.fn()
    render(<Composer onSend={send} />)
    type('  ')
    fireEvent.keyDown(box(), { key: 'Enter' })
    type('Hei')
    expect(fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true })).toBe(true)
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true })
    expect(send).not.toHaveBeenCalled()
    expect(box().value).toBe('Hei')
  })

  it('offers Stop while an answer is written, and keeps what is typed', () => {
    const send = vi.fn()
    const stop = vi.fn()
    render(<Composer onSend={send} onStop={stop} running />)
    type('Next question')
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(send).not.toHaveBeenCalled()
    expect(box().value).toBe('Next question')
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(stop).toHaveBeenCalled()
  })

  it('puts the text back when it could not be sent', async () => {
    render(<Composer onSend={async () => false} />)
    type('Hello')
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(box().value).toBe('')
    await waitFor(() => expect(box().value).toBe('Hello'))
  })
})
