import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import { Image as ImageIcon, Monitor, Moon, Palette, Sun, Upload, UserRound, X } from 'lucide-react'
import { authApi, MAX_UPLOAD_BYTES, uploadsApi } from '@/api/client'
import { useAuth } from '@/context/AuthContext'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { SegmentedControl, ThemeSwatch } from '@/components/ui/kit'
import { useToast } from '@/components/ui/Toast'
import { apiErrorMessage } from '@/lib/errors'
import { prepareImage } from '@/lib/images'
import { useAppearance } from '@/themes/ThemeProvider'
import { THEMES, getTheme, type Mode, type ThemeKey } from '@/themes/registry'

const TABS = [
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'cover', label: 'Cover', icon: ImageIcon },
  { id: 'account', label: 'Account', icon: UserRound },
] as const
type Tab = (typeof TABS)[number]['id']

const ACCEPT = 'image/jpeg,image/png,image/webp'

function PaneHead({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="mb-6 flex items-center justify-between">
      <h3 className="font-display text-xl font-semibold tracking-[-0.02em]">{title}</h3>
      <Button size="icon" aria-label="Close settings" onClick={onClose}>
        <X className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  )
}

function Block({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="mb-10">
      <p className="text-sm font-medium">{label}</p>
      {hint && <p className="mb-3 mt-0.5 text-sm text-ink-2">{hint}</p>}
      {children}
    </section>
  )
}

function Credit({ themeKey }: { themeKey: ThemeKey }) {
  const t = getTheme(themeKey)
  if (!t.credit) return <p className="mt-3 text-xs text-muted">{t.label} is a gradient made for dockn.</p>
  return (
    <p className="mt-3 text-xs text-muted">
      {t.label}: photograph by{' '}
      <a className="underline" href={t.credit.url} target="_blank" rel="noreferrer">
        {t.credit.author}
      </a>
      , {t.credit.license}, via Wikimedia Commons.
    </p>
  )
}

function AppearancePane({ onClose, proNote, setProNote }: { onClose: () => void; proNote: string | null; setProNote: (s: string | null) => void }) {
  const { theme, mode, setMode, setTheme, preview, canUse } = useAppearance()
  const [shown, setShown] = useState<ThemeKey>(theme)
  const pick = (key: ThemeKey) => {
    setShown(key)
    if (canUse(key)) {
      setProNote(null)
      preview(null)
      void setTheme(key).catch(() => setShown(theme))
    } else {
      preview(key)
      setProNote(`${getTheme(key).label} comes with Pro.`)
    }
  }
  const grid = (kind: 'place' | 'sky') => (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {THEMES.filter((t) => t.kind === kind).map((t) => (
        <ThemeSwatch key={t.key} group="theme" themeKey={t.key} name={t.label} tier={t.tier === 'free' ? 'Free' : 'Pro'} checked={shown === t.key} onSelect={() => pick(t.key)} />
      ))}
    </div>
  )
  return (
    <>
      <PaneHead title="Appearance" onClose={onClose} />
      <Block label="Mode" hint="Your theme and cover stay the same in light and dark.">
        <SegmentedControl<Mode>
          label="Mode"
          value={mode}
          onChange={(m) => void setMode(m)}
          options={[
            { value: 'light', label: 'Light', icon: <Sun className="h-4 w-4" aria-hidden="true" /> },
            { value: 'dark', label: 'Dark', icon: <Moon className="h-4 w-4" aria-hidden="true" /> },
            { value: 'system', label: 'System', icon: <Monitor className="h-4 w-4" aria-hidden="true" /> },
          ]}
        />
      </Block>
      <Block label="Places" hint="A photograph behind the app, and the accent taken from it.">
        {grid('place')}
      </Block>
      <Block label="Skies" hint="Gradients made for dockn, grained so they never band.">
        {grid('sky')}
      </Block>
      {proNote && (
        <p role="status" className="-mt-6 mb-2 rounded-input bg-paper-2 px-3 py-2 text-sm">
          <span>{proNote}</span> <span className="text-ink-2">Pro isn’t on sale yet, so this is a preview.</span>
        </p>
      )}
      <Credit themeKey={shown} />
    </>
  )
}

