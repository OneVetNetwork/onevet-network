import { useState } from 'react'
import { accountUnavailable, supabase } from './supabase.js'

const confirmUrl = () => `${window.location.origin}/auth/confirm`
const resetUrl = () => `${window.location.origin}/auth/reset-password`
const privatePaths = ['/portal', '/profile', '/assessment', '/recommendations', '/saved-programs', '/referrals',
  '/admin', '/provider', '/shared-recommendations']
const emailLink = new URLSearchParams(window.location.hash.slice(1))
const tokenHash = emailLink.get('token_hash')
const linkType = emailLink.get('type')

export function AccountPage({ mode }) {
  const registration = mode === 'register'
  const recovery = mode === 'forgot-password'
  const title = registration ? 'Create an account' : recovery ? 'Reset your password' : 'Sign in'
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const params = new URLSearchParams(window.location.search)

  async function submit(event) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get('password')
    setBusy(true)
    setError('')
    try {
      if (registration) {
        const result = await supabase.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: confirmUrl() } })
        if (result.error) throw result.error
        setMessage('Check your inbox for a link to verify your email address.')
      } else if (recovery) {
        const result = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: resetUrl() })
        if (result.error) throw result.error
        setMessage('If an account uses that address, you’ll receive a link to reset your password.')
      } else {
        const result = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (result.error) throw result.error
        const next = params.get('next')
        const validNext = privatePaths.includes(next) || /^\/(recommendations|programs)\/[1-9]\d*$/.test(next || '')
        window.location.replace(validNext ? next : '/portal')
      }
    } catch (failure) {
      if (failure.code === 'email_not_confirmed') setError('Verify your email address before signing in.')
      else if (failure.code === 'invalid_credentials') setError('The email address or password is incorrect.')
      else if (failure.code === 'weak_password') setError('Choose a stronger password and try again.')
      else if (failure.status === 429) setError('Too many requests. Wait a few minutes and try again.')
      else setError('We couldn’t complete your request. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <h1>{title}</h1>
    {!supabase ? <p role="alert">{accountUnavailable}</p> : message ? <p role="status">{message}</p> : <>
      <form className="stack-form" onSubmit={submit}>
        <label htmlFor="email">Email address</label>
        <input id="email" name="email" type="email" autoComplete="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} required />
        {!recovery && <>
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete={registration ? 'new-password' : 'current-password'} minLength={registration ? 8 : undefined} maxLength={registration ? 72 : undefined} aria-describedby={registration ? 'password-help' : undefined} required />
          {registration && <p className="hint" id="password-help">Use at least 8 characters.</p>}
        </>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button button-primary" disabled={busy}>{busy ? 'Please wait…' : recovery ? 'Send reset link' : title}</button>
      </form>
    </>}
    <div className="account-links">
      {registration || recovery ? <a href="/login">Back to sign in</a> : <>
        <a href="/forgot-password">Forgot your password?</a>
        <a href="/register">Create an account</a>
      </>}
    </div>
  </>
}

export function EmailAction({ recovery, session }) {
  const [confirmed, setConfirmed] = useState(false)
  const [recoveryUserId, setRecoveryUserId] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [passwordSaved, setPasswordSaved] = useState(false)
  const title = recovery ? 'Reset your password' : 'Confirm your email'
  const validType = recovery ? linkType === 'recovery' : ['signup', 'email_change'].includes(linkType)

  async function verify() {
    setBusy(true)
    setError('')
    try {
      const { data, error: failure } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: linkType })
      if (failure || (recovery && !data.session)) throw new Error()
      if (recovery) setRecoveryUserId(data.session.user.id)
      window.history.replaceState(null, '', window.location.pathname)
      setConfirmed(true)
    } catch {
      setError('This link is invalid or has expired. Request a new link and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function savePassword(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const password = values.get('password')
    if (password !== values.get('repeat-password')) {
      setError('The passwords must match.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (user?.id !== recoveryUserId) {
        setError('Your session changed. Open a new reset link to continue.')
        return
      }
      const { error: failure } = await supabase.auth.updateUser({ password })
      if (failure) throw failure
      setPasswordSaved(true)
    } catch (failure) {
      setError(failure.code === 'same_password' ? 'Choose a password you haven’t used for this account.' : 'We couldn’t update your password. Try a stronger password or request a new reset link.')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <h1>{title}</h1>
    {!supabase ? <p role="alert">{accountUnavailable}</p> : !tokenHash || !validType ? <p role="alert">Open the link from your OneVet email to continue.</p> : null}
    {error && <p className="form-error" role="alert">{error}</p>}
    {supabase && tokenHash && validType && !confirmed && <button className="button button-primary" onClick={verify} disabled={busy}>
      {busy ? 'Checking link…' : recovery ? 'Continue to password reset' : 'Confirm email address'}
    </button>}
    {confirmed && !recovery && <>
      <p role="status">{linkType === 'email_change' ? 'Confirmation received. If you received a link at your other address, confirm that one too.' : 'Your email address is verified.'}</p>
      <a className="button button-primary" href="/portal">Go to my portal</a>
    </>}
    {confirmed && recovery && session?.user.id !== recoveryUserId && <p role="alert">Your session changed. Request a new reset link to continue.</p>}
    {confirmed && recovery && session?.user.id === recoveryUserId && (passwordSaved ? <>
      <p role="status">Your password has been updated.</p>
      <a className="button button-primary" href="/portal">Go to my portal</a>
    </> : <form className="stack-form" onSubmit={savePassword}>
      <label htmlFor="new-password">New password</label>
      <input id="new-password" name="password" type="password" autoComplete="new-password" minLength={8} maxLength={72} required />
      <p className="hint">Use at least 8 characters.</p>
      <label htmlFor="repeat-password">Confirm new password</label>
      <input id="repeat-password" name="repeat-password" type="password" autoComplete="new-password" minLength={8} maxLength={72} required />
      <button className="button button-primary" disabled={busy}>{busy ? 'Updating password…' : 'Update password'}</button>
    </form>)}
    <div className="account-links">
      {recovery && !passwordSaved && <a href="/forgot-password">Request a new reset link</a>}
      <a href="/login">Back to sign in</a>
    </div>
  </>
}
