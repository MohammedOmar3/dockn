import type React from 'react'
import { useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AlertCircle } from 'lucide-react'
import { ApiError } from '@/api/client'
import { useAuth } from '@/context/AuthContext'
import { apiErrorMessage } from '@/lib/errors'
import { AuthLayout } from './AuthLayout'

type Field = 'first_name' | 'last_name' | 'email' | 'password'

export default function Register() {
  const { register } = useAuth()
  const navigate = useNavigate()
  const [form, setForm] = useState<Record<Field, string>>({ first_name: '', last_name: '', email: '', password: '' })
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [alert, setAlert] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [show, setShow] = useState(false)
  const refs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({})

  const validate = () => {
    const e: Partial<Record<Field, string>> = {}
    if (!form.first_name.trim()) e.first_name = 'Enter your first name.'
    if (!form.last_name.trim()) e.last_name = 'Enter your last name.'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) e.email = 'Enter an email like name@example.com.'
    if (form.password.length < 8) e.password = 'Use at least 8 characters.'
    else if (form.password.length > 128) e.password = 'Use 128 characters or fewer.'
    setErrors(e)
    const first = (['first_name', 'last_name', 'email', 'password'] as Field[]).find((f) => e[f])
    if (first) refs.current[first]?.focus()
    return !first
  }

  const submit = async (ev: FormEvent) => {
    ev.preventDefault()
    setAlert(null)
    if (!validate()) return
    setBusy(true)
    try {
      await register({ ...form, first_name: form.first_name.trim(), last_name: form.last_name.trim(), email: form.email.trim() })
      navigate('/today', { replace: true })
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setErrors({ email: 'An account with this email already exists. Log in instead.' })
        refs.current.email?.focus()
      } else setAlert(apiErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const field = (name: Field, label: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <div className="field">
      {name === 'password' ? (
        <div className="labelrow">
          <label htmlFor={`su-${name}`}>{label}</label>
          <button className="peek" type="button" aria-controls={`su-${name}`} onClick={() => setShow((s) => !s)}>{show ? 'Hide' : 'Show'}</button>
        </div>
      ) : (
        <label htmlFor={`su-${name}`}>{label}</label>
      )}
      <input
        ref={(el) => (refs.current[name] = el)}
        id={`su-${name}`}
        name={name}
        value={form[name]}
        aria-invalid={errors[name] ? true : undefined}
        aria-describedby={`su-${name}-help`}
        onChange={(e) => setForm({ ...form, [name]: e.target.value })}
        {...props}
      />
      <span className="help" id={`su-${name}-help`} style={errors[name] ? { color: 'var(--color-error)' } : undefined}>
        {errors[name] ?? (name === 'password' ? 'At least 8 characters' : '')}
      </span>
    </div>
  )

  return (
    <AuthLayout
      switcher={<>Have an account? <Link to="/login">Log in</Link></>}
      preview={
        <>
          <p className="dn">Your first page</p>
          <p className="sum">Empty until you add something. Start with one task.</p>
          <ul>
            <li className="now"><time>now</time><span>Type / for a task, note, board or photo</span></li>
          </ul>
        </>
      }
    >
      <form className="form" onSubmit={submit} noValidate>
        <h1>Start with today.</h1>
        <p className="lede">Four fields. Your first page opens straight after.</p>
        {alert && (
          <div className="alert" role="alert">
            <AlertCircle className="icon" aria-hidden="true" />
            <span>{alert}</span>
          </div>
        )}
        <div className="fields">
          <div className="pair">
            {field('first_name', 'First name', { type: 'text', autoComplete: 'given-name' })}
            {field('last_name', 'Last name', { type: 'text', autoComplete: 'family-name' })}
          </div>
          {field('email', 'Email', { type: 'email', autoComplete: 'email', inputMode: 'email' })}
          {field('password', 'Password', { type: show ? 'text' : 'password', autoComplete: 'new-password' })}
        </div>
        <button className="btn" type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy ? 'Creating account…' : 'Create account'}
        </button>
      </form>
    </AuthLayout>
  )
}
