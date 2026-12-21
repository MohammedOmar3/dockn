import { describe, expect, it } from 'vitest'
import { appendText, toDayDoc } from './entries'

const v1 = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Old log' }] }] }

describe('day entries', () => {
  it('upgrades v1 doc to one text entry', () => {
    const d = toDayDoc(v1, '2026-12-21T09:05:00.000Z')
    expect(d.v).toBe(2)
    expect(d.entries).toHaveLength(1)
    expect(d.entries[0]).toMatchObject({ type: 'text', at: '2026-12-21T09:05:00.000Z', doc: v1 })
  })

  it('empty v1 gives no entries', () => {
    expect(toDayDoc({}, 'x').entries).toEqual([])
    expect(toDayDoc(null, 'x').entries).toEqual([])
    expect(toDayDoc({ type: 'doc', content: [{ type: 'paragraph' }] }, 'x').entries).toEqual([])
  })

  it('keeps legacy plain-text content as one entry instead of dropping it', () => {
    const d = toDayDoc('Old plain log', '2026-12-01T10:00:00.000Z')
    expect(d.entries).toHaveLength(1)
    expect(JSON.stringify(d.entries[0])).toContain('Old plain log')
  })

  it('keeps a v2 doc as it is', () => {
    const v2 = { v: 2, entries: [{ id: 'a', at: '2026-12-21T08:00:00.000Z', type: 'photo', uploadId: 'u', caption: 'Lake' }] }
    expect(toDayDoc(v2, 'x')).toEqual(v2)
  })

  it('appendText within 15 minutes reuses entry', () => {
    const d = toDayDoc(v1, '2026-12-21T09:05:00.000Z')
    const r = appendText(d, new Date('2026-12-21T09:20:00.000Z'))
    expect(r.doc.entries).toHaveLength(1)
    expect(r.entryId).toBe(d.entries[0].id)
  })

  it('appendText after 16 minutes adds entry', () => {
    const d = toDayDoc(v1, '2026-12-21T09:05:00.000Z')
    const r = appendText(d, new Date('2026-12-21T09:21:00.000Z'))
    expect(r.doc.entries).toHaveLength(2)
    expect(r.doc.entries[1]).toMatchObject({ type: 'text', at: '2026-12-21T09:21:00.000Z' })
    expect(r.entryId).toBe(r.doc.entries[1].id)
  })

  it('appendText after a photo adds a new text entry', () => {
    const d = { v: 2 as const, entries: [{ id: 'p', at: '2026-12-21T09:05:00.000Z', type: 'photo' as const, uploadId: 'u', caption: '' }] }
    const r = appendText(d, new Date('2026-12-21T09:06:00.000Z'))
    expect(r.doc.entries).toHaveLength(2)
  })
})
