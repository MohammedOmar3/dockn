import { describe, expect, it } from 'vitest'
import { keepAppState, readBoard, usedFiles } from './boardData'

describe('board data', () => {
  it('reads an empty or missing board', () => {
    expect(readBoard({})).toEqual({ elements: [], appState: {}, files: {} })
    expect(readBoard(null)).toEqual({ elements: [], appState: {}, files: {} })
  })
  it('drops the theme, scroll position and open menus older boards saved', () => {
    expect(keepAppState({ theme: 'light', openMenu: 'canvas', scrollX: 900, viewBackgroundColor: '#fff', gridSize: null })).toEqual({ viewBackgroundColor: '#fff' })
  })
  it('keeps only images still on the board', () => {
    const files = { a: 1, b: 2, c: 3 }
    expect(usedFiles([{ fileId: 'a' }, { fileId: 'b', isDeleted: true }, {}], files)).toEqual({ a: 1 })
  })
})
