import { notifyManager, type QueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { aiApi, responseError } from '@/api/client'
import { timezone } from '@/lib/dates'
import { apiErrorMessage } from '@/lib/errors'
import { readEvents } from './sse'
import type { ChatView } from './types'

/** An answer being written: what comes on top of the chat as saved so far. */
export interface Run {
  text: string
  /** What it is doing right now, or null while text arrives. */
  status: string | null
}

/**
 * Answers this tab is listening to, by chat. They live outside the page, so leaving it and coming back
 * shows the answer still being written.
 */
export const useRuns = create<{ runs: Record<string, Run>; errors: Record<string, string> }>()(() => ({ runs: {}, errors: {} }))

const listeners = new Map<string, AbortController>()

export const chatKey = (id: string) => ['ai', 'chat', id]

function setRun(id: string, run: Run | null) {
  useRuns.setState(({ runs }) => {
    const { [id]: _, ...rest } = runs
    return { runs: run ? { ...rest, [id]: run } : rest }
  })
}

function setError(id: string, message: string | null) {
  useRuns.setState(({ errors }) => {
    const { [id]: _, ...rest } = errors
    return { errors: message ? { ...rest, [id]: message } : rest }
  })
}

/** Forgets every running answer. For signing out: nothing may reach the next user of this browser. */
export function stopAllRuns() {
  listeners.forEach((l) => l.abort())
  listeners.clear()
  useRuns.setState({ runs: {}, errors: {} })
}

/** Stops listening to one chat, for when it was deleted. */
export function stopRun(id: string) {
  listeners.get(id)?.abort()
  listeners.delete(id)
  setRun(id, null)
  setError(id, null)
}

/** Calls `flush` with the next frame, or after 100 ms where frames are rare (a tab in the background). */
function batched(flush: () => void) {
  let frame = 0
  let timer = 0
  const cancel = () => {
    cancelAnimationFrame(frame)
    window.clearTimeout(timer)
    timer = 0
  }
  const run = () => {
    cancel()
    flush()
  }
  return {
    soon: () => {
      if (timer) return
      timer = window.setTimeout(run, 100)
      frame = requestAnimationFrame(run)
    },
    now: run,
    cancel,
  }
}

const loadChat = (qc: QueryClient, id: string) => qc.fetchQuery({ queryKey: chatKey(id), queryFn: () => aiApi.chat(id), staleTime: 0, retry: false })

/** Sends a message and follows the answer. Resolves to false if the text should go back to the user. */
export async function sendMessage(qc: QueryClient, id: string, text: string): Promise<boolean> {
  if (listeners.has(id)) return false
  const listener = new AbortController()
  listeners.set(id, listener)
  const gone = () => listener.signal.aborted
  const key = chatKey(id)
  const before = qc.getQueryData<ChatView>(key)
  const known = before?.messages.length ?? 0

  // A load on its way would wipe out the message shown here.
  void qc.cancelQueries({ queryKey: key })
  qc.setQueryData<ChatView>(key, {
    ...(before ?? { id, title: text, drafts: {}, items: {} }),
    messages: [...(before?.messages ?? []), { id: `sending-${known}`, role: 'user', parts: [{ type: 'text', text }], status: 'done', created_at: new Date().toISOString() }],
  })
  setError(id, null)
  setRun(id, { text: '', status: 'Thinking' })

  const refuse = (reason: string) => {
    if (before) qc.setQueryData(key, before)
    else qc.removeQueries({ queryKey: key })
    setError(id, reason)
    return false
  }

  try {
    let res: Response
    try {
      res = await aiApi.send(id, text, timezone(), listener.signal)
    } catch (err) {
      if (gone()) return true
      // It may have arrived with only the reply lost, so look before calling it a failure.
      const now = await loadChat(qc, id).catch(() => null)
      if (gone() || (now && now.messages.length > known)) return true
      return refuse(apiErrorMessage(err))
    }
    if (gone()) return true
    if (!res.ok) {
      const error = await responseError(res)
      // Signed out while its words arrived: the next person must not find this chat here.
      if (gone()) return true
      return refuse(apiErrorMessage(error))
    }
    return await listen(qc, id, res, gone)
  } finally {
    if (listeners.get(id) === listener) {
      listeners.delete(id)
      // After the page has heard about the saved chat, so the answer never disappears in between.
      notifyManager.schedule(() => {
        if (!listeners.has(id)) setRun(id, null)
      })
    }
    if (!gone()) {
      void qc.invalidateQueries({ queryKey: ['ai', 'home'] })
      void qc.invalidateQueries({ queryKey: ['ai', 'chats'] })
    }
  }
}

async function listen(qc: QueryClient, id: string, res: Response, gone: () => boolean): Promise<boolean> {
  let shown = ''
  let status: string | null = 'Thinking'
  const paint = batched(() => {
    if (!gone()) setRun(id, { text: shown, status })
  })
  try {
    for await (const event of readEvents(res)) {
      if (gone()) return true
      if (event.type === 'status') {
        status = event.label
        paint.now()
      } else if (event.type === 'text') {
        if (status !== null && shown) shown += '\n\n'
        status = null
        shown += event.delta
        paint.soon()
      } else if (event.type === 'saved') {
        shown = ''
        status = 'Thinking'
        // Both in one go, or the same text would show twice for a moment.
        notifyManager.batch(() => {
          qc.setQueryData(chatKey(id), event.chat)
          notifyManager.schedule(paint.now)
        })
      } else if (event.type === 'done') {
        qc.setQueryData(chatKey(id), event.chat)
        return true
      } else if (event.type === 'error') {
        if (event.code !== 'limit') setError(id, event.message)
        await loadChat(qc, id).catch(() => undefined)
        return event.code !== 'limit'
      }
    }
  } catch {
    // The connection dropped. The server finishes and saves the answer anyway.
  } finally {
    paint.cancel()
  }
  if (!gone()) await loadChat(qc, id).catch(() => undefined)
  return true
}