function CoverPane({ onClose }: { onClose: () => void }) {
  const { cover, setCover, isPro, theme } = useAppearance()
  const toast = useToast()
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const current = cover?.startsWith('upload:') ? 'Your photo' : getTheme(cover ?? theme).place

  const onFile = async (f: File | undefined) => {
    if (!f) return
    if (!ACCEPT.split(',').includes(f.type)) return toast.error('That file isn’t a JPEG, PNG or WebP image.')
    setBusy(true)
    try {
      const ready = await prepareImage(f)
      if (ready.size > MAX_UPLOAD_BYTES) return toast.error('That photo is over 15 MB.')
      const up = await uploadsApi.upload(ready, 'cover')
      await setCover(`upload:${up.id}`)
    } catch (err) {
      toast.error(apiErrorMessage(err))
    } finally {
      setBusy(false)
      if (file.current) file.current.value = ''
    }
  }

  return (
    <>
      <PaneHead title="Cover" onClose={onClose} />
      <div className="relative mb-3 flex h-[150px] items-end rounded-card bg-[image:var(--cover)] bg-cover bg-[position:var(--cover-pos)] p-3">
        <span className="rounded-full bg-[color-mix(in_oklab,var(--color-scrim)_45%,transparent)] px-2 py-1 text-xs text-on-photo">{current}</span>
      </div>
      <div className="mb-10 flex flex-wrap items-center gap-3">
        <input ref={file} type="file" accept={ACCEPT} className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
        <Button disabled={!isPro} busy={busy} onClick={() => file.current?.click()}>
          <Upload className="h-4 w-4" aria-hidden="true" />
          Upload a photo
        </Button>
        {!isPro && <span className="text-xs text-muted">Your own covers come with Pro.</span>}
      </div>
      <Block label="Pick a cover" hint="The cover sits at the top of every day. It can differ from your theme.">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <label className="relative block cursor-pointer">
            <input type="radio" name="cover" className="peer absolute h-px w-px opacity-0" checked={!cover} onChange={() => void setCover(null)} />
            <span className="grid aspect-video place-items-center rounded-card border border-dashed border-muted bg-paper-2 text-sm font-medium outline outline-2 outline-offset-2 outline-transparent peer-checked:outline-accent peer-focus-visible:outline-focus">
              Match the theme
            </span>
          </label>
          {THEMES.map((t) => (
            <ThemeSwatch key={t.key} group="cover" themeKey={t.key} name={t.label} checked={cover === t.key} onSelect={() => void setCover(t.key)} />
          ))}
        </div>
      </Block>
    </>
  )
}

