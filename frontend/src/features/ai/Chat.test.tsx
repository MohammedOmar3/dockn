import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aChat, aHome } from './testData'

const api = vi.hoisted(() => ({ home: vi.fn(), chat: vi.fn(), send: vi.fn(), stop: vi.fn(), chats: vi.fn() }))
vi.mock('@/api/client', async (orig) => ({ ...(await orig<typeof import('@/api/client')>()), aiApi: api }))
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { first_name: 'Alex', last_name: 'Moreno' } }) }))

import { ApiError } from '@/api/client'
import { ToastProvider } from '@/components/ui/Toast'
import AiPage from './AiPage'
import { stopAllRuns } from './runs'

notifyManager.setNotifyFunction((notify) => act(notify))

const show = (path: string) =>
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

const events = (...list: [string, unknown][]) => {
  let control!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (control = c) })
  const push = (event: string, data: unknown) => control.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
  list.forEach(([e, d]) => push(e, d))
  return { response: new Response(body), push: (e: string, d: unknown) => act(async () => push(e, d)) }
}
const box = () => screen.getByLabelText('Your message') as HTMLTextAreaElement

describe('a chat on the page', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.home.mockResolvedValue(aHome())
    api.chats.mockResolvedValue([])
  })
  afterEach(() => stopAllRuns())

  it('a starter opens a new chat, which shows the work, the text, and the saved answer', async () => {
    const answer = events(['status', { label: 'Reading your tasks' }])
    api.send.mockResolvedValue(answer.response)
    show('/ai')
    fireEvent.click(await screen.findByRole('button', { name: /What did I get done today/ }))
    expect(await screen.findByText('What did I get done today?', { selector: 'p' })).toBeTruthy()
    expect((await screen.findAllByText(/Reading your tasks/)).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy()
    const id = api.send.mock.calls[0][0]
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    // After each step the server sends the chat so far: what was read shows, and tasks have their names.
    const items = { t1: { kind: 'task', id: 'x', title: 'Ship it', status: 'done', due_date: null, completed_at: null, notebook_id: null, deleted: false } }
    const [asked, answered] = aChat().messages
    const soFar = aChat({ id, items, messages: [asked, { ...answered, status: 'running', parts: [{ type: 'read', label: 'Read 1 task', refs: ['t1'] }] }] } as never)
    await answer.push('saved', { chat: soFar })
    await answer.push('text', { delta: 'You finished [[t1]] and [[t' })
    const said = await screen.findByText(/You finished/)
    expect(said.textContent).toBe('You finished Ship it and')
    expect(screen.getAllByText('Read 1 task')).toHaveLength(1)
    const done = aChat({ id, messages: [aChat().messages[0], { ...aChat().messages[1], parts: [{ type: 'text', text: 'All of it.' }] }] })
    await answer.push('done', { chat: done })
    expect(await screen.findByText('All of it.', { selector: 'p' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy()
    expect(api.chat).not.toHaveBeenCalled()
    // Read out once, when it is finished.
    expect(screen.getByRole('status').textContent).toBe('All of it.')
  })

  it('a first message that fails leads back to the start with its text', async () => {
    api.send.mockResolvedValue(new Response(JSON.stringify({ error: 'That’s a lot of messages. Wait a minute.' }), { status: 429 }))
    show('/ai')
    await screen.findByRole('heading', { name: /What can I take off your mind/ })
    fireEvent.change(box(), { target: { value: 'Plan my week' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(await screen.findByText('That’s a lot of messages. Wait a minute.')).toBeTruthy()
    await waitFor(() => expect(box().value).toBe('Plan my week'))
    expect(screen.getByRole('heading', { name: /What can I take off your mind/ })).toBeTruthy()
  })

  it('a saved chat shows its messages, and a missing one says so', async () => {
    api.chat.mockResolvedValueOnce(aChat())
    const { unmount } = show('/ai/c1')
    expect(await screen.findByText('Four tasks.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'New' }).getAttribute('href')).toBe('/ai')
    unmount()
    api.chat.mockRejectedValue(new ApiError(404, 'Not found'))
    show('/ai/gone')
    expect(await screen.findByText('This chat isn’t here any more.')).toBeTruthy()
    expect(screen.queryByLabelText('Your message')).toBeNull()
  })

  it('shows a draft only where it was last changed', async () => {
    const [asked, answered] = aChat().messages
    const part = { type: 'draft' as const, draft_id: 'd-1' }
    const content = { kind: 'tasks' as const, tasks: [{ title: 'Pack', description: null, priority: 'low' as const, due_date: null }] }
    const drafts = { 'd-1': { id: 'd-1', state: 'pending' as const, content, result: null, can_undo: false, now: [], notebook_exists: false } }
    api.chat.mockResolvedValue(aChat({ drafts, messages: [asked, { ...answered, parts: [part] }, { ...asked, id: 'm3' }, { ...answered, id: 'm4', parts: [part] }] }))
    show('/ai/c1')
    expect(await screen.findByText('Updated below')).toBeTruthy()
    expect(screen.getAllByText('Does this capture what you need?')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Add 1 task' })).toBeTruthy()
  })

  it('at the limit a notice takes the place of the field, and drafts can still be added', async () => {
    api.home.mockResolvedValue(aHome({ limit_reached: true, percent_used: 100 }))
    const content = { kind: 'tasks' as const, tasks: [{ title: 'Pack', description: null, priority: 'low' as const, due_date: null }] }
    const drafts = { 'd-1': { id: 'd-1', state: 'pending' as const, content, result: null, can_undo: false, now: [], notebook_exists: false } }
    const [asked, answered] = aChat().messages
    api.chat.mockResolvedValue(aChat({ drafts, messages: [asked, { ...answered, parts: [{ type: 'draft', draft_id: 'd-1' }] }] }))
    const { unmount } = show('/ai/c1')
    expect(await screen.findByText('You’ve used this month’s AI allowance.')).toBeTruthy()
    expect(screen.getByText(/starts again on 1 January/)).toBeTruthy()
    expect(screen.queryByLabelText('Your message')).toBeNull()
    expect((screen.getByRole('button', { name: 'Add 1 task' }) as HTMLButtonElement).disabled).toBe(false)
    unmount()
    show('/ai')
    expect(await screen.findByText('You’ve used this month’s AI allowance.')).toBeTruthy()
    expect(screen.queryByLabelText('Your message')).toBeNull()
  })

  it('opens the list of chats', async () => {
    api.chats.mockResolvedValue([{ id: 'c9', title: 'Gift ideas', updated_at: new Date().toISOString() }])
    show('/ai')
    fireEvent.click(await screen.findByRole('button', { name: 'Chats' }))
    expect((await screen.findByRole('link', { name: 'Gift ideas' })).getAttribute('href')).toBe('/ai/c9')
  })

  it('without Pro a chat can be read but not continued', async () => {
    api.home.mockResolvedValue(aHome({ is_pro: false }))
    api.chat.mockResolvedValue(aChat())
    show('/ai/c1')
    expect(await screen.findByText('Four tasks.')).toBeTruthy()
    expect(await screen.findByText(/Comes with Pro/)).toBeTruthy()
    expect(screen.queryByLabelText('Your message')).toBeNull()
  })
})
