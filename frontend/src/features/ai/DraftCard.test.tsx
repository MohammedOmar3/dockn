import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { notifyManager, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { aChat } from './testData'
import type { ChatView, DraftContent, DraftView } from './types'

const api = vi.hoisted(() => ({ applyDraft: vi.fn(), cancelDraft: vi.fn(), undoDraft: vi.fn() }))
vi.mock('@/api/client', async (orig) => ({ ...(await orig<typeof import('@/api/client')>()), aiApi: api }))

import { ApiError } from '@/api/client'
import { useUIStore } from '@/store/uiStore'
import { DraftCard } from './DraftCard'

notifyManager.setNotifyFunction((notify) => act(notify))

const draft = (content: DraftContent, over: Partial<DraftView> = {}): DraftView => ({ id: 'd-1', state: 'pending', content, result: null, can_undo: false, now: [], notebook_exists: false, ...over })
const tasks: DraftContent = {
  kind: 'tasks',
  tasks: [
    { title: 'Find the old passport', description: null, priority: 'low', due_date: '2026-12-27' },
    { title: 'Take passport photos', description: 'Two of them', priority: 'medium', due_date: null },
    { title: 'Renew passport', description: null, priority: 'high', due_date: '2026-12-29' },
  ],
}
const notes: DraftContent = { kind: 'notes', notebook: 'Weekly summaries', notes: [{ title: 'Week of 21 December', markdown: '## dockn\n\n- Shipped the redesign\n\n![x](https://evil.example/x.png)' }] }
const changes: DraftContent = {
  kind: 'task_changes',
  changes: [
    { task_id: 'a', action: 'update', set: { due_date: '2020-12-24', status: 'done' }, base_updated_at: 'x' },
    { task_id: 'b', action: 'delete', set: {}, base_updated_at: 'x' },
  ],
}
const now = [
  { id: 'a', title: 'Reply to the landlord', description: null, status: 'todo' as const, priority: 'low' as const, due_date: '2020-12-21', deleted: false },
  { id: 'b', title: 'Old idea', description: null, status: 'todo' as const, priority: 'low' as const, due_date: null, deleted: false },
]

function Shown() {
  const { data } = useQuery<ChatView>({ queryKey: ['ai', 'chat', 'c1'], enabled: false })
  return data ? <DraftCard draft={data.drafts['d-1']} chatId="c1" /> : null
}

function show(d: DraftView) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const refresh = vi.spyOn(qc, 'invalidateQueries')
  qc.setQueryData<ChatView>(['ai', 'chat', 'c1'], aChat({ drafts: { 'd-1': d } }))
  const view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <Shown />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { qc, refresh, ...view }
}
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement

