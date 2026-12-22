import { act, renderHook, waitFor } from '@testing-library/react'
import { notifyManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aChat } from './testData'
import type { ChatView, Message } from './types'

const api = vi.hoisted(() => ({ chat: vi.fn(), send: vi.fn(), stop: vi.fn() }))
vi.mock('@/api/client', async (orig) => ({ ...(await orig<typeof import('@/api/client')>()), aiApi: api }))

import { sendMessage, stopAllRuns, useChat } from './useChat'

notifyManager.setNotifyFunction((notify) => act(notify))

/** An answer that the test sends piece by piece. */
function stream() {
  let control!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (control = c) })
  return {
    response: new Response(body),
    send: (event: string, data: unknown) => act(async () => control.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))),
    drop: () => act(async () => control.error(new TypeError('network'))),
  }
}

const said = (id: string, role: Message['role'], text: string, status: Message['status'] = 'done'): Message => ({ id, role, parts: text ? [{ type: 'text', text }] : [], status, created_at: '2026-12-22T10:00:00Z' })
const texts = (chat?: ChatView) => chat?.messages.map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : p.type)).join(' '))

function open(chatId: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  return { qc, ...renderHook(({ id }) => useChat(id), { wrapper, initialProps: { id: chatId } }) }
}

describe('useChat', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    api.chat.mockImplementation(async (id: string) => aChat({ id }))
  })
  afterEach(() => {
    stopAllRuns()
    vi.useRealTimers()
  })

  it('shows the message at once, the text as it comes, and then the saved chat', async () => {
    const answer = stream()
    api.send.mockResolvedValue(answer.response)
    const { result } = open('c1')
    await waitFor(() => expect(result.current.chat).toBeTruthy())
    let sent: Promise<boolean>
    act(() => void (sent = result.current.send('And today?')))
    expect(texts(result.current.chat)).toEqual(['What did I finish?', 'Four tasks.', 'And today?'])
    expect(result.current.streaming).toEqual({ text: '', status: 'Thinking' })
    await answer.send('start', { user_message_id: 'm3', message_id: 'm4' })
    await answer.send('status', { label: 'Reading your tasks' })
    await waitFor(() => expect(result.current.streaming?.status).toBe('Reading your tasks'))
    await answer.send('text', { delta: 'Two ' })
    await answer.send('text', { delta: 'more.' })
    await waitFor(() => expect(result.current.streaming).toEqual({ text: 'Two more.', status: null }))
    // Text after another tool call starts a new paragraph.
    await answer.send('status', { label: 'Searching your dockn' })
    await answer.send('text', { delta: 'Done.' })
    await waitFor(() => expect(result.current.streaming?.text).toBe('Two more.\n\nDone.'))
    const saved = aChat({ messages: [said('m3', 'user', 'And today?'), said('m4', 'assistant', 'Two more. Done.')] })
    await answer.send('done', { chat: saved })
    await waitFor(() => expect(result.current.streaming).toBeNull())
    expect(result.current.chat).toEqual(saved)
    expect(await sent!).toBe(true)
    expect(api.chat).toHaveBeenCalledTimes(1)
  })

  it('takes over what the server saved so far, and shows no text twice', async () => {
    const answer = stream()
    api.send.mockResolvedValue(answer.response)
    const { result } = open('c1')
    await waitFor(() => expect(result.current.chat).toBeTruthy())
    act(() => void result.current.send('And today?'))
    await answer.send('text', { delta: 'Let me look.' })
    await answer.send('saved', { chat: aChat({ messages: [said('m3', 'user', 'And today?'), said('m4', 'assistant', 'Let me look.', 'running')] }) })
    await waitFor(() => expect(result.current.streaming).toEqual({ text: '', status: 'Thinking' }))
    expect(texts(result.current.chat)).toEqual(['And today?', 'Let me look.'])
    await answer.send('text', { delta: 'Two.' })
    await waitFor(() => expect(result.current.streaming).toEqual({ text: 'Two.', status: null }))
    expect(api.chat).toHaveBeenCalledTimes(1)
  })

  it('a dropped connection loads the chat and waits for the answer, without sending twice', async () => {
    const answer = stream()
    api.send.mockResolvedValue(answer.response)
    const { result } = open('c1')
    await waitFor(() => expect(result.current.chat).toBeTruthy())
    act(() => void result.current.send('And today?'))
    await answer.send('text', { delta: 'Two' })
    api.chat.mockResolvedValueOnce(aChat({ messages: [said('m3', 'user', 'And today?'), said('m4', 'assistant', '', 'running')] }))
    api.chat.mockResolvedValue(aChat({ messages: [said('m3', 'user', 'And today?'), said('m4', 'assistant', 'Two more.')] }))
    await answer.drop()
    await waitFor(() => expect(result.current.waiting).toBe(true))
    await waitFor(() => expect(texts(result.current.chat)).toEqual(['And today?', 'Two more.']), { timeout: 4000 })
    expect(result.current.waiting).toBe(false)
    expect(api.send).toHaveBeenCalledTimes(1)
  })

  it('opening a chat that is still being answered waits for it', async () => {
    api.chat.mockResolvedValueOnce(aChat({ messages: [said('m1', 'user', 'Hi'), said('m2', 'assistant', '', 'running')] }))
    const { result } = open('c1')
    await waitFor(() => expect(result.current.waiting).toBe(true))
    await waitFor(() => expect(texts(result.current.chat)).toEqual(['What did I finish?', 'Four tasks.']), { timeout: 4000 })
  })

  it('a refused message comes back with the reason', async () => {
    const refuse = (status: number, error: string) => api.send.mockResolvedValueOnce(new Response(JSON.stringify({ error }), { status }))
    const { result } = open('c1')
    await waitFor(() => expect(result.current.chat).toBeTruthy())
    for (const [status, reason] of [[409, 'The last answer is still being written'], [429, 'That’s a lot of messages.']] as const) {
      refuse(status, reason)
      await act(async () => expect(await result.current.send('Hello')).toBe(false))
      expect(result.current.error).toBe(reason)
      expect(texts(result.current.chat)).toEqual(['What did I finish?', 'Four tasks.'])
    }
    // Never reached the server.
    api.send.mockRejectedValueOnce(new TypeError('offline'))
    await act(async () => expect(await result.current.send('Hello')).toBe(false))
    expect(result.current.error).toMatch(/Couldn’t reach dockn/)
    // Over the limit.
    const answer = stream()
    api.send.mockResolvedValueOnce(answer.response)
    let sent: Promise<boolean>
    act(() => void (sent = result.current.send('Hello')))
    await answer.send('error', { code: 'limit', message: 'You’ve used this month’s AI allowance.' })
    await act(async () => expect(await sent!).toBe(false))
    expect(result.current.streaming).toBeNull()
  })

  it('a lost reply to a message that did arrive is not an error', async () => {
    const { result } = open('c1')
    await waitFor(() => expect(result.current.chat).toBeTruthy())
    api.send.mockRejectedValueOnce(new TypeError('network'))
    const before = aChat().messages
    api.chat.mockResolvedValue(aChat({ messages: [...before, said('m3', 'user', 'Hello'), said('m4', 'assistant', 'Hi')] }))
    await act(async () => expect(await result.current.send('Hello')).toBe(true))
    expect(texts(result.current.chat)).toEqual(['What did I finish?', 'Four tasks.', 'Hello', 'Hi'])
    expect(result.current.error).toBeNull()
  })

  it('an answer only ever appears in its own chat, and is still there on return', async () => {
    const answer = stream()
    api.send.mockResolvedValue(answer.response)
    const { result, rerender, qc } = open('c1')
    await waitFor(() => expect(result.current.chat).toBeTruthy())
    act(() => void result.current.send('And today?'))
    rerender({ id: 'c2' })
    await answer.send('text', { delta: 'For c1' })
    await waitFor(() => expect(result.current.chat?.id).toBe('c2'))
    expect(result.current.streaming).toBeNull()
    expect(texts(result.current.chat)).toEqual(['What did I finish?', 'Four tasks.'])
    rerender({ id: 'c1' })
    await waitFor(() => expect(result.current.streaming?.text).toBe('For c1'))
    await answer.send('done', { chat: aChat({ title: 'Finished' }) })
    await waitFor(() => expect(qc.getQueryData<ChatView>(['ai', 'chat', 'c1'])?.title).toBe('Finished'))
  })

  it('a new chat starts empty instead of asking the server for it', async () => {
    const answer = stream()
    api.send.mockResolvedValue(answer.response)
    const qc = new QueryClient()
    void sendMessage(qc, 'new', 'First words')
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    const { result } = renderHook(() => useChat('new'), { wrapper })
    expect(texts(result.current.chat)).toEqual(['First words'])
    expect(api.chat).not.toHaveBeenCalled()
    act(() => void result.current.stop())
    expect(api.stop).toHaveBeenCalledWith('new')
  })

  it('signing out stops listening and writes nothing more', async () => {
    const answer = stream()
    api.send.mockResolvedValue(answer.response)
    const { result, qc } = open('c1')
    await waitFor(() => expect(result.current.chat).toBeTruthy())
    act(() => void result.current.send('Secret'))
    act(() => {
      stopAllRuns()
      qc.clear()
    })
    await answer.send('done', { chat: aChat({ title: 'Secret' }) })
    expect(result.current.streaming).toBeNull()
    expect(qc.getQueryData<ChatView>(['ai', 'chat', 'c1'])?.title).not.toBe('Secret')
  })

  it('signing out while a refusal is still arriving brings no chat back', async () => {
    let body!: ReadableStreamDefaultController<Uint8Array>
    api.send.mockResolvedValue(new Response(new ReadableStream<Uint8Array>({ start: (c) => void (body = c) }), { status: 401 }))
    const qc = new QueryClient()
    qc.setQueryData<ChatView>(['ai', 'chat', 'c1'], aChat({ title: 'Secret' }))
    const sent = sendMessage(qc, 'c1', 'More')
    // The refusal has begun, and its words are on their way.
    await new Promise((r) => setTimeout(r, 20))
    stopAllRuns()
    qc.clear()
    body.enqueue(new TextEncoder().encode('{"error":"Unauthorized"}'))
    body.close()
    expect(await sent).toBe(true)
    expect(qc.getQueryData(['ai', 'chat', 'c1'])).toBeUndefined()
  })
})
