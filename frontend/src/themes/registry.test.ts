import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { THEMES, getTheme, isThemeKey } from './registry'

const css = readFileSync(resolve(__dirname, '../styles/themes.css'), 'utf8')

describe('theme registry', () => {
  it('has the twelve themes in order', () => {
    expect(THEMES.map((t) => t.key)).toEqual([
      'lyngen', 'baikal', 'brofjorden', 'trossachs', 'gurudongmar', 'herbert',
      'dusk', 'dawn', 'golden', 'bluehour', 'ember', 'fog',
    ])
  })

  it('matches every theme, cover and swatch selector in themes.css', () => {
    for (const t of THEMES) {
      if (t.key !== 'lyngen') expect(css).toContain(`[data-theme="${t.key}"]`)
      expect(css).toContain(`[data-cover="${t.key}"]`)
      expect(css).toContain(`.wp-${t.key} `)
    }
  })

  it('makes only Lyngen and Dusk free', () => {
    expect(THEMES.filter((t) => t.tier === 'free').map((t) => t.key)).toEqual(['lyngen', 'dusk'])
  })

  it('credits every photograph', () => {
    for (const t of THEMES.filter((x) => x.kind === 'place')) {
      expect(t.credit?.author).toBeTruthy()
      expect(t.credit?.license).toMatch(/^CC BY/)
    }
  })

  it('looks keys up', () => {
    expect(getTheme('dusk').label).toBe('Dusk')
    expect(getTheme('nope' as never).key).toBe('lyngen')
    expect(isThemeKey('golden')).toBe(true)
    expect(isThemeKey('upload:abc')).toBe(false)
  })
})
