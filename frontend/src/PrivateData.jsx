import { useState } from 'react'
import { apiRequest } from './api.js'

const confirmation = 'DELETE MY DATA'

export function DeletePrivateData({ token, onDeleted }) {
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function remove(event) {
    event.preventDefault()
    if (answer !== confirmation) return
    setBusy(true)
    setError('')
    try {
      await apiRequest('/api/privacy/delete-data', { token, method: 'POST', data: { confirmation: answer } })
      onDeleted()
    } catch (failure) {
      setError(failure.message)
      setBusy(false)
    }
  }

  return <details className="content-divider">
    <summary>Delete profile data and recommendation history</summary>
    <p>This permanently removes your profile details and preferences, assessment drafts and answers, recommendation
      history, shares, saved programs, support plan, and any program reports you filed. Your sign-in email and account
      role stay on file so you can sign in and start again.</p>
    <form className="stack-form" onSubmit={remove}>
      <label>Type {confirmation} to confirm
        <input value={answer} autoComplete="off" onChange={event => setAnswer(event.target.value)} required />
      </label>
      <button className="button button-primary" disabled={answer !== confirmation || busy}>
        {busy ? 'Deleting…' : 'Permanently delete my data'}
      </button>
      {error && <p className="form-error" role="alert">{error}</p>}
    </form>
  </details>
}
