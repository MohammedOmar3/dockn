import { useEffect, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, FolderPlus, Plus, Trash2 } from 'lucide-react'
import clsx from 'clsx'
import { foldersApi, whiteboardsApi } from '@/api/client'
import { apiErrorMessage } from '@/lib/errors'
import { useWide } from '@/hooks/useMediaQuery'
import { useUIStore } from '@/store/uiStore'
import { PaneHead, rowButton, SplitPane } from '@/components/layout/SplitPane'
import { useToast } from '@/components/ui/Toast'
import { Button } from '@/components/ui/Button'
import { ConfirmModal, Modal } from '@/components/ui/Modal'
import { Input, Select } from '@/components/ui/Input'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/kit'
import { BoardCanvas } from '@/pages/whiteboards/BoardCanvas'
import type { Whiteboard, WhiteboardFolder } from '@/types'

function BoardRow({ board, selected, indent, onSelect }: { board: Whiteboard; selected: boolean; indent?: boolean; onSelect: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={selected ? 'true' : undefined}
        className={clsx(
          'flex min-h-9 w-full items-center rounded-input pr-2 text-left text-sm [@media(hover:none)]:min-h-11',
          indent ? 'pl-8' : 'pl-2',
          selected ? 'bg-paper-3 font-medium text-ink' : 'text-ink-2 hover:bg-paper-2 hover:text-ink',
        )}
      >
        <span className="truncate">{board.title}</span>
      </button>
    </li>
  )
}