function AccountPane({ onClose }: { onClose: () => void }) {
  const { user, updateUser, logout } = useAuth()
  const toast = useToast()
  const [profile, setProfile] = useState({ first_name: user?.first_name ?? '', last_name: user?.last_name ?? '', email: user?.email ?? '' })
  const [pw, setPw] = useState({ current_password: '', new_password: '' })
  const [del, setDel] = useState({ email: '', password: '' })
  const [busy, setBusy] = useState<string | null>(null)

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    try {
      await fn()
    } catch (err) {
      toast.error(apiErrorMessage(err))
    } finally {
      setBusy(null)
    }
  }
  const saveProfile = (e: FormEvent) => {
    e.preventDefault()
    void run('profile', async () => {
      const res = await authApi.updateProfile(profile)
      updateUser(res)
      toast.success('Profile saved.')
    })
  }
  const changePassword = (e: FormEvent) => {
    e.preventDefault()
    if (pw.new_password.length < 8) return toast.error('Your new password needs at least 8 characters.')
    void run('password', async () => {
      await authApi.changePassword(pw)
      setPw({ current_password: '', new_password: '' })
      toast.success('Password changed.')
    })
  }
  const deleteAccount = (e: FormEvent) => {
    e.preventDefault()
    void run('delete', async () => {
      await authApi.deleteAccount({ password: del.password })
      await logout().catch(() => undefined)
      window.location.assign('/')
    })
  }

  return (
    <>
      <PaneHead title="Account" onClose={onClose} />
      <form onSubmit={saveProfile} className="mb-10 grid max-w-[460px] gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Input label="First name" autoComplete="given-name" value={profile.first_name} onChange={(e) => setProfile({ ...profile, first_name: e.target.value })} />
          <Input label="Last name" autoComplete="family-name" value={profile.last_name} onChange={(e) => setProfile({ ...profile, last_name: e.target.value })} />
        </div>
        <Input label="Email" type="email" autoComplete="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} />
        <div>
          <Button type="submit" variant="primary" busy={busy === 'profile'}>Save changes</Button>
        </div>
      </form>
      <form onSubmit={changePassword} className="mb-10 grid max-w-[460px] gap-4">
        <p className="text-sm font-medium">Change password</p>
        <Input label="Current password" type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} />
        <Input label="New password" type="password" autoComplete="new-password" hint="At least 8 characters" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />
        <div>
          <Button type="submit" busy={busy === 'password'}>Change password</Button>
        </div>
      </form>
      <form onSubmit={deleteAccount} className="grid max-w-[460px] gap-4 border-t border-rule pt-6">
        <p className="text-sm font-medium">Delete account</p>
        <p className="text-sm text-ink-2">This removes your tasks, journal, notes, whiteboards and photos for good. Type your email and password to confirm.</p>
        <Input label="Email" type="email" value={del.email} onChange={(e) => setDel({ ...del, email: e.target.value })} />
        <Input label="Password" type="password" autoComplete="current-password" value={del.password} onChange={(e) => setDel({ ...del, password: e.target.value })} />
        <div>
          <Button type="submit" variant="danger" disabled={del.email !== user?.email || !del.password} busy={busy === 'delete'}>Delete account</Button>
        </div>
      </form>
    </>
  )
}

/** Settings over any app page, opened by `?settings=appearance|cover|account`. */
export function SettingsDialog() {
  const [params, setParams] = useSearchParams()
  const raw = params.get('settings')
  const tab = (TABS.find((t) => t.id === raw)?.id ?? null) as Tab | null
  const ref = useRef<HTMLDialogElement>(null)
  const { preview } = useAppearance()
  const [proNote, setProNote] = useState<string | null>(null)

  const close = () => {
    preview(null)
    setProNote(null)
    setParams((p) => {
      p.delete('settings')
      return p
    })
  }

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (tab && !d.open) {
      if (typeof d.showModal === 'function') d.showModal()
      else d.setAttribute('open', '')
    }
    if (!tab && d.open) {
      if (typeof d.close === 'function') d.close()
      else d.removeAttribute('open')
    }
  }, [tab])

  const go = (t: Tab) => setParams((p) => { p.set('settings', t); return p })

  return (
    <dialog
      ref={ref}
      aria-labelledby="settings-title"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => e.target === ref.current && close()}
      className="m-auto max-h-[min(760px,calc(100dvh-3rem))] w-[min(920px,calc(100%-2rem))] overflow-hidden rounded-window bg-paper p-0 text-ink shadow-float backdrop:bg-[color-mix(in_oklab,var(--color-scrim)_45%,transparent)] backdrop:backdrop-blur-sm focus-visible:outline-none"
    >
      {tab && (
        <div className="grid max-h-[inherit] grid-cols-1 sm:grid-cols-[200px_minmax(0,1fr)]">
          <div role="tablist" aria-orientation="vertical" className="flex gap-1 overflow-x-auto bg-paper-2 p-3 sm:flex-col sm:p-4">
            <h2 id="settings-title" className="hidden px-2 pb-4 font-display text-lg font-semibold tracking-[-0.02em] sm:block">Settings</h2>
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => go(id)}
                className={clsx('flex min-h-9 items-center gap-3 whitespace-nowrap rounded-input px-2 text-left text-sm text-ink-2 hover:bg-paper-3 hover:text-ink', tab === id && 'bg-paper font-medium text-ink shadow-card')}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <div role="tabpanel" className="overflow-y-auto px-6 py-6 sm:px-10">
            {tab === 'appearance' && <AppearancePane onClose={close} proNote={proNote} setProNote={setProNote} />}
            {tab === 'cover' && <CoverPane onClose={close} />}
            {tab === 'account' && <AccountPane onClose={close} />}
          </div>
        </div>
      )}
    </dialog>
  )
}
