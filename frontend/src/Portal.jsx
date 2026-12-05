import { useEffect, useState } from 'react'
import { apiRequest } from './api.js'
import { PageHeading } from './Layout.jsx'
import { PortalNavigation } from './PortalNavigation.jsx'
import { DeletePrivateData } from './PrivateData.jsx'
import { PortalRecommendations } from './Recommendations.jsx'
import { states } from './states.js'
import { accountUnavailable, supabase } from './supabase.js'

const branches = {
  army: 'Army', navy: 'Navy', air_force: 'Air Force', marine_corps: 'Marine Corps',
  coast_guard: 'Coast Guard', space_force: 'Space Force', national_guard: 'National Guard',
  reserve: 'Reserve', other: 'Other', prefer_not_to_say: 'Prefer not to say',
}

function ProfileForm({ profile, onSave, onCancel }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const savedState = profile.preferred_state_code

  async function save(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      await onSave({
        first_name: fields.get('first_name').trim(),
        last_name: fields.get('last_name').trim(),
        service_branch: fields.get('service_branch') || null,
        preferred_state_code: fields.get('preferred_state_code') || null,
        local_only: fields.has('local_only'),
        nonprofit_only: fields.has('nonprofit_only'),
      })
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return <form className="stack-form" onSubmit={save} aria-label="Profile details">
    <label htmlFor="first-name">First name</label>
    <input id="first-name" name="first_name" autoComplete="given-name" defaultValue={profile.first_name || ''} maxLength={80} required />
    <label htmlFor="last-name">Last name</label>
    <input id="last-name" name="last_name" autoComplete="family-name" defaultValue={profile.last_name || ''} maxLength={80} required />
    <label htmlFor="service-branch">Military service branch</label>
    <select id="service-branch" name="service_branch" defaultValue={profile.service_branch || ''}>
      <option value="">Select a branch (optional)</option>
      {Object.entries(branches).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
    </select>
    <label htmlFor="preferred-state">Preferred state or territory</label>
    <select id="preferred-state" name="preferred_state_code" defaultValue={savedState || ''}>
      <option value="">Select a state or territory (optional)</option>
      {savedState && !states[savedState] && <option value={savedState}>{savedState}</option>}
      {Object.entries(states).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
    </select>
    <fieldset className="profile-preferences">
      <legend>Program preferences</legend>
      <label><input type="checkbox" name="local_only" defaultChecked={profile.local_only} /> Local programs only</label>
      <label><input type="checkbox" name="nonprofit_only" defaultChecked={profile.nonprofit_only} /> Nonprofit programs only</label>
    </fieldset>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="button-row">
      <button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
      <button className="button button-secondary" type="button" onClick={onCancel} disabled={busy}>Cancel</button>
    </div>
  </form>
}

function EmailSettings({ email }) {
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  async function updateEmail(event) {
    event.preventDefault()
    const address = new FormData(event.currentTarget).get('email').trim()
    setBusy(true)
    setStatus('')
    setError('')
    try {
      if (address.toLowerCase() === email.toLowerCase()) {
        setError('Enter an email address different from your current one.')
        return
      }
      const { error: failure } = await supabase.auth.updateUser({ email: address }, {
        emailRedirectTo: `${window.location.origin}/auth/confirm`,
      })
      if (failure) throw failure
      setStatus('Check your current and new inboxes for confirmation links. Your email changes after confirmation.')
    } catch {
      setError('Could not request an email change. Check the address and try again.')
    } finally {
      setBusy(false)
    }
  }

  return <details className="email-settings">
    <summary>Change email address</summary>
    <form className="stack-form" onSubmit={updateEmail}>
      <label htmlFor="new-email">New email address</label>
      <input id="new-email" name="email" type="email" maxLength={254} autoComplete="email" required />
      {status && <p role="status">{status}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button button-secondary" disabled={busy}>{busy ? 'Sending…' : 'Send confirmation links'}</button>
    </form>
  </details>
}

function ProfileDetails({ profile }) {
  return <dl className="profile-details">
    <dt>Name</dt><dd>{[profile.first_name, profile.last_name].filter(Boolean).join(' ') || 'Not provided'}</dd>
    <dt>Email address</dt><dd>{profile.email}</dd>
    <dt>Military service branch</dt><dd>{branches[profile.service_branch] || 'Not selected'}</dd>
    <dt>Preferred state or territory</dt><dd>{states[profile.preferred_state_code] || profile.preferred_state_code || 'Not selected'}</dd>
    <dt>Local programs only</dt><dd>{profile.local_only ? 'Yes' : 'No'}</dd>
    <dt>Nonprofit programs only</dt><dd>{profile.nonprofit_only ? 'Yes' : 'No'}</dd>
  </dl>
}

export function Portal({ path, session }) {
  const [profile, setProfile] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState(false)
  const [saved, setSaved] = useState(false)
  const [dataDeleted, setDataDeleted] = useState(false)
  const token = session?.access_token

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    apiRequest('/api/profile', { token, signal: controller.signal })
      .then(data => {
        setProfile(data)
        setError('')
      })
      .catch(failure => {
        if (failure.name === 'AbortError') return
        setProfile(null)
        setError(failure.message)
      })
    return () => controller.abort()
  }, [token, attempt])

  async function save(data) {
    const updated = await apiRequest('/api/profile', { token, data })
    setProfile(updated)
    setEditing(false)
    setSaved(true)
    setDataDeleted(false)
  }

  function afterDeletion() {
    setProfile(null)
    setSaved(false)
    setDataDeleted(true)
    setAttempt(current => current + 1)
  }

  if (!token) return <div className="wrap content-section prose">
    <h1>{path === '/profile' ? 'My profile' : 'My veteran portal'}</h1>
    {session === undefined ? <p role="status">Loading your account…</p> : !supabase ? <p role="alert">{accountUnavailable}</p> : <>
      <p>Sign in to view and update your private profile.</p>
      <div className="button-row">
        <a className="button button-primary" href={`/login?next=${encodeURIComponent(path)}`}>Sign in</a>
        <a className="button button-secondary" href="/register">Create an account</a>
      </div>
    </>}
  </div>

  const complete = Boolean(profile?.first_name && profile?.last_name)
  return <>
    <PageHeading title={path === '/profile' ? 'My profile' : profile?.first_name ? `Welcome, ${profile.first_name}` : 'My veteran portal'} />
    <div className="wrap content-section portal-layout">
      <div>
      <section>
        <h2>{editing ? complete ? 'Edit your profile' : 'Create your profile' : 'Your profile'}</h2>
        {saved && <p role="status">Profile saved.</p>}
        {dataDeleted && <p role="status">Your private OneVet data was deleted. You can create a new profile here.</p>}
        {error ? <>
          <p className="form-error" role="alert">{error}</p>
          <button className="button button-secondary" onClick={() => { setError(''); setAttempt(attempt + 1) }}>Try again</button>
        </> : !profile ? <p role="status">Loading your profile…</p> : editing ? <ProfileForm profile={profile} onSave={save} onCancel={() => setEditing(false)} /> : <>
          {!complete && <p>Add your name and any program preferences you want to keep in your portal.</p>}
          <ProfileDetails profile={profile} />
          <div className="button-row">
            <button className="button button-primary" onClick={() => { setSaved(false); setEditing(true) }}>{complete ? 'Edit profile' : 'Create profile'}</button>
            <a href="/assessment">Start or resume needs assessment</a>
          </div>
          <EmailSettings email={profile.email} />
          {path === '/profile' && <DeletePrivateData token={token} onDeleted={afterDeletion} />}
        </>}
      </section>
      {path === '/portal' && <PortalRecommendations token={token} />}
      </div>
      <PortalNavigation path={path} role={profile?.account_role} />
    </div>
  </>
}
