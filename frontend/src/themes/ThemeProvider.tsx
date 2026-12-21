import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { preferencesApi, uploadsApi } from '@/api/client'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/components/ui/Toast'
import { apiErrorMessage } from '@/lib/errors'
import { DEFAULT_THEME, getTheme, isThemeKey, type Mode, type ThemeKey } from './registry'

export interface Appearance {
  theme: ThemeKey
  mode: Mode
  cover: string | null
}

interface AppearanceValue extends Appearance {
  isPro: boolean
  resolvedMode: 'light' | 'dark'
  canUse: (key: ThemeKey) => boolean
  setTheme: (key: ThemeKey) => Promise<void>
  setMode: (mode: Mode) => Promise<void>
  setCover: (cover: string | null) => Promise<void>
  /** Show a theme without saving it; null restores the saved one. */
  preview: (key: ThemeKey | null) => void
}

const KEYS = { theme: 'dockn-theme', mode: 'dockn-mode', cover: 'dockn-cover' } as const
const DEFAULTS: Appearance = { theme: DEFAULT_THEME, mode: 'dark', cover: null }

function systemDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
}

export function resolveMode(mode: Mode, prefersDark = systemDark()): 'light' | 'dark' {
  return mode === 'system' ? (prefersDark ? 'dark' : 'light') : mode
}

function readLocal(): Appearance {
  try {
    const t = localStorage.getItem(KEYS.theme)
    const m = localStorage.getItem(KEYS.mode)
    const c = localStorage.getItem(KEYS.cover)
    return {
      theme: isThemeKey(t) ? t : DEFAULTS.theme,
      mode: m === 'light' || m === 'dark' || m === 'system' ? m : DEFAULTS.mode,
      cover: c || null,
    }
  } catch {
    return DEFAULTS
  }
}

function writeLocal(a: Appearance) {
  try {
    localStorage.setItem(KEYS.theme, a.theme)
    localStorage.setItem(KEYS.mode, a.mode)
    if (a.cover) localStorage.setItem(KEYS.cover, a.cover)
    else localStorage.removeItem(KEYS.cover)
  } catch {
    /* private mode: appearance still applies for this session */
  }
}

/** Puts an appearance on the root element. Exported for tests. */
export function applyAppearance(root: HTMLElement, a: Appearance, prefersDark = systemDark()) {
  if (a.theme === DEFAULT_THEME) delete root.dataset.theme
  else root.dataset.theme = a.theme
  root.dataset.mode = resolveMode(a.mode, prefersDark)
  root.style.removeProperty('--cover')
  root.style.removeProperty('--cover-pos')
  if (!a.cover) delete root.dataset.cover
  else if (a.cover.startsWith('upload:')) {
    root.dataset.cover = 'upload'
    root.style.setProperty('--cover', `url("${uploadsApi.url(a.cover.slice(7), 'full')}")`)
    root.style.setProperty('--cover-pos', '50% 50%')
  } else if (isThemeKey(a.cover)) root.dataset.cover = a.cover
  else delete root.dataset.cover
}

const AppearanceContext = createContext<AppearanceValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user, updateUser } = useAuth()
  const toast = useToast()
  const [saved, setSaved] = useState<Appearance>(readLocal)
  const [previewKey, setPreviewKey] = useState<ThemeKey | null>(null)
  const [prefersDark, setPrefersDark] = useState(systemDark)
  const syncedFor = useRef<string | null>(null)
  const isPro = !!user?.is_pro

  // Adopt the account's saved appearance at sign-in, or carry a guest's free choice over once.
  useEffect(() => {
    if (!user || syncedFor.current === user.id) return
    syncedFor.current = user.id
    const local = readLocal()
    const fromAccount: Appearance = {
      theme: isThemeKey(user.theme) ? user.theme : DEFAULTS.theme,
      mode: user.mode,
      cover: user.cover,
    }
    const accountOnDefaults = fromAccount.theme === DEFAULTS.theme && !fromAccount.cover
    const localIsFreeChoice = local.theme !== DEFAULTS.theme && getTheme(local.theme).tier === 'free'
    if (accountOnDefaults && localIsFreeChoice) {
      setSaved({ ...fromAccount, theme: local.theme })
      preferencesApi.update({ theme: local.theme }).then(updateUser).catch(() => undefined)
    } else {
      setSaved(fromAccount)
    }
  }, [user, updateUser])

  useEffect(() => {
    if (typeof matchMedia !== 'function') return
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const on = () => setPrefersDark(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])

  useEffect(() => {
    const shown = previewKey ? { ...saved, theme: previewKey } : saved
    applyAppearance(document.documentElement, shown, prefersDark)
    writeLocal(saved)
  }, [saved, previewKey, prefersDark])

  const canUse = useCallback((key: ThemeKey) => getTheme(key).tier === 'free' || isPro || !user, [isPro, user])

  const save = useCallback(
    async (patch: Partial<Appearance>, success: string, undo?: () => void) => {
      const before = saved
      setSaved((s) => ({ ...s, ...patch }))
      if (!user) return
      try {
        const next = await preferencesApi.update(patch)
        updateUser(next)
        toast.success(success, undo ? { label: 'Undo', onClick: undo } : undefined)
      } catch (err) {
        setSaved(before)
        toast.error(apiErrorMessage(err))
        throw err
      }
    },
    [saved, user, updateUser, toast],
  )

  const value = useMemo<AppearanceValue>(
    () => ({
      ...saved,
      isPro,
      resolvedMode: resolveMode(saved.mode, prefersDark),
      canUse,
      setTheme: (theme) => {
        const prev = saved.theme
        setPreviewKey(null)
        return save({ theme }, `Theme set to ${getTheme(theme).label}.`, () => void save({ theme: prev }, `Theme set to ${getTheme(prev).label}.`))
      },
      setMode: (mode) => save({ mode }, mode === 'system' ? 'Following your system’s light or dark.' : `${mode === 'dark' ? 'Dark' : 'Light'} mode on.`),
      setCover: (cover) => {
        const prev = saved.cover
        return save({ cover }, 'Cover changed.', () => void save({ cover: prev }, 'Cover changed back.'))
      },
      preview: setPreviewKey,
    }),
    [saved, isPro, prefersDark, canUse, save],
  )

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>
}

export function useAppearance(): AppearanceValue {
  const ctx = useContext(AppearanceContext)
  if (!ctx) throw new Error('useAppearance must be used inside ThemeProvider')
  return ctx
}
