import { describe, expect, it } from 'vitest'
import { uploadsApi } from './client'
import { needsDownscale } from '@/lib/images'

describe('API is same-origin', () => {
  it('builds photo URLs on this site, so Safari sends the login cookie', () => {
    expect(uploadsApi.url('abc', 'thumb')).toBe('/api/uploads/abc?size=thumb')
  })
})

describe('photo downscaling before upload', () => {
  const file = (size: number, type = 'image/jpeg') => ({ size, type }) as File
  it('leaves small photos alone', () => {
    expect(needsDownscale(file(800_000), 1600, 1200)).toBe(false)
  })
  it('shrinks large files', () => {
    expect(needsDownscale(file(6_000_000), 2000, 1500)).toBe(true)
  })
  it('shrinks photos wider than 2560px', () => {
    expect(needsDownscale(file(900_000), 4032, 3024)).toBe(true)
  })
})
