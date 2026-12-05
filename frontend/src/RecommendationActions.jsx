import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { apiRequest, useApi } from './api.js'
import { useProgramSaves } from './programSavesContext.js'

export function AddToSupportPlan({ assessmentId, program }) {
  const { token } = useProgramSaves()
  const [busy, setBusy] = useState(false)
  const [record, setRecord] = useState(null)
  const [error, setError] = useState('')

  async function add() {
    setBusy(true)
    setError('')
    try {
      setRecord(await apiRequest('/api/referrals', { token, method: 'POST', data: { assessment_id: assessmentId, program_id: program.id } }))
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return <span className="program-save">
    {record ? <span><span role="status">{record.created ? 'Added to support plan.' : 'Already in support plan.'}</span>{' '}<a href="/referrals">View plan</a></span>
      : <button className="button button-secondary" type="button" aria-label={`Add ${program.name} to support plan`} disabled={busy} onClick={add}>
        {busy ? 'Adding…' : 'Add to support plan'}
      </button>}
    {error && <span className="form-error" role="alert">{error}</span>}
  </span>
}

export function RecommendationShare({ id, token }) {
  const path = `/api/assessments/${id}/shares`
  const referralsPath = `/api/assessments/${id}/referral-access`
  const [open, setOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const result = useApi(open ? referralsPath : null, attempt, token)
  const [updated, setUpdated] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const shares = updated || result.data

  async function change(recipient) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await (recipient
        ? apiRequest(`${path}/${recipient.recipient_id}`, { token, method: 'DELETE' })
        : apiRequest(path, { token, method: 'POST', data: { email: email.trim() } }))
      setUpdated(null)
      setAttempt(value => value + 1)
      setMessage(recipient ? 'Recommendation access revoked.' : 'Recommendations shared.')
      if (!recipient) setEmail('')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  async function changeReferralAccess(recipient, access) {
    if (access === recipient.referral_access) return
    const prompt = {
      none: 'Remove this recipient’s access to support-plan progress?',
      view: 'Allow this case manager to see the status of support-plan items from this assessment?',
      update: 'Allow this case manager to see and change the status of support-plan items from this assessment?',
    }
    if (!window.confirm(prompt[access])) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      setUpdated(await apiRequest(`${referralsPath}/${recipient.recipient_id}`, { token, method: 'PUT', data: { access } }))
      setMessage('Support-plan permission updated.')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return <details className="content-divider results-share" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Manage sharing</summary>
    <p>Share these results with a registered case manager or caregiver. They can open the results from their OneVet portal.</p>
    <form className="stack-form" onSubmit={event => { event.preventDefault(); change() }}>
      <label htmlFor="share-email">Recipient’s verified email</label>
      <input id="share-email" type="email" maxLength={254} required value={email} onChange={event => setEmail(event.target.value)} />
      <button className="button button-secondary" type="submit" disabled={busy}>Share recommendations</button>
    </form>
    {message && <p role="status">{message}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {!shares && result.loading && <p role="status">Loading shares…</p>}
    {!shares && result.error && <p role="alert">{result.error} <button className="text-button" type="button" onClick={() => setAttempt(attempt + 1)}>Try again</button></p>}
    {shares?.length > 0 && <ul className="veteran-history">
      {shares.map(recipient => <li className="share-recipient" key={recipient.recipient_id}>
        <span>{recipient.email || 'Registered recipient'}</span>
        {recipient.can_receive_referrals && <label>
          Support-plan access
          <select disabled={busy} value={recipient.referral_access} onChange={event => changeReferralAccess(recipient, event.target.value)}>
            <option value="none">None</option>
            <option value="view">View progress</option>
            <option value="update">View and update progress</option>
          </select>
        </label>}
        <button className="text-button" type="button" disabled={busy}
          aria-label={`Revoke access for ${recipient.email || 'this recipient'}`} onClick={() => change(recipient)}>Revoke access</button>
      </li>)}
    </ul>}
    {shares?.length === 0 && <p>No active shares.</p>}
  </details>
}

export function RecommendationExport({ id, token }) {
  const path = `/api/assessments/${id}/recommendations`
  const [printText, setPrintText] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const active = useRef(null)
  useEffect(() => () => active.current?.abort(), [])

  async function deliver(action) {
    setBusy(action)
    setError('')
    setStatus('')
    const controller = new AbortController()
    active.current = controller
    try {
      if (action === 'email') {
        const result = await apiRequest(`${path}/email`, { token, method: 'POST', signal: controller.signal })
        if (result.status !== 'queued') throw new Error('The mail service did not confirm acceptance.')
        setStatus('The mail service queued the message. Check your verified inbox for delivery.')
        return
      }
      const result = await apiRequest(`${path}/export`, { token, signal: controller.signal })
      if (action === 'print') {
        flushSync(() => setPrintText(result.content))
        window.print()
      } else {
        const url = URL.createObjectURL(new Blob([result.content], { type: 'text/plain;charset=utf-8' }))
        const link = document.createElement('a')
        link.href = url
        link.download = result.filename
        document.body.appendChild(link)
        link.click()
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message)
    } finally {
      if (!controller.signal.aborted) setBusy('')
    }
  }

  return <>
    <div className="recommendation-screen">
    <div className="button-row recommendation-delivery">
      <button className="button button-secondary" type="button" disabled={!!busy} onClick={() => deliver('download')}>Download results</button>
      <button className="button button-secondary" type="button" disabled={!!busy} onClick={() => deliver('print')}>Print or save as PDF</button>
      <button className="button button-secondary" type="button" disabled={!!busy} onClick={() => deliver('email')}>{busy === 'email' ? 'Requesting email…' : 'Email to my verified address'}</button>
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    </div>
    {printText && <pre className="recommendation-print">{printText}</pre>}
  </>
}
