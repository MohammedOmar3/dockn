import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigationType, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { Book, FileText, ListChecks, LogOut, Menu, MessageSquare, NotebookPen, PenTool, Plus, Search, Settings, SunMoon, Sun, X, type LucideIcon } from 'lucide-react'
import { notebooksApi } from '@/api/client'
import { useAuth } from '@/context/AuthContext'
import { useUIStore } from '@/store/uiStore'
import { useAppearance } from '@/themes/ThemeProvider'
import { SearchModal } from '@/components/ui/SearchModal'
import { CaptureModal } from '@/components/ui/CaptureModal'
import { Kbd } from '@/components/ui/kit'
import { useDialog } from '@/components/ui/useDialog'
import { AiMark } from '@/features/ai/AiMark'
import { MOD_KEY } from '@/lib/platform'
import { SettingsDialog } from '@/features/settings/SettingsDialog'

const NAV: { to: string; icon: LucideIcon; label: string; match: string[]; mark?: boolean }[] = [
  { to: '/today', icon: Sun, label: 'Today', match: ['/today', '/day/'] },
  { to: '/tasks', icon: ListChecks, label: 'Tasks', match: ['/tasks'] },
  { to: '/journal', icon: NotebookPen, label: 'Journal', match: ['/journal'] },
  { to: '/notes', icon: FileText, label: 'Notes', match: ['/notes'] },
  { to: '/whiteboards', icon: PenTool, label: 'Whiteboards', match: ['/whiteboards'] },
  { to: '/ai', icon: MessageSquare, label: 'docknAI', match: ['/ai'], mark: true },
]

const navItem =
  'flex min-h-[34px] w-full items-center gap-3 rounded-input px-2 text-left text-sm text-ink-2 transition-colors hover:bg-[color-mix(in_oklab,var(--color-paper)_50%,transparent)] hover:text-ink'
const navActive = 'bg-[color-mix(in_oklab,var(--color-paper)_80%,transparent)] font-medium text-ink [&_svg]:text-accent-text'

function isEditable(el: EventTarget | null): boolean {
  const n = el as HTMLElement | null
  return !!n && (n.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(n.tagName))
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { user, logout } = useAuth()
  const { resolvedMode, setMode } = useAppearance()
  const { setSearchOpen, selectNote } = useUIStore()
  const { pathname } = useLocation()
  const [, setParams] = useSearchParams()
  const { data: notebooks = [] } = useQuery({ queryKey: ['notebooks'], queryFn: notebooksApi.list })
  const initials = `${user?.first_name?.[0] ?? ''}${user?.last_name?.[0] ?? ''}`.toUpperCase()

  return (
    <nav aria-label="Workspace" className="flex h-full flex-col gap-0.5 overflow-y-auto px-3 py-4">
      <NavLink to="/today" onClick={onNavigate} className="mb-4 inline-flex items-baseline gap-0.5 px-2 pt-2 font-display text-[1.375rem] font-semibold leading-none tracking-[-0.035em] text-ink" aria-label="dockn home">
        dockn<i className="inline-block h-[7px] w-[7px] rounded-[2px] bg-accent" aria-hidden="true" />
      </NavLink>
      <button
        type="button"
        onClick={() => {
          onNavigate?.()
          setSearchOpen(true)
        }}
        className="mb-3 flex min-h-9 w-full items-center gap-2 whitespace-nowrap rounded-input border border-[color-mix(in_oklab,var(--color-ink)_18%,transparent)] bg-[color-mix(in_oklab,var(--color-paper)_55%,transparent)] px-2 text-left text-sm text-ink-2 hover:bg-[color-mix(in_oklab,var(--color-paper)_80%,transparent)]"
      >
        <Search className="h-4 w-4" aria-hidden="true" />
        Search or jump to
        <span className="ml-auto"><Kbd>{MOD_KEY} K</Kbd></span>
      </button>
      {NAV.map(({ to, icon: Icon, label, match, mark }) => (
        <NavLink key={to} to={to} onClick={onNavigate} className={clsx(navItem, match.some((m) => pathname.startsWith(m)) && navActive)}>
          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
          {mark ? <AiMark size="nav" /> : label}
        </NavLink>
      ))}
      {notebooks.length > 0 && <p className="mt-6 px-2 pb-1 text-xs text-muted">Notebooks</p>}
      {notebooks.slice(0, 8).map((nb) => (
        <NavLink
          key={nb.id}
          to="/notes"
          onClick={() => {
            selectNote(nb.id, null)
            onNavigate?.()
          }}
          className={navItem}
        >
          <Book className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate">{nb.name}</span>
        </NavLink>
      ))}
      <div className="mt-auto pt-4">
        <button type="button" className={navItem} onClick={() => {
            onNavigate?.()
            setParams((p) => { p.set('settings', 'appearance'); return p })
          }}>
          <Settings className="h-4 w-4" aria-hidden="true" />
          Settings
        </button>
        <div className="flex items-center gap-2 px-2 pb-1 pt-3 text-sm text-ink-2">
          <span className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full bg-accent text-[0.7rem] font-semibold text-accent-ink" aria-hidden="true">{initials}</span>
          <span className="min-w-0 truncate">{user ? `${user.first_name} ${user.last_name}` : ''}</span>
          <button
            type="button"
            className="ml-auto grid h-8 w-8 shrink-0 place-items-center rounded-input text-ink-2 hover:bg-[color-mix(in_oklab,var(--color-paper)_60%,transparent)] hover:text-ink"
            aria-label={resolvedMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={() => void setMode(resolvedMode === 'dark' ? 'light' : 'dark')}
          >
            <SunMoon className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-input text-ink-2 hover:bg-[color-mix(in_oklab,var(--color-paper)_60%,transparent)] hover:text-ink"
            aria-label="Log out"
            onClick={() => void logout()}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </nav>
  )
}

/** The menu on phones and tablets: the sidebar in a drawer. */
function MenuDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useDialog(open, onClose)
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[400] lg:hidden">
      <div className="absolute inset-0 animate-fade-in bg-[color-mix(in_oklab,var(--color-scrim)_55%,transparent)]" onClick={onClose} />
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Menu" tabIndex={-1} className="relative h-full w-[280px] max-w-[85vw] animate-slide-in bg-paper-2 shadow-float outline-none">
        <button type="button" className="absolute right-2 top-3 z-10 grid h-10 w-10 place-items-center rounded-input text-ink-2 hover:bg-paper-3 hover:text-ink" aria-label="Close menu" onClick={onClose}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
        <Sidebar onNavigate={onClose} />
      </div>
    </div>
  )
}