export default function Whiteboards() {
  const toast = useToast()
  const qc = useQueryClient()
  const wide = useWide()
  const { selectedBoardId, setSelectedBoard } = useUIStore()
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [creating, setCreating] = useState<'board' | 'folder' | null>(null)
  const [name, setName] = useState('')
  const [folderId, setFolderId] = useState('')
  const [deletingBoard, setDeletingBoard] = useState<Whiteboard | null>(null)
  const [deletingFolder, setDeletingFolder] = useState<WhiteboardFolder | null>(null)
  const [busy, setBusy] = useState(false)

  const { data: folders = [] } = useQuery<WhiteboardFolder[]>({ queryKey: ['wb-folders'], queryFn: foldersApi.list })
  const { data: boards, isError, refetch } = useQuery<Whiteboard[]>({ queryKey: ['whiteboards'], queryFn: whiteboardsApi.list })
  const board = boards?.find((b) => b.id === selectedBoardId) ?? null
  const unfiled = boards?.filter((b) => !b.folder_id || !folders.some((f) => f.id === b.folder_id)) ?? []

  // Side by side, open the latest board. On a phone the list comes first.
  useEffect(() => {
    if (wide && boards?.length && !board) setSelectedBoard(boards[0].id)
  }, [wide, boards, board, setSelectedBoard])

  const act = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (err) {
      toast.error(apiErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const openCreate = (kind: 'board' | 'folder', inFolder = '') => {
    setName('')
    setFolderId(inFolder)
    setCreating(kind)
  }

  const create = (e: FormEvent) => {
    e.preventDefault()
    const value = name.trim()
    if (!value) return
    void act(async () => {
      if (creating === 'folder') {
        await foldersApi.create({ name: value })
        await qc.invalidateQueries({ queryKey: ['wb-folders'] })
        toast.success('Folder created.')
      } else {
        const made = await whiteboardsApi.create({ title: value, folder_id: folderId || undefined })
        await qc.cancelQueries({ queryKey: ['whiteboards'] })
        qc.setQueryData<Whiteboard[]>(['whiteboards'], (all = []) => [made, ...all])
        void qc.invalidateQueries({ queryKey: ['day'] })
        setSelectedBoard(made.id)
      }
      setCreating(null)
    })
  }

  const removeBoard = () =>
    act(async () => {
      if (!deletingBoard) return
      await whiteboardsApi.delete(deletingBoard.id)
      setSelectedBoard(null)
      qc.setQueryData<Whiteboard[]>(['whiteboards'], (all) => all?.filter((b) => b.id !== deletingBoard.id))
      void qc.invalidateQueries({ queryKey: ['day'] })
      setDeletingBoard(null)
      toast.success('Whiteboard deleted.')
    })

  const removeFolder = () =>
    act(async () => {
      if (!deletingFolder) return
      await foldersApi.delete(deletingFolder.id)
      qc.setQueryData<Whiteboard[]>(['whiteboards'], (all) => all?.map((b) => (b.folder_id === deletingFolder.id ? { ...b, folder_id: null } : b)))
      await qc.invalidateQueries({ queryKey: ['wb-folders'] })
      setDeletingFolder(null)
      toast.success('Folder deleted. Its boards are still here.')
    })

  const row = (b: Whiteboard, indent = false) => <BoardRow key={b.id} board={b} indent={indent} selected={b.id === board?.id} onSelect={() => setSelectedBoard(b.id)} />

  return (
    <>
      <SplitPane
        label="Whiteboards"
        showDetail={!!board}
        list={
          <>
            <PaneHead title="Whiteboards">
              <Button variant="ghost" size="icon" aria-label="New folder" title="New folder" onClick={() => openCreate('folder')}>
                <FolderPlus className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button variant="ghost" size="icon" aria-label="New whiteboard" title="New whiteboard" onClick={() => openCreate('board')}>
                <Plus className="h-4 w-4" aria-hidden="true" />
              </Button>
            </PaneHead>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-6">
              {!boards && !isError && <div className="space-y-2 p-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>}
              {isError && !boards && <ErrorState message="Couldn’t load your whiteboards. Check your connection and try again." onRetry={() => void refetch()} />}
              <ul className="m-0 list-none p-0">
                {folders.map((f) => {
                  const inside = boards?.filter((b) => b.folder_id === f.id) ?? []
                  const open = !collapsed.has(f.id)
                  return (
                    <li key={f.id} className="mb-1">
                      <div className="group flex items-center rounded-input hover:bg-paper-2">
                        <button
                          type="button"
                          aria-expanded={open}
                          onClick={() =>
                            setCollapsed((all) => {
                              const next = new Set(all)
                              if (!next.delete(f.id)) next.add(f.id)
                              return next
                            })
                          }
                          className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-input px-2 text-left text-sm font-medium text-ink"
                        >
                          <ChevronRight className={clsx('h-4 w-4 shrink-0 text-muted transition-transform', open && 'rotate-90')} aria-hidden="true" />
                          <span className="truncate">{f.name}</span>
                        </button>
                        <button type="button" onClick={() => setDeletingFolder(f)} aria-label={`Delete ${f.name}`} className={clsx(rowButton, 'reveal hover:text-error')}>
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => openCreate('board', f.id)} aria-label={`New whiteboard in ${f.name}`} title="New whiteboard" className={rowButton}>
                          <Plus className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                      {open && (
                        <ul className="m-0 list-none p-0">
                          {inside.length === 0 && <li className="py-1.5 pl-8 text-sm text-muted">Empty</li>}
                          {inside.map((b) => row(b, true))}
                        </ul>
                      )}
                    </li>
                  )
                })}
              </ul>
              {folders.length > 0 && unfiled.length > 0 && <p className="px-2 pb-1 pt-3 text-xs text-muted">Not in a folder</p>}
              <ul className="m-0 list-none p-0">{unfiled.map((b) => row(b))}</ul>
              {!wide && boards?.length === 0 && (
                <div className="px-2">
                  <EmptyState title="No whiteboards yet." body="A blank canvas for anything easier drawn than written." action={<Button variant="primary" onClick={() => openCreate('board')}>New whiteboard</Button>} />
                </div>
              )}
            </div>
          </>
        }
        detail={
          board ? (
            <BoardCanvas key={board.id} board={board} onBack={wide ? undefined : () => setSelectedBoard(null)} onDelete={() => setDeletingBoard(board)} />
          ) : (
            boards?.length === 0 && (
              <div className="px-8 pt-10">
                <EmptyState title="No whiteboards yet." body="A blank canvas for anything easier drawn than written." action={<Button variant="primary" onClick={() => openCreate('board')}>New whiteboard</Button>} />
              </div>
            )
          )
        }
      />

      <Modal open={!!creating} onClose={() => setCreating(null)} title={creating === 'folder' ? 'New folder' : 'New whiteboard'} size="sm">
        <form onSubmit={create} className="flex flex-col gap-4">
          <Input label="Name" autoFocus maxLength={creating === 'folder' ? 100 : 200} value={name} onChange={(e) => setName(e.target.value)} placeholder={creating === 'folder' ? 'Product, House, School' : 'Kitchen plan'} />
          {creating === 'board' && folders.length > 0 && (
            <Select label="Folder" value={folderId} onChange={(e) => setFolderId(e.target.value)}>
              <option value="">None</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </Select>
          )}
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreating(null)}>Cancel</Button>
            <Button type="submit" variant="primary" busy={busy} disabled={!name.trim()}>Create</Button>
          </div>
        </form>
      </Modal>
      <ConfirmModal open={!!deletingBoard} onClose={() => setDeletingBoard(null)} title="Delete this whiteboard?" body={<>“{deletingBoard?.title}” will be deleted for good.</>} action="Delete whiteboard" busy={busy} onConfirm={() => void removeBoard()} />
      <ConfirmModal open={!!deletingFolder} onClose={() => setDeletingFolder(null)} title="Delete this folder?" body={<>Boards in “{deletingFolder?.name}” are kept and move out of the folder.</>} action="Delete folder" busy={busy} onConfirm={() => void removeFolder()} />
    </>
  )
}
