import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, daysApi, logsApi } from '@/api/client'
import type { DayResponse } from '@/types'
import { useDebouncedNoteSave } from '@/pages/notes/useDebouncedNoteSave'
import { toDayDoc, type DayDoc } from './entries'

export type DayUpdate = (day: DayDoc) => DayDoc
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error'

export function timezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

/**
 * Loads one day and saves its journal. Saves are serialized per hook (one in flight at a time,
 * the latest content wins) and always target the date they were made on.
 */
export function useDay(date: string) {
  const qc = useQueryClient()
  const query = useQuery<DayResponse>({ queryKey: ['day', date], queryFn: () => daysApi.get(date, timezone()), refetchOnMount: 'always' })
  const [doc, setDocState] = useState<DayDoc | null>(null)
  const docRef = useRef<DayDoc | null>(null)
  const dirty = useRef(false)
  const [version, setVersion] = useState(0)
  const [status, setStatus] = useState<SaveStatus>('idle')
  const logIds = useRef(new Map<string, string>())
  const loadedFor = useRef<string | null>(null)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const lastAttempt = useRef<{ date: string; doc: DayDoc } | null>(null)

  const setDoc = useCallback((next: DayDoc) => {
    docRef.current = next
    setDocState(next)
  }, [])

  /** Keep the cached day in step with what was written, so coming back to it never shows older text. */
  const cache = useCallback(
    (forDate: string, content: DayDoc) => {
      const now = new Date().toISOString()
      qc.setQueryData<DayResponse>(['day', forDate], (d) =>
        d && { ...d, log: { ...(d.log ?? { id: '', user_id: '', log_date: forDate, created_at: now }), id: logIds.current.get(forDate) ?? d.log?.id ?? '', content, updated_at: now } },
      )
    },
    [qc],
  )

  // Take the stored content when it arrives. Once something was edited here, later loads must not
  // overwrite it; until then a newer version (from another device) replaces the one shown.
  useEffect(() => {
    if (!query.data) return
    if (loadedFor.current === date) {
      if (dirty.current) return
      const stored = toDayDoc(query.data.log?.content, query.data.log?.created_at ?? '')
      const shape = (d: DayDoc | null) => JSON.stringify(d?.entries.map((e) => (e.type === 'text' ? e.doc : [e.uploadId, e.caption])))
      if (shape(stored) === shape(docRef.current)) return
      setVersion((v) => v + 1)
    }
    dirty.current = false
    loadedFor.current = date
    if (query.data.log?.id) logIds.current.set(date, query.data.log.id)
    setDoc(toDayDoc(query.data.log?.content, query.data.log?.created_at ?? new Date().toISOString()))
    setStatus('idle')
  }, [query.data, date, setDoc])

  const write = useCallback(
    (forDate: string, next: DayDoc): Promise<void> => {
      lastAttempt.current = { date: forDate, doc: next }
      const run = async () => {
        setStatus('saving')
        try {
          const id = logIds.current.get(forDate)
          if (id) {
            await logsApi.update(id, { content: next })
          } else {
            try {
              const created = await logsApi.create({ log_date: forDate, content: next })
              logIds.current.set(forDate, created.id)
            } catch (err) {
              // Another tab made the row first: find it and update instead.
              if (!(err instanceof ApiError) || err.status !== 409) throw err
              const existing = await logsApi.getByDate(forDate)
              logIds.current.set(forDate, existing.id)
              await logsApi.update(existing.id, { content: next })
            }
          }
          // A load that started before this save would bring back the older text.
          const reloading = qc.isFetching({ queryKey: ['day', forDate] }) > 0
          await qc.cancelQueries({ queryKey: ['day', forDate] })
          cache(forDate, docRef.current && loadedFor.current === forDate ? docRef.current : next)
          if (reloading) void qc.invalidateQueries({ queryKey: ['day', forDate] })
          void qc.invalidateQueries({ queryKey: ['logs'] })
          setStatus('saved')
        } catch {
          setStatus('error')
        }
      }
      const p = chain.current.then(run, run)
      chain.current = p
      return p
    },
    [cache, qc],
  )

  const { schedule, flush, cancel } = useDebouncedNoteSave((d, content) => {
    cache(d, content as unknown as DayDoc)
    void write(d, content as unknown as DayDoc)
  }, 800)

  useEffect(() => () => flush(), [date, flush])

  /**
   * Update the day locally and save it shortly. Changes are functions of the latest day, so two that
   * overlap (typing while a photo uploads) both survive.
   */
  const change = useCallback(
    (update: DayUpdate) => {
      if (!docRef.current) return
      const next = update(docRef.current)
      dirty.current = true
      setDoc(next)
      setStatus('saving')
      schedule(date, next as unknown as Record<string, unknown>)
    },
    [date, schedule, setDoc],
  )

  /** Update and save immediately (photos, structural changes). Covers any typing still waiting to save. */
  const saveNow = useCallback(
    async (update: DayUpdate) => {
      if (!docRef.current) return
      const next = update(docRef.current)
      dirty.current = true
      cancel()
      setDoc(next)
      cache(date, next)
      await write(date, next)
    },
    [date, write, cancel, cache, setDoc],
  )

  const retry = useCallback(() => {
    if (lastAttempt.current) void write(lastAttempt.current.date, lastAttempt.current.doc)
  }, [write])

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ['day', date] }), [qc, date])

  return {
    query,
    day: query.data,
    doc,
    /** Goes up when a newer stored version replaces the text shown; editors remount on it. */
    version,
    ready: doc !== null && loadedFor.current === date,
    status,
    change,
    saveNow,
    retry,
    refresh,
  }
}
