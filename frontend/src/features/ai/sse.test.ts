import { describe, expect, it } from 'vitest'
import { readEvents } from './sse'
import type { AiEvent } from './types'

const response = (chunks: Uint8Array[]) =>
  new Response(
    new ReadableStream({
      start(c) {
        chunks.forEach((chunk) => c.enqueue(chunk))
        c.close()
      },
    }),
  )

const all = async (res: Response) => {
  const out: AiEvent[] = []
  for await (const e of readEvents(res)) out.push(e)
  return out
}

describe('readEvents', () => {
  it('joins events cut anywhere, even inside a character, and skips comments', async () => {
    const raw = ': keep-alive\n\nevent: status\ndata: {"label":"Reading your tasks"}\n\nevent: text\ndata: {"delta":"Café ✓"}\n\nevent: later\ndata: {}\n\nevent: text\ndata: {"delta":"!"}\n\n'
    const bytes = new TextEncoder().encode(raw)
    for (const size of [1, 3, 7, bytes.length]) {
      const chunks = Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.slice(i * size, (i + 1) * size))
      expect(await all(response(chunks))).toEqual([
        { type: 'status', label: 'Reading your tasks' },
        { type: 'text', delta: 'Café ✓' },
        { type: 'text', delta: '!' },
      ])
    }
  })
})
