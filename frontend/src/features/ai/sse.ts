import type { AiEvent } from './types'

const KNOWN = ['start', 'status', 'text', 'saved', 'done', 'error']

/** The events of a streamed answer. It ends when the server closes the stream, and throws if the connection drops. */
export async function* readEvents(res: Response): AsyncGenerator<AiEvent> {
  if (!res.body) return
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      buffer += decoder.decode(value, { stream: true })
      for (let end = buffer.indexOf('\n\n'); end !== -1; end = buffer.indexOf('\n\n')) {
        const lines = buffer.slice(0, end).split('\n')
        buffer = buffer.slice(end + 2)
        const type = lines.find((l) => l.startsWith('event: '))?.slice(7)
        const data = lines.find((l) => l.startsWith('data: '))?.slice(6)
        if (type && data && KNOWN.includes(type)) yield { type, ...JSON.parse(data) } as AiEvent
      }
    }
  } finally {
    void reader.cancel().catch(() => undefined)
  }
}
