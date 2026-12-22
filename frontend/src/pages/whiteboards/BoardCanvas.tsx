import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Excalidraw, getSceneVersion } from '@excalidraw/excalidraw'
import { ArrowLeft, Trash2 } from 'lucide-react'
import clsx from 'clsx'
import { whiteboardsApi } from '@/api/client'
import { useAppearance } from '@/themes/ThemeProvider'
import { rowButton } from '@/components/layout/SplitPane'
import { SaveState, type SaveStatus } from '@/components/ui/SaveState'
import { useDebouncedNoteSave } from '@/pages/notes/useDebouncedNoteSave'
import type { Whiteboard } from '@/types'
import { keepAppState, readBoard, usedFiles } from './boardData'

type Patch = { title?: string; raw_data?: Record<string, unknown> }
type OnChange = NonNullable<React.ComponentProps<typeof Excalidraw>['onChange']>

/** One board. Render it with `key={board.id}` so nothing carries over between boards. */
export function BoardCanvas({ board, onBack, onDelete }: { board: Whiteboard; onBack?: () => void; onDelete: () => void }) {
  const qc = useQueryClient()
  const { resolvedMode } = useAppearance()
  const [title, setTitle] = useState(board.title)
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [initial] = useState(() => readBoard(board.raw_data))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const seen = useRef({ version: getSceneVersion(initial.elements as any), background: initial.appState.viewBackgroundColor })
  const pending = useRef<Patch>({})
  const chain = useRef<Promise<unknown>>(Promise.resolve())

  const save = () => {
    const patch = pending.current
    if (Object.keys(patch).length === 0) return
    pending.current = {}
    // Coming back to this board must show the newest drawing, not the one first loaded.
    const store = (extra: Partial<Whiteboard>) =>
      qc.setQueryData<Whiteboard[]>(['whiteboards'], (all) => all?.map((b) => (b.id === board.id ? { ...b, ...extra } : b)))
    store(patch)
    const run = async () => {
      setStatus('saving')
      try {
        const saved = await whiteboardsApi.update(board.id, patch)
        await qc.cancelQueries({ queryKey: ['whiteboards'] })
        store({ updated_at: saved.updated_at })
        void qc.invalidateQueries({ queryKey: ['day'] })
        if (Object.keys(pending.current).length === 0) setStatus('saved')
      } catch {
        pending.current = { ...patch, ...pending.current }
        setStatus('error')
      }
    }
    chain.current = chain.current.then(run, run)
  }
  const { schedule, flush } = useDebouncedNoteSave(save, 1200)
  useEffect(() => flush, [flush])

  const queue = (patch: Patch) => {
    pending.current = { ...pending.current, ...patch }
    setStatus('saving')
    schedule(board.id, {})
  }

  const onChange: OnChange = (elements, appState, files) => {
    // Excalidraw reports every pointer move; only a changed drawing is worth saving.
    const version = getSceneVersion(elements)
    const background = appState.viewBackgroundColor
    const sameBackground = background === (seen.current.background ?? '#ffffff')
    if (version === seen.current.version && sameBackground) return
    seen.current = { version, background }
    const kept = elements.filter((e) => !e.isDeleted)
    queue({ raw_data: { elements: kept, appState: keepAppState(appState as unknown as Record<string, unknown>), files: usedFiles(kept as { fileId?: string }[], files) } })
  }

  return (
    <>
      <div className="flex min-h-12 shrink-0 items-center gap-1 border-b border-rule px-2 sm:px-4">
        {onBack && (
          <button type="button" onClick={onBack} aria-label="Back to whiteboards" className={rowButton}>
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
        <input
          aria-label="Board name"
          value={title}
          maxLength={200}
          onChange={(e) => {
            setTitle(e.target.value)
            if (e.target.value.trim()) queue({ title: e.target.value.trim() })
          }}
          onBlur={() => !title.trim() && setTitle(pending.current.title ?? board.title)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className="min-h-9 min-w-0 flex-1 rounded-input bg-transparent px-2 font-display text-lg font-semibold tracking-[-0.02em] text-ink outline-none hover:bg-paper-2 focus-visible:bg-paper-2"
        />
        <SaveState status={status} onRetry={save} />
        <button type="button" onClick={onDelete} aria-label="Delete whiteboard" className={clsx(rowButton, 'hover:text-error')}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="min-h-0 flex-1">
        <Excalidraw
          theme={resolvedMode}
          name={title}
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          initialData={{ ...initial, scrollToContent: true } as any}
          onChange={onChange}
          UIOptions={{ canvasActions: { saveToActiveFile: false, loadScene: false, toggleTheme: false, export: { saveFileToDisk: true } } }}
        />
      </div>
    </>
  )
}
