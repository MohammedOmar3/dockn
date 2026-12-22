import { render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { aHome } from '@/features/ai/testData'
import App from './App'

describe('old addresses', () => {
  afterEach(() => void vi.unstubAllGlobals())

  it('/chat leads to /ai', async () => {
    const user = { id: 'u1', first_name: 'Alex', last_name: 'Moreno', email: 'a@example.com', created_at: '', theme: 'lyngen', mode: 'dark', cover: null, is_pro: true }
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    vi.stubGlobal('fetch', vi.fn(async (url: string) => json(url.includes('/auth/me') ? user : url.includes('/ai/home') ? aHome() : [])))
    window.history.pushState(null, '', '/chat')
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe('/ai'))
    await waitFor(() => expect(document.title).toBe('docknAI · dockn'))
  })
})