const barButton = 'grid h-10 w-10 place-items-center rounded-input text-ink hover:bg-[color-mix(in_oklab,var(--color-paper)_60%,transparent)]'

/** The app shell: the theme blurred behind everything, a sidebar on it, and the page as a sheet. */
export function AppLayout({ children }: { children: ReactNode }) {
  const { setCaptureOpen, setSearchOpen } = useUIStore()
  const [menuOpen, setMenuOpen] = useState(false)
  const { pathname, key } = useLocation()
  const navType = useNavigationType()
  const mainRef = useRef<HTMLElement>(null)
  const scrolls = useRef(new Map<string, number>())

  useEffect(() => setMenuOpen(false), [pathname])

  // A new page starts at its top; Back and Forward return to where you were.
  useLayoutEffect(() => {
    const el = mainRef.current
    if (!el) return
    el.scrollTop = navType === 'POP' ? scrolls.current.get(key) ?? 0 : 0
    // Only when the page itself changes, not when a dialog edits the query string.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

  useEffect(() => {
    const nav = NAV.find((n) => n.match.some((m) => pathname.startsWith(m)))
    document.title = nav ? `${nav.label} · dockn` : 'dockn'
  }, [pathname])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditable(e.target) && !document.querySelector('[role="dialog"]')) {
        e.preventDefault()
        setCaptureOpen(true)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [setCaptureOpen])

  return (
    <div className="relative isolate grid h-dvh grid-cols-1 grid-rows-[auto_minmax(0,1fr)] text-ink lg:grid-cols-[232px_minmax(0,1fr)] lg:grid-rows-1 lg:py-2 lg:pr-2">
      <div aria-hidden="true" className="pointer-events-none fixed -inset-[60px] -z-20 bg-[image:var(--wallpaper-soft)] bg-cover bg-[position:var(--wallpaper-pos)] blur-[48px] saturate-[1.25] will-change-transform" />
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 bg-[var(--color-veil)]" />

      <aside className="hidden lg:block">
        <Sidebar />
      </aside>

      <div className="flex items-center gap-1 px-2 py-1.5 lg:hidden">
        <button type="button" className={barButton} aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>
        <span className="font-display text-lg font-semibold tracking-tight">dockn</span>
        <button type="button" className={clsx(barButton, 'ml-auto')} aria-label="Search" onClick={() => setSearchOpen(true)}>
          <Search className="h-5 w-5" aria-hidden="true" />
        </button>
        <button type="button" className={barButton} aria-label="Capture" onClick={() => setCaptureOpen(true)}>
          <Plus className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <MenuDrawer open={menuOpen} onClose={() => setMenuOpen(false)} />

      <main
        ref={mainRef}
        onScroll={(e) => scrolls.current.set(key, e.currentTarget.scrollTop)}
        className="relative flex min-h-0 min-w-0 flex-col overflow-y-auto bg-[color-mix(in_oklab,var(--color-paper)_88%,transparent)] shadow-float lg:rounded-window">
        {children}
      </main>

      <SearchModal />
      <CaptureModal />
      <SettingsDialog />
    </div>
  )
}
