import { describe, expect, it } from 'vitest'
import { ApiError } from '@/api/client'
import { apiErrorMessage } from './errors'

describe('apiErrorMessage', () => {
  it('shows the server message for API errors', () => {
    expect(apiErrorMessage(new ApiError(403, 'Baikal comes with Pro.'))).toBe('Baikal comes with Pro.')
  })
  it('explains network failures in plain words', () => {
    expect(apiErrorMessage(new TypeError('Failed to fetch'))).toBe('Couldn’t reach dockn. Check your connection.')
  })
  it('falls back for anything else', () => {
    expect(apiErrorMessage('boom')).toBe('Something went wrong. Try again.')
  })
})
