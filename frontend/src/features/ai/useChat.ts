import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { aiApi } from '@/api/client'
import { apiErrorMessage } from '@/lib/errors'
import { chatKey, sendMessage, useRuns } from './runs'
import type { ChatView } from './types'

export { sendMessage, stopAllRuns } from './runs'

const stillRunning = (chat?: ChatView) => chat?.messages.at(-1)?.status === 'running'

/** One chat: what is saved, and the answer being written. */
export function useChat(chatId: string) {
  const qc = useQueryClient()
  const run = useRuns((s) => s.runs[chatId])
  const error = useRuns((s) => s.errors[chatId]) ?? null
  const query = useQuery({
    queryKey: chatKey(chatId),
    queryFn: () => aiApi.chat(chatId),
    // While this tab follows the answer it knows more than the server has saved.
    enabled: !run,
    staleTime: 5_000,
    // Answered somewhere else, or after a dropped connection: ask until it is there.
    refetchInterval: (q) => (stillRunning(q.state.data) ? 2_000 : false),
  })

  const send = useCallback((text: string) => sendMessage(qc, chatId, text), [qc, chatId])
  const stop = useCallback(async () => {
    try {
      await aiApi.stop(chatId)
    } catch (err) {
      useRuns.setState(({ errors }) => ({ errors: { ...errors, [chatId]: apiErrorMessage(err) } }))
    }
  }, [chatId])

  return {
    chat: query.data,
    loadError: query.data ? null : query.error,
    reload: query.refetch,
    streaming: run ?? null,
    /** An answer is being written, but not to this tab. */
    waiting: !run && stillRunning(query.data),
    error,
    send,
    stop,
  }
}
