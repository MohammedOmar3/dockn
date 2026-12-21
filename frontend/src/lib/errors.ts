import { ApiError } from '@/api/client'

/** The one line a person should read when a request fails. */
export function apiErrorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof TypeError) return 'Couldn’t reach dockn. Check your connection.'
  return 'Something went wrong. Try again.'
}
