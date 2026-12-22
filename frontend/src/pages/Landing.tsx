import { Link } from 'react-router-dom'
import { Check, FileText, Image as ImageIcon, ListChecks, MessageSquare, NotebookPen, PenTool, Search, SquareCheck, Sun, SunMoon } from 'lucide-react'
import { useAppearance } from '@/themes/ThemeProvider'
import { SAMPLE_PHOTO_CREDITS, THEMES, getTheme, type ThemeKey } from '@/themes/registry'
import { AiMark } from '@/features/ai/AiMark'
import '@/features/landing/landing.css'

const ic = { className: 'icon', 'aria-hidden': true } as const

function ThemeTiles({ kind, start }: { kind: 'place' | 'sky'; start: number }) {
  const { theme, setTheme } = useAppearance()
  return (
    <fieldset className="places">
      <legend>{kind === 'place' ? 'Places' : 'Skies'}</legend>
      {THEMES.filter((t) => t.kind === kind).map((t, i) => (
        <div key={t.key} className={`tile wp-${t.key}`}>
          <input type="radio" name="theme" id={`p${start + i}`} value={t.key} checked={theme === t.key} onChange={() => void setTheme(t.key as ThemeKey)} />
          <label htmlFor={`p${start + i}`}>
            <span>
              <b>{t.label}</b>
              <small>{t.sub}</small>
            </span>
            <span className="tier">{t.tier === 'free' ? 'Free' : 'Pro'}</span>
          </label>
        </div>
      ))}
    </fieldset>
  )
}

