import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

const create = vi.fn(async (b: { log_date: string; content: unknown }) => ({ id: 'log-1', log_date: b.log_date, content: b.content, created_at: '', updated_at: '', user_id: 'u' }))
const update = vi.fn(async (id: string, b: { content: unknown }) => ({ id, log_date: '2026-12-21', content: b.content, created_at: '', updated_at: '', user_id: 'u' }))
vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  daysApi: { get: vi.fn(async (date: string) => ({ date, log: null, plan: [], leftovers: [], activity: [] })) },
  logsApi: { create: (b: { log_date: string; content: unknown }) => create(b), update: (id: string, b: { content: unknown }) => update(id, b) },
}))

import { useDay } from './useDay'

const freshWrapper = () => {
  const qc = new QueryClient()
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}
const wrapper = freshWrapper()

describe('useDay', () => {
  it('creates the log on first save, then updates it', async () => {
    const { result } = renderHook(() => useDay('2026-12-21'), { wrapper })
    await waitFor(() => expect(result.current.ready).toBe(true))
    const doc = { v: 2 as const, entries: [{ id: 'a', at: '2026-12-21T09:00:00.000Z', type: 'photo' as const, uploadId: 'u1', caption: '' }] }
    await act(async () => { await result.current.saveNow(() => doc) })
    expect(create).toHaveBeenCalledWith({ log_date: '2026-12-21', content: doc })
    await act(async () => { await result.current.saveNow((d) => ({ ...d, entries: [] })) })
    expect(update).toHaveBeenCalledWith('log-1', { content: { ...doc, entries: [] } })
    expect(result.current.status).toBe('saved')
  })

  it('shows what was just written when the day is opened again', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } })
    const shared = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    const first = renderHook(() => useDay('2026-12-20'), { wrapper: shared })
    await waitFor(() => expect(first.result.current.ready).toBe(true))
    const entry = { id: 'a', at: '2026-12-20T09:00:00.000Z', type: 'text' as const, doc: { type: 'doc' } }
    act(() => first.result.current.change((d) => ({ ...d, entries: [entry] })))
    first.unmount()
    const second = renderHook(() => useDay('2026-12-20'), { wrapper: shared })
    await waitFor(() => expect(second.result.current.ready).toBe(true))
    expect(second.result.current.doc?.entries).toEqual([entry])
  })

  it('keeps typing that is still waiting to save when a photo is added', async () => {
    const { result } = renderHook(() => useDay('2026-12-19'), { wrapper: freshWrapper() })
    await waitFor(() => expect(result.current.ready).toBe(true))
    const text = { id: 't', at: '2026-12-19T09:00:00.000Z', type: 'text' as const, doc: { type: 'doc' } }
    const photo = { id: 'p', at: '2026-12-19T09:01:00.000Z', type: 'photo' as const, uploadId: 'u', caption: '' }
    act(() => result.current.change((d) => ({ ...d, entries: [...d.entries, text] })))
    await act(async () => { await result.current.saveNow((d) => ({ ...d, entries: [...d.entries, photo] })) })
    expect(create).toHaveBeenLastCalledWith({ log_date: '2026-12-19', content: { v: 2, entries: [text, photo] } })
  })
})
