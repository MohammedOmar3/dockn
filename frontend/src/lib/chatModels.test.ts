import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MODELS } from './chatModels'

describe('chat models', () => {
  it('every model on offer is accepted by the server', () => {
    const server = readFileSync('api/chat.ts', 'utf8')
    for (const m of MODELS) expect(server).toContain(`'${m.id}'`)
  })
})
