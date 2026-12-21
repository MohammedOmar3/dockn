import { useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AlertCircle } from 'lucide-react'
import { ApiError } from '@/api/client'
import { useAuth } from '@/context/AuthContext'
import { apiErrorMessage } from '@/lib/errors'
import { AuthLayout } from './AuthLayout'

const weekday = () => new Date().toLocaleDateString('en-GB', { weekday: 'long' })
const today = () => new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: Location } | null)?.from?.pathname ?? '/today'
  const emailRef = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [alert, setAlert] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!email.trim() || !password) {
      setAlert('Enter your email and password.')
      emailRef.current?.focus()
      return
    }
    setBusy(true)
    setAlert(null)
    try {
      await login(email.trim(), password)
      navigate(from, { replace: true })
    } catch (err) {
      setAlert(err instanceof ApiError && err.status === 401 ? 'That email and password don’t match an account. Check both and try again.' : apiErrorMessage(err))
      emailRef.current?.focus()
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthLayout
      switcher={<>New here? <Link to="/register">Create an account</Link></>}
      preview={
        <>
          <p className="dn">{today()}</p>
          <p className="sum">Pick up where you left off</p>
          <ul>
            <li className="now"><time>now</time><span>Your page is waiting</span></li>
          </ul>
        </>
      }
    >
      <form className="form" onSubmit={submit} noValidate>
        <h1>Your {weekday()} is waiting.</h1>
        <p className="lede">Log in to open today’s page.</p>
        {alert && (
          <div className="alert" role="alert">
            <AlertCircle className="icon" aria-hidden="true" />
            <span>{alert}</span>
          </div>
        )}
        <div className="fields">
          <div className="field">
            <label htmlFor="li-email">Email</label>
            <input ref={emailRef} id="li-email" name="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="li-pass">Password</label>
            <input id="li-pass" name="password" type="password" autoComplete="current-password" aria-invalid={alert ? true : undefined} value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
        </div>
        <button className="btn" type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
    </AuthLayout>
  )
}
