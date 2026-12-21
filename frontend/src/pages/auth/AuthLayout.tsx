import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useAppearance } from '@/themes/ThemeProvider'
import { getTheme } from '@/themes/registry'
import './auth.css'

/** Form on the left, the chosen theme on the right with a glimpse of a day. Matches design/mockups/auth.html. */
export function AuthLayout({ switcher, preview, children }: { switcher: ReactNode; preview: ReactNode; children: ReactNode }) {
  const { theme } = useAppearance()
  return (
    <div className="authp min-h-dvh bg-paper text-ink">
      <section className="screen">
        <div className="side">
          <div className="top">
            <Link className="wordmark" to="/" aria-label="dockn home">dockn<i aria-hidden="true" /></Link>
            <p className="switch">{switcher}</p>
          </div>
          {children}
        </div>
        <div className="place" aria-hidden="true">
          <p className="cap">{getTheme(theme).place}</p>
          <div className="peekpage">{preview}</div>
        </div>
      </section>
    </div>
  )
}
