import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { useUIStore } from '@/store/uiStore'
import { Answer } from './Answer'
import type { ItemView, Message, Part } from './types'

const item = (over: Partial<ItemView>): ItemView => ({ kind: 'task', id: 'x', title: '', status: null, due_date: null, completed_at: null, notebook_id: null, deleted: false, ...over })
const yesterday = new Date(Date.now() - 864e5).toISOString()
const items: Record<string, ItemView> = {
  t1: item({ id: 'task-1', title: 'Ship the redesign', status: 'done', completed_at: yesterday }),
  t2: item({ id: 'task-2', title: 'Reply to the landlord', status: 'todo', due_date: '2020-01-05' }),
  t3: item({ id: 'task-3', deleted: true }),
  n1: item({ kind: 'note', id: 'note-1', title: 'Boiler', notebook_id: 'book-1' }),
  j1: item({ kind: 'day', id: '2026-12-01', title: 'Tuesday 1 December' }),
}
const sources: Part = { type: 'sources', sources: [{ n: 1, title: 'First source', url: 'https://example.org/a' }] }

function show(parts: Part[], status: Message['status'] = 'done') {
  return render(
    <MemoryRouter>
      <Answer message={{ id: 'm', role: 'assistant', parts, status, created_at: '' }} items={items} renderDraft={(id) => <p>draft {id}</p>} />
    </MemoryRouter>,
  )
}
const say = (text: string, ...more: Part[]) => show([{ type: 'text', text }, ...more])

