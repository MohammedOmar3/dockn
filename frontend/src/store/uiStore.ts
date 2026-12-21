import { create } from 'zustand'
import { persist } from 'zustand/middleware'

interface UIState {
  // Notes sidebar
  selectedNotebookId: string | null
  selectedNoteId: string | null
  sidebarOpen: boolean


  // Global search
  searchOpen: boolean

  // Capture modal
  captureOpen: boolean

  // Actions
  setSelectedNotebook: (id: string | null) => void
  setSelectedNote: (id: string | null) => void
  selectNote: (notebookId: string, noteId: string | null) => void
  setSidebarOpen: (open: boolean) => void
  setSearchOpen: (open: boolean) => void
  setCaptureOpen: (open: boolean) => void
}

export const useUIStore = create<UIState>()(
  persist(
    (set) => ({
      selectedNotebookId: null,
      selectedNoteId: null,
      sidebarOpen: true,
      searchOpen: false,
      captureOpen: false,

      setSelectedNotebook: (id: string | null) =>
        set({ selectedNotebookId: id, selectedNoteId: null }),
      setSelectedNote: (id: string | null) => set({ selectedNoteId: id }),
      selectNote: (notebookId: string, noteId: string | null) =>
        set({ selectedNotebookId: notebookId, selectedNoteId: noteId }),
      setSidebarOpen: (open: boolean) => set({ sidebarOpen: open }),
      setSearchOpen: (open: boolean) => set({ searchOpen: open }),
      setCaptureOpen: (open: boolean) => set({ captureOpen: open }),
    }),
    {
      name: 'dockn-ui',
      partialize: (s: UIState) => ({ sidebarOpen: s.sidebarOpen }),
    },
  ),
)

