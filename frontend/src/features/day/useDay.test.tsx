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

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>

describe('useDay', () => {
  it('creates the log on first save, then updates it', async () => {
    const { result } = renderHook(() => useDay('2026-12-21'), { wrapper })
    await waitFor(() => expect(result.current.ready).toBe(true))
    const doc = { v: 2 as const, entries: [{ id: 'a', at: '2026-12-21T09:00:00.000Z', type: 'photo' as const, uploadId: 'u1', caption: '' }] }
    await act(async () => { await result.current.saveNow(doc) })
    expect(create).toHaveBeenCalledWith({ log_date: '2026-12-21', content: doc })
    await act(async () => { await result.current.saveNow({ ...doc, entries: [] }) })
    expect(update).toHaveBeenCalledWith('log-1', { content: { ...doc, entries: [] } })
    expect(result.current.status).toBe('saved')
  })
})