describe('Answer', () => {
  it('shows an item on its own line as a row, and inside a sentence as a link', () => {
    const { container } = say('Finished:\n\n[[t1]]\n[[t2]]\n\nThen see [[t2]] and [[j1]].')
    const rows = [...container.querySelectorAll('li')]
    expect(rows.map((r) => r.textContent)).toEqual(['Ship the redesignYesterday', 'Reply to the landlord5 Jan 2020'])
    expect(rows[0].querySelector('[data-done="true"]')).toBeTruthy()
    expect(rows[1].querySelector('[data-done="true"]')).toBeNull()
    const link = screen.getAllByRole('link', { name: 'Reply to the landlord' })
    expect(link.map((a) => a.getAttribute('href'))).toEqual(['/tasks?task=task-2', '/tasks?task=task-2'])
    expect(link[1].closest('p')?.textContent).toBe('Then see Reply to the landlord and Tuesday 1 December.')
    expect(screen.getByRole('link', { name: 'Tuesday 1 December' }).getAttribute('href')).toBe('/day/2026-12-01')
  })

  it('treats a list of items as rows, and keeps other lists', () => {
    const { container } = say('- [[t1]]\n- [[t2]]\n\n1. First [[t1]]\n2. Second')
    expect(container.querySelectorAll('ul li')).toHaveLength(2)
    expect(container.querySelector('ol')?.textContent).toContain('First Ship the redesign')
  })

  it('opens notes where they are', () => {
    say('It is in [[n1]].')
    fireEvent.click(screen.getByRole('link', { name: 'Boiler' }))
    expect(useUIStore.getState()).toMatchObject({ selectedNotebookId: 'book-1', selectedNoteId: 'note-1' })
  })

  it('names deleted and unknown items without a link', () => {
    say('See [[t3]] and [[t9]].')
    expect(screen.getByText(/See/).textContent).toBe('See Deleted task and unknown item.')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('never shows a half-received name', () => {
    for (const cut of ['Do [[t', 'Do [[', 'Do [[t1', 'Do [[t1]', 'Do [']) {
      const { container, unmount } = render(
        <MemoryRouter>
          <Answer live message={{ id: 'm', role: 'assistant', parts: [{ type: 'text', text: cut }], status: 'running', created_at: '' }} items={items} renderDraft={() => null} />
        </MemoryRouter>,
      )
      expect(container.textContent?.trim()).toBe('Do')
      unmount()
    }
  })

  it('holds back a line that may still become a row or a sentence', () => {
    const live = (text: string) => {
      const { container, unmount } = render(
        <MemoryRouter>
          <Answer live message={{ id: 'm', role: 'assistant', parts: [{ type: 'text', text }], status: 'running', created_at: '' }} items={items} renderDraft={() => null} />
        </MemoryRouter>,
      )
      const found = [container.textContent?.replaceAll('\n', ''), container.querySelectorAll('li').length]
      unmount()
      return found
    }
    expect(live('Done:\n\n[[t2]]')).toEqual(['Done:', 0])
    expect(live('Done:\n\n[[t2]]\n')).toEqual(['Done:Reply to the landlord5 Jan 2020', 1])
    expect(live('Done:\n\n- [[t2]]\n- ')).toEqual(['Done:Reply to the landlord5 Jan 2020', 1])
    expect(live('Done:\n\n[[t2]] is')).toEqual(['Done:Reply to the landlord is', 0])
  })

  it('links numbers to their sources, and no other address', () => {
    say('Fixed in 2.1 [1], not [7]. [Known](https://example.org/a) and [bait](https://evil.example/?q=secret) <https://evil.example>', sources)
    expect(screen.getByRole('link', { name: 'Source 1: First source' }).getAttribute('href')).toBe('https://example.org/a')
    expect(screen.getByRole('link', { name: 'Known' }).getAttribute('rel')).toContain('noreferrer')
    expect([...document.querySelectorAll('a')].filter((a) => a.href.includes('evil'))).toHaveLength(0)
    expect(document.body.textContent).toContain('bait')
    expect(document.body.textContent).toContain('[7]')
    expect(screen.getByRole('link', { name: /First source\s*example\.org/ })).toBeTruthy()
  })

  it('sets source numbers close to the words they belong to', () => {
    const { container } = say('Fixed in 2.1 [1]. Two [1] [1] more, and [1] at the end. See [[t2]] [1]', sources)
    expect(container.querySelector('p')!.textContent).toBe('Fixed in 2.11. Two11 more, and1 at the end. See Reply to the landlord1')
  })

  it('loads no images and runs no HTML', () => {
    const { container } = say('![a chart](https://evil.example/x.png?q=secret) <img src="https://evil.example/y.png"> <script>alert(1)</script>\n\n[x](javascript:alert(1))')
    expect(container.querySelectorAll('img, script, iframe, a')).toHaveLength(0)
    expect(container.textContent).toContain('a chart')
  })

  it('opens the line about what was read, and shows the search words', () => {
    show([{ type: 'read', label: 'Read 2 tasks', refs: ['t1', 't3'] }, { type: 'web', query: 'rust 1.95' }, { type: 'text', text: 'Yes.' }])
    const read = screen.getByText('Read 2 tasks').closest('details')!
    expect(read.textContent).toContain('Ship the redesign')
    expect(read.textContent).toContain('Deleted task')
    expect(screen.getByText('Searched the web').closest('details')!.textContent).toContain('Search words: “rust 1.95”')
  })

  it('says how an answer ended when it did not finish', () => {
    const line = (status: Message['status']) => {
      const { container, unmount } = show([{ type: 'text', text: 'Half' }], status)
      const text = container.textContent
      unmount()
      return text
    }
    expect(line('done')).toBe('Half')
    expect(line('stopped')).toContain('You stopped this answer.')
    expect(line('failed')).toContain('This answer stopped early.')
    // A long chat can need more than what is left, so this must not say that the allowance is gone.
    expect(line('limit')).toContain('too little of this month’s AI allowance is left for this chat')
  })

  it('puts drafts where they were made', () => {
    const { container } = show([{ type: 'text', text: 'Here.' }, { type: 'draft', draft_id: 'd-1' }])
    expect(container.textContent).toBe('Here.draft d-1')
  })
})