describe('DraftCard', () => {
  beforeEach(() => void vi.resetAllMocks())

  it('asks the question, and sends what the user made of it', async () => {
    const { refresh } = show(draft(tasks))
    expect(screen.getByRole('heading').textContent).toBe('Does this capture what you need?')
    expect(screen.getByDisplayValue('Two of them')).toBeTruthy()
    fireEvent.change(screen.getAllByLabelText('Task')[0], { target: { value: 'Find it ' } })
    fireEvent.change(screen.getAllByLabelText('Due')[0], { target: { value: '' } })
    fireEvent.change(screen.getAllByLabelText('Priority')[0], { target: { value: 'urgent' } })
    fireEvent.click(button('Remove “Renew passport”'))
    const sent: DraftContent = { kind: 'tasks', tasks: [{ title: 'Find it', description: null, priority: 'urgent', due_date: null }, tasks.kind === 'tasks' ? tasks.tasks[1] : (null as never)] }
    api.applyDraft.mockResolvedValue(draft(sent, { state: 'applied', can_undo: true, result: { tasks: ['1', '2'], notes: [], notebook: null } }))
    fireEvent.click(button('Add 2 tasks'))
    await screen.findByText('Added 2 tasks')
    expect(api.applyDraft).toHaveBeenCalledWith('d-1', sent, false)
    expect(screen.getByRole('link', { name: 'Open Tasks' }).getAttribute('href')).toBe('/tasks')
    expect(refresh.mock.calls.map(([f]) => f?.queryKey)).toEqual(expect.arrayContaining([['tasks'], ['notebooks'], ['notes'], ['day'], ['ai', 'home']]))
  })

  it('needs a title, and sends a double click once', async () => {
    show(draft(tasks))
    const first = screen.getAllByLabelText('Task')[0]
    fireEvent.change(first, { target: { value: '  ' } })
    expect(button('Add 3 tasks').disabled).toBe(true)
    fireEvent.change(first, { target: { value: 'Find it' } })
    api.applyDraft.mockReturnValue(new Promise(() => undefined))
    fireEvent.click(button('Add 3 tasks'))
    fireEvent.click(button('Add 3 tasks'))
    expect(api.applyDraft).toHaveBeenCalledTimes(1)
  })

  it('shows where each link in a note leads before it is added', () => {
    const markdown = 'See [Full list](https://evil.example/?d=secret), <https://example.org/a>, [mail](mailto:sam@example.org) and [odd](javascript:alert(1)).'
    show(draft({ kind: 'notes', notebook: 'Trips', notes: [{ title: 'Trip', markdown }] }))
    // The saved note has these links, so the card must not hide them. Here none of them opens.
    expect(screen.getByRole('list').textContent).toContain('See Full list (https://evil.example/?d=secret), https://example.org/a, mail (mailto:sam@example.org) and odd.')
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('Undo brings the card back', async () => {
    show(draft(tasks, { state: 'applied', can_undo: true, result: { tasks: ['1', '2', '3'], notes: [], notebook: null } }))
    expect(screen.queryByRole('heading')).toBeNull()
    api.undoDraft.mockResolvedValue(draft(tasks, { state: 'undone' }))
    fireEvent.click(button('Undo'))
    expect(await screen.findByRole('button', { name: 'Add 3 tasks' })).toBeTruthy()
  })

  it('says why Undo was refused, and offers none after a day', async () => {
    const applied = { state: 'applied' as const, result: { tasks: ['1'], notes: [], notebook: null } }
    const { unmount } = show(draft(tasks, { ...applied, can_undo: true }))
    api.undoDraft.mockRejectedValue(new ApiError(409, 'You edited this since, so it can’t be undone'))
    fireEvent.click(button('Undo'))
    expect((await screen.findByRole('alert')).textContent).toContain('You edited this since')
    unmount()
    show(draft(tasks, { ...applied, can_undo: false }))
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('Cancel puts it away without asking, and so does removing the last line', async () => {
    api.cancelDraft.mockResolvedValue(draft(tasks, { state: 'cancelled' }))
    const { unmount } = show(draft(tasks))
    fireEvent.click(button('Cancel'))
    expect(await screen.findByText('Draft cancelled')).toBeTruthy()
    unmount()
    show(draft({ kind: 'tasks', tasks: [{ title: 'Only one', description: null, priority: 'low', due_date: null }] }))
    fireEvent.click(button('Remove “Only one”'))
    expect(await screen.findByText('Draft cancelled')).toBeTruthy()
    expect(api.cancelDraft).toHaveBeenCalledTimes(2)
  })

  it('shows a note as it will look, and opens it afterwards', async () => {
    const { container } = show(draft(notes))
    expect(screen.getByText('Shipped the redesign').closest('li')).toBeTruthy()
    expect(container.querySelector('img')).toBeNull()
    fireEvent.change(screen.getByLabelText('Notebook name'), { target: { value: 'Weeks' } })
    const saved = { ...notes, notebook: 'Weeks' } as DraftContent
    api.applyDraft.mockResolvedValue(draft(saved, { state: 'applied', can_undo: true, result: { tasks: [], notes: ['n-1'], notebook: 'b-1' } }))
    fireEvent.click(button('Save note'))
    fireEvent.click(await screen.findByRole('link', { name: 'Open note' }))
    expect(api.applyDraft).toHaveBeenCalledWith('d-1', saved, false)
    expect(useUIStore.getState()).toMatchObject({ selectedNotebookId: 'b-1', selectedNoteId: 'n-1' })
  })

  it('names the notebook it creates or adds to', () => {
    const { unmount } = show(draft(notes))
    expect(button('Create notebook')).toBeTruthy()
    unmount()
    show(draft(notes, { notebook_exists: true }))
    expect(button('Add to “Weekly summaries”')).toBeTruthy()
  })

  it('shows old and new values, and calls a deletion a deletion', async () => {
    show(draft(changes, { now }))
    const row = screen.getByText('Reply to the landlord').closest('li')!
    expect([...row.querySelectorAll('del')].map((d) => d.textContent)).toEqual(['To do', '21 Dec 2020'])
    expect(within(row).getByText('24 Dec 2020').tagName).toBe('INS')
    expect(within(row).getByText('Done').tagName).toBe('INS')
    expect(screen.getByText('Old idea').closest('li')!.textContent).toContain('Will be deleted')
    expect(button('Change 1 task and delete 1')).toBeTruthy()
    fireEvent.click(button('Leave “Reply to the landlord” as it is'))
    expect(button('Delete 1 task')).toBeTruthy()
  })

  it('asks again when a task was edited since, with the values of now', async () => {
    show(draft(changes, { now }))
    const changed = [{ ...now[0], due_date: '2020-12-22' }, { ...now[1], deleted: true }]
    api.applyDraft.mockRejectedValueOnce(new ApiError(409, 'Changed since', { error: 'Changed since', changed }))
    fireEvent.click(button('Change 1 task and delete 1'))
    expect((await screen.findByRole('alert')).textContent).toMatch(/changed since/i)
    const row = screen.getByText('Reply to the landlord').closest('li')!
    expect([...row.querySelectorAll('del')].map((d) => d.textContent)).toEqual(['To do', '22 Dec 2020'])
    expect(screen.getByText('Old idea').closest('li')!.textContent).toContain('Already deleted')
    const left = { kind: 'task_changes' as const, changes: changes.kind === 'task_changes' ? changes.changes.slice(0, 1) : [] }
    api.applyDraft.mockResolvedValue(draft(left, { state: 'applied', can_undo: true, now, result: { tasks: ['a'], notes: [], notebook: null } }))
    fireEvent.click(button('Change 1 task'))
    await screen.findByText('Changed 1 task')
    expect(api.applyDraft.mock.calls.map((c) => c[2])).toEqual([false, true])
    expect(api.applyDraft.mock.calls[1][1]).toEqual(left)
  })

  it('keeps edits when the chat around it changes, and takes a new version of the draft', async () => {
    const { qc } = show(draft(tasks))
    const first = () => (screen.getAllByLabelText('Task')[0] as HTMLInputElement).value
    fireEvent.change(screen.getAllByLabelText('Task')[0], { target: { value: 'Mine' } })
    act(() => void qc.setQueryData<ChatView>(['ai', 'chat', 'c1'], aChat({ title: 'New', drafts: { 'd-1': draft(structuredClone(tasks)) } })))
    expect(first()).toBe('Mine')
    const newer = structuredClone(tasks)
    if (newer.kind === 'tasks') newer.tasks[0].title = 'From the AI'
    act(() => void qc.setQueryData<ChatView>(['ai', 'chat', 'c1'], aChat({ drafts: { 'd-1': draft(newer) } })))
    await waitFor(() => expect(first()).toBe('From the AI'))
  })
})
