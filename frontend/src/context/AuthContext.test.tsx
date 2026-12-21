import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  authApi: { me: vi.fn(async () => ({ id: 'u1', first_name: 'Alex', last_name: 'Moreno', email: 'a@example.com', created_at: '', theme: 'lyngen', mode: 'dark', cover: null, is_pro: false })) },
}))

import { AuthProvider, useAuth } from './AuthContext'

function Who() {
  const { user, isLoading } = useAuth()
  return <p>{isLoading ? 'loading' : user ? `${user.first_name} ${user.last_name}` : 'nobody'}</p>
}

describe('AuthProvider', () => {
  it('reads the signed-in user from /me, which returns the user itself', async () => {
    render(<AuthProvider><Who /></AuthProvider>)
    await waitFor(() => expect(screen.getByText('Alex Moreno')).toBeTruthy())
  })
})
