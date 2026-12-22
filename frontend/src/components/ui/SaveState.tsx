import { Button } from './Button'

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

/** One quiet word on whether the work is safe, and a way to retry when it isn't. */
export function SaveState({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  if (status === 'error') return <Button variant="danger" size="sm" onClick={onRetry}>Couldn’t save. Retry</Button>
  return (
    <span role="status" className="whitespace-nowrap text-xs text-muted">
      {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved' : ''}
    </span>
  )
}
