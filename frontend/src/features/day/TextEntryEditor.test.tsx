import { act, fireEvent, render, screen } from '@testing-library/react'
import type { JSONContent } from '@tiptap/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { TextEntryEditor } from './TextEntryEditor'

const text = (value: string): JSONContent => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }] })
const noop = () => undefined

beforeAll(() => {
  // jsdom has no layout, which ProseMirror asks for when it scrolls to the cursor.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
})

async function setup(content: JSONContent) {
  const onSubmit = vi.fn()
  await act(async () => {
    render(<TextEntryEditor content={content} autoFocus onChange={noop} onCommand={noop} onPhoto={noop} onSubmit={onSubmit} />)
  })
  return { onSubmit, box: screen.getByRole('textbox') }
}

describe('TextEntryEditor', () => {
  it('Enter finishes the entry instead of breaking the line', async () => {
    const { onSubmit, box } = await setup(text('A thought'))
    fireEvent.keyDown(box, { key: 'Enter', code: 'Enter', keyCode: 13 })
    expect(onSubmit).toHaveBeenCalledWith(text('A thought'))
    expect(box.querySelectorAll('p')).toHaveLength(1)
  })

  it('Shift+Enter does not finish it', async () => {
    const { onSubmit, box } = await setup(text('A thought'))
    fireEvent.keyDown(box, { key: 'Enter', code: 'Enter', keyCode: 13, shiftKey: true })
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('Enter inside a list starts the next item', async () => {
    const { onSubmit, box } = await setup({ type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Milk' }] }] }] }] })
    fireEvent.keyDown(box, { key: 'Enter', code: 'Enter', keyCode: 13 })
    expect(onSubmit).not.toHaveBeenCalled()
  })
})