/** The public landing page. Matches design/mockups/landing.html. */
export default function Landing() {
  const { theme, resolvedMode, setMode } = useAppearance()
  const toggleMode = () => void setMode(resolvedMode === 'dark' ? 'light' : 'dark')
  const modeLabel = resolvedMode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
  const credits = [...THEMES.filter((t) => t.credit).map((t) => ({ name: t.label, ...t.credit! })), ...SAMPLE_PHOTO_CREDITS.map((c) => ({ name: 'Lake Clearwater', ...c }))]

  return (
    <div className="landing min-h-dvh bg-paper text-ink">
      <header className="nav">
        <Link className="wordmark" to="/" aria-label="dockn home">
          dockn<i aria-hidden="true" />
        </Link>
        <a className="link" href="#s-plan">Today</a>
        <a className="link" href="#s-places">Themes</a>
        <a className="link" href="#s-plans">Pricing</a>
        <button className="iconbtn" type="button" aria-label={modeLabel} onClick={toggleMode}>
          <SunMoon {...ic} />
        </button>
        <Link className="btn btn--photo" to="/login">Log in</Link>
      </header>

      <main>
        <section className="hero" aria-labelledby="h">
          <div className="copy container">
            <h1 id="h">Your whole day, on one page.</h1>
            <p className="lede">Tasks, journal, notes and whiteboards land on today, as they happen.</p>
            <div className="actions">
              <Link className="btn" to="/register">Start today’s page</Link>
            </div>
          </div>
          <p className="place">{getTheme(theme).place}</p>

          <div className="wrap">
            <div className="window" aria-label="Example of a Today page">
              <div className="w-side" aria-hidden="true">
                <span className="wm">dockn<i /></span>
                <span className="w-nav on"><Sun {...ic} />Today</span>
                <span className="w-nav"><ListChecks {...ic} />Tasks</span>
                <span className="w-nav"><NotebookPen {...ic} />Journal</span>
                <span className="w-nav"><FileText {...ic} />Notes</span>
                <span className="w-nav"><PenTool {...ic} />Whiteboards</span>
                <span className="w-nav"><MessageSquare {...ic} /><AiMark size="nav" /></span>
              </div>
              <div className="w-sheet">
                <div className="w-cover" />
                <div className="w-page">
                  <p className="dn">Monday 21 December</p>
                  <p className="sum">One photo, three tasks, a journal entry and a note so far</p>
                  <div className="row">
                    <span className="t">07:50</span>
                    <div className="mini">
                      <img src="/themes/wp-clearwater.jpg" width={2560} height={1440} alt="" />
                      <p>Walked the long way round the lake.</p>
                    </div>
                  </div>
                  <div className="row">
                    <span className="t">08:40</span>
                    <ul className="tasks">
                      <li className="task"><span className="box on" /><span className="done">Pin the Rust image</span><span className="chip backend" style={{ ['--tag' as string]: 'var(--tag-amber)' }}>backend</span></li>
                      <li className="task"><span className="box" />Sketch the landing hero<span className="chip design" style={{ ['--tag' as string]: 'var(--tag-blue)' }}>design</span></li>
                      <li className="task"><span className="box" />Book the boiler service<span className="chip home" style={{ ['--tag' as string]: 'var(--tag-rose)' }}>home</span></li>
                    </ul>
                  </div>
                  <div className="row">
                    <span className="t">09:05</span>
                    <p className="mini">Deploy is green again. Less of a dashboard, more of a page I already started.</p>
                  </div>
                </div>
              </div>
            </div>
            <div className="float palette-f" aria-hidden="true">
              <div className="q"><Search {...ic} />dentist<span className="caret" /><span className="kbd">esc</span></div>
              <ul>
                <li className="on"><SquareCheck {...ic} />Book the <mark>dentist</mark><small>Fri 18 Dec</small></li>
                <li><NotebookPen {...ic} />Moved the <mark>dentist</mark> again<small>Mon 7 Dec</small></li>
              </ul>
            </div>
            <div className="float toast-f" aria-hidden="true"><Check {...ic} />Two tasks moved to today<b>Undo</b></div>
          </div>
        </section>

        <section className="sec container" id="s-plan" aria-labelledby="s-plan-h">
          <div className="chapter">
            <time className="hour" dateTime="08:40">08:40</time>
            <div className="split">
              <div className="head">
                <h2 id="s-plan-h">Yesterday asks before today starts.</h2>
                <p className="lede">Last week’s unfinished tasks wait for an answer.</p>
              </div>
              <div className="work stage">
                <div className="panel">
                  <p className="q">Two left over from last week</p>
                  <ul>
                    <li><span>Write the release notes<small>from Thursday</small></span><button className="btn btn--quiet btn--small" type="button" tabIndex={-1}>Bring in</button><button className="go" type="button" tabIndex={-1}>Let go</button></li>
                    <li><span>Book the dentist<small>from Friday</small></span><button className="btn btn--quiet btn--small" type="button" tabIndex={-1}>Bring in</button><button className="go" type="button" tabIndex={-1}>Let go</button></li>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="sec container" aria-labelledby="s-write-h">
          <div className="chapter">
            <time className="hour" dateTime="11:15">11:15</time>
            <div>
              <h2 id="s-write-h">Write, then type a slash.</h2>
              <p className="lede">Photos, tasks, notes and boards start inside the journal and keep their time.</p>
              <div className="stage stage--sharp">
                <div className="editor">
                  <div className="panel">
                    <p>Walked up through the mist before the call. Two things to chase this week.</p>
                    <figure>
                      <img src="/themes/wp-trossachs.jpg" width={2560} height={1303} alt="Morning mist over fields and trees below a mountain at sunrise" loading="lazy" />
                      <figcaption>The Trossachs, 07:12</figcaption>
                    </figure>
                    <p><span className="slash">/</span>ta<span className="caret" aria-hidden="true" /></p>
                  </div>
                  <div className="menu" aria-hidden="true">
                    <p>Insert</p>
                    <ul>
                      <li aria-selected="true"><SquareCheck {...ic} />Task</li>
                      <li><FileText {...ic} />Note</li>
                      <li><ImageIcon {...ic} />Photo</li>
                      <li><PenTool {...ic} />Whiteboard</li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="sec container" aria-labelledby="s-find-h">
          <div className="chapter">
            <time className="hour" dateTime="14:02">14:02</time>
            <div className="split flip">
              <div className="head">
                <h2 id="s-find-h">Find anything by the day it happened.</h2>
                <p className="lede">Press <span className="kbd">⌘&nbsp;K</span> anywhere. Search reads tasks, notes and every journal page.</p>
              </div>
              <div className="work stage">
                <div className="find">
                  <div className="q"><Search {...ic} />dentist<span className="caret" aria-hidden="true" /><span className="kbd">esc</span></div>
                  <table>
                    <thead><tr><th scope="col">Result</th><th scope="col" className="r">Day</th></tr></thead>
                    <tbody>
                      <tr className="hit"><td>Book the <mark>dentist</mark></td><td className="r">Friday 18 December</td></tr>
                      <tr><td>Journal: moved the <mark>dentist</mark> again</td><td className="r">Monday 7 December</td></tr>
                      <tr><td>Note: the <mark>dentist</mark> receipt</td><td className="r">Tuesday 24 November</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="sec container" id="s-places" aria-labelledby="s-places-h">
          <div className="chapter">
            <time className="hour" dateTime="21:30">21:30</time>
            <div>
              <h2 id="s-places-h">Pick a place or a sky.</h2>
              <p className="lede">Each one sets the backdrop, the cover and the accent, in light and dark. Try one: this page follows.</p>
              <div className="group-h"><h3>Places</h3><p>Photographs of real landscapes.</p></div>
              <ThemeTiles kind="place" start={1} />
              <div className="group-h"><h3>Skies</h3><p>Gradients made for dockn.</p></div>
              <ThemeTiles kind="sky" start={7} />
              <button className="btn btn--quiet modes" type="button" onClick={toggleMode}>
                <SunMoon {...ic} />
                {resolvedMode === 'dark' ? 'Light mode' : 'Dark mode'}
              </button>
            </div>
          </div>
        </section>

        <section className="sec container" id="s-plans" aria-labelledby="s-plans-h">
          <div className="chapter last">
            <span className="hour" aria-hidden="true" />
            <div>
              <h2 id="s-plans-h">Free for the day. Pro for the view.</h2>
              <table className="plans">
                <thead>
                  <tr>
                    <th scope="col"><span className="visually-hidden">Included</span></th>
                    <th scope="col">Free<small>Everything in dockn</small></th>
                    <th scope="col">Pro<small>Coming soon</small></th>
                  </tr>
                </thead>
                <tbody>
                  <tr><th scope="row">Today page, tasks, journal, notes, whiteboards</th><td>Included</td><td>Included</td></tr>
                  <tr><th scope="row">Light and dark</th><td>Included</td><td>Included</td></tr>
                  <tr><th scope="row">Places and skies</th><td>Lyngen and Dusk</td><td>All twelve</td></tr>
                  <tr><th scope="row">Your own photo as a cover</th><td className="no">Not included</td><td>Included</td></tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section className="close" aria-labelledby="s-close">
          <h2 id="s-close">Today’s page is already open.</h2>
          <Link className="btn" to="/register">Start today’s page</Link>
        </section>
      </main>

      <footer className="foot">
        <div className="container">
          <Link className="wordmark" to="/" aria-label="dockn home">dockn<i aria-hidden="true" /></Link>
          <Link to="/login">Log in</Link>
          <Link to="/register">Sign up</Link>
          <p className="credits">
            Photographs from Wikimedia Commons:{' '}
            {credits.map((c, i) => (
              <span key={c.url}>
                {c.name} by <a href={c.url} target="_blank" rel="noreferrer">{c.author}</a>, {c.license}
                {i < credits.length - 1 ? '; ' : '. '}
              </span>
            ))}
            Skies rendered for dockn.
          </p>
        </div>
      </footer>
    </div>
  )
}
