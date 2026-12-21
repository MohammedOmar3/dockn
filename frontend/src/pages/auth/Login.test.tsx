import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'

const login = vi.fn(async () => { throw new ApiError(401, 'Invalid credentials') })
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ login }) }))
vi.mock('@/themes/ThemeProvider', () => ({ useAppearance: () => ({ theme: 'lyngen', cover: null }) }))

import Login from './Login'

describe('Login', () => {
  it('shows the mismatch alert and focuses email on a 401', async () => {
    render(<MemoryRouter><Login /></MemoryRouter>)
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'alex@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('That email and password don’t match an account. Check both and try again.'))
    expect(document.activeElement).toBe(screen.getByLabelText('Email'))
  })
})
