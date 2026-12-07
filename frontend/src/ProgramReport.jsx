import { useState } from 'react'
import { apiRequest } from './api.js'
import { reportReasons } from './recordLabels.js'

export function ProgramReport({ id, session }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [received, setReceived] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setReceived(false)
    try {
      await apiRequest(`/api/programs/${id}/report`, {
        method: 'POST', token: session.access_token, data: { reason },
      })
      setReceived(true)
      setReason('')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return <details className="content-divider">
    <summary>Report incorrect information</summary>
    {session === undefined ? <p role="status">Loading your account…</p>
      : !session ? <p><a href={`/login?next=%2Fprograms%2F${id}`}>Sign in</a> to report a problem with this listing.</p>
        : <form className="stack-form" onSubmit={submit}>
          <label>Reason for report
            <select required value={reason} onChange={event => setReason(event.target.value)}>
              <option value="">Choose a reason</option>
              {Object.entries(reportReasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <button className="button button-secondary" disabled={busy}>Send report</button>
          {received && <p role="status">Your report is in the review queue.</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
        </form>}
  </details>
}
