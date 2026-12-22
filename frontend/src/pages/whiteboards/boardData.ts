/** What a whiteboard stores in `raw_data`. Older boards also hold Excalidraw's whole UI state. */
export interface BoardData {
  elements: unknown[]
  appState: Record<string, unknown>
  files: Record<string, unknown>
}

const KEPT_STATE = ['viewBackgroundColor', 'gridSize'] as const

/** Keeps only what belongs to the drawing: not menus, selections, the theme it was
 * drawn in, or the scroll position, which on another screen size can leave the drawing out of sight. */
export function keepAppState(state: Record<string, unknown> | null | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of KEPT_STATE) if (state?.[key] !== undefined && state[key] !== null) out[key] = state[key]
  return out
}

export function readBoard(raw: Record<string, unknown> | null | undefined): BoardData {
  return {
    elements: Array.isArray(raw?.elements) ? raw.elements : [],
    appState: keepAppState(raw?.appState as Record<string, unknown> | undefined),
    files: (raw?.files as Record<string, unknown> | undefined) ?? {},
  }
}

/** Only the images the drawing still uses, so deleted ones don't grow the board for ever. */
export function usedFiles(elements: readonly { fileId?: string | null; isDeleted?: boolean }[], files: Record<string, unknown>): Record<string, unknown> {
  const used = new Set(elements.filter((e) => e.fileId && !e.isDeleted).map((e) => e.fileId as string))
  return Object.fromEntries(Object.entries(files).filter(([id]) => used.has(id)))
}
