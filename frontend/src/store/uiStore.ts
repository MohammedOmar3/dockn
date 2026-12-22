import { create } from 'zustand'

interface UIState {
  // What is open in Notes and Whiteboards
  selectedNotebookId: string | null
  selectedNoteId: string | null
  selectedBoardId: string | null

  // Global search
  searchOpen: boolean

  // Capture modal
  captureOpen: boolean

  // Actions
  setSelectedNotebook: (id: string | null) => void
  setSelectedNote: (id: string | null) => void
  selectNote: (notebookId: string, noteId: string | null) => void
  setSelectedBoard: (id: string | null) => void
  setSearchOpen: (open: boolean) => void
  setCaptureOpen: (open: boolean) => void
  /** Forget everything tied to the signed-in person. */
  reset: () => void
}

const INITIAL = {
  selectedNotebookId: null,
  selectedNoteId: null,
  selectedBoardId: null,
  searchOpen: false,
  captureOpen: false,
}

export const useUIStore = create<UIState>()((set) => ({
  ...INITIAL,

  setSelectedNotebook: (id) => set({ selectedNotebookId: id, selectedNoteId: null }),
  setSelectedNote: (id) => set({ selectedNoteId: id }),
  selectNote: (notebookId, noteId) => set({ selectedNotebookId: notebookId, selectedNoteId: noteId }),
  setSelectedBoard: (id) => set({ selectedBoardId: id }),
  setSearchOpen: (open) => set({ searchOpen: open }),
  setCaptureOpen: (open) => set({ captureOpen: open }),
  reset: () => set(INITIAL),
}))
