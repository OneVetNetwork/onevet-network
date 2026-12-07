import { useEffect, useRef, useState } from 'react'
import { apiRequest, useApi } from './api.js'
import { PageHeading } from './Layout.jsx'
import { states } from './states.js'
import { accountUnavailable, supabase } from './supabase.js'

const stepTitles = ['What do you need help with?', 'Where would you prefer to receive help?', 'Review your answers']

function newDraft(profile, source) {
  const preferences = source && !source.use_profile_preferences ? source : profile
  return {
    draft_key: crypto.randomUUID(),
    category_ids: source?.assessment_needs.map(need => need.category_id) || [],
    preferred_state_code: preferences.preferred_state_code,
    preferred_city: preferences.preferred_city || null,
    local_only: preferences.local_only,
    nonprofit_only: preferences.nonprofit_only,
    step: 1,
  }
}

function LocationChoices({ draft, onChange, error }) {
  const state = draft.preferred_state_code
  const cities = useApi(state ? `/api/service-areas?state=${encodeURIComponent(state)}` : null)
  return <>
    <div className="stack-form">
      <label htmlFor="assessment-state">Preferred state or territory</label>
      <select id="assessment-state" value={state || ''} onChange={event => onChange({ preferred_state_code: event.target.value || null, preferred_city: null })}
        aria-invalid={error && !state ? true : undefined} aria-describedby={error ? 'assessment-validation' : undefined}>
        <option value="">No state preference</option>
        {state && !states[state] && <option value={state}>{state}</option>}
        {Object.entries(states).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </select>
      <label htmlFor="assessment-city">Preferred city (optional)</label>
      <select id="assessment-city" value={draft.preferred_city || ''} disabled={!state || cities.loading}
        onChange={event => onChange({ preferred_city: event.target.value || null })}>
        <option value="">{cities.loading ? 'Loading cities…' : state ? 'No city preference' : 'Select a state first'}</option>
        {draft.preferred_city && !cities.data?.includes(draft.preferred_city) && <option>{draft.preferred_city}</option>}
        {cities.data?.map(city => <option key={city}>{city}</option>)}
      </select>
      {cities.error && <p className="hint" role="status">City choices are temporarily unavailable. You can save a state preference.</p>}
    </div>
    <fieldset className="assessment-choices">
      <legend>Program preferences</legend>
      <label className="check-label"><input type="checkbox" checked={draft.local_only} onChange={event => onChange({ local_only: event.target.checked })} /> Local programs only</label>
      <label className="check-label"><input type="checkbox" checked={draft.nonprofit_only} onChange={event => onChange({ nonprofit_only: event.target.checked })} /> Nonprofit programs only</label>
    </fieldset>
  </>
}

function AssessmentWizard({ initial, token, practice = false }) {
  const { profile, categories } = initial
  const [draft, setDraft] = useState(() => initial.draft ? {
    ...initial.draft, category_ids: initial.draft.category_ids.filter(id => categories.some(category => category.id === id)),
  } : newDraft(profile, initial.source))
  const [receipt, setReceipt] = useState(initial.draft || initial.source ? null : initial.latest)
  const [practiceComplete, setPracticeComplete] = useState(false)
  const [validation, setValidation] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saveStatus, setSaveStatus] = useState(initial.draft ? 'saved' : 'idle')
  const [submitting, setSubmitting] = useState(false)
  const [submissionRevision, setSubmissionRevision] = useState(null)
  const [submitError, setSubmitError] = useState('')
  const pending = useRef(Promise.resolve())
  const requestScope = useRef(null)
  const stepHeading = useRef(null)

  useEffect(() => { stepHeading.current?.focus() }, [draft.step, receipt, practiceComplete])

  useEffect(() => {
    const controller = new AbortController()
    requestScope.current = controller
    function stopRequests() { controller.abort() }
    window.addEventListener('onevet-signed-out', stopRequests)
    return () => {
      stopRequests()
      window.removeEventListener('onevet-signed-out', stopRequests)
    }
  }, [])

  useEffect(() => {
    if (saveStatus !== 'saving' && saveStatus !== 'failed') return
    function warn(event) {
      event.preventDefault()
      event.returnValue = ''
    }
    function clearWarning() { window.removeEventListener('beforeunload', warn) }
    window.addEventListener('beforeunload', warn)
    window.addEventListener('onevet-signed-out', clearWarning)
    return () => {
      clearWarning()
      window.removeEventListener('onevet-signed-out', clearWarning)
    }
  }, [saveStatus])

  function save(next) {
    setDraft(next)
    if (practice) return
    setSaveError('')
    setSaveStatus('saving')
    const signal = requestScope.current.signal
    const request = pending.current.catch(() => null).then(() => apiRequest('/api/assessment/draft', { token, method: 'PUT', data: next, signal }))
    pending.current = request
    request.then(() => {
      if (!signal.aborted && pending.current === request) setSaveStatus('saved')
    }, error => {
      if (signal.aborted || pending.current !== request) return
      setSaveStatus('failed')
      setSaveError(error.message)
    })
    return request
  }

  function change(values) {
    setValidation('')
    setSubmitError('')
    save({ ...draft, ...values })
  }

  function goTo(step) {
    if (step > draft.step) {
      if (!draft.category_ids.length) {
        setValidation('Select at least one type of assistance to continue.')
        if (draft.step !== 1) save({ ...draft, step: 1 })
        return
      }
      if (draft.step === 2 && draft.local_only && !draft.preferred_state_code) {
        setValidation('Choose a state or territory for local programs, or uncheck local programs only.')
        return
      }
    }
    change({ step })
  }

  async function submit() {
    if (practice) {
      setPracticeComplete(true)
      return
    }
    const signal = requestScope.current.signal
    setSubmitting(true)
    setSubmitError('')
    try {
      let revision = submissionRevision
      if (!revision) {
        if (!draft.category_ids.length) {
          goTo(1)
          setValidation('Select at least one type of assistance before submitting.')
          return
        }
        if (draft.local_only && !draft.preferred_state_code) {
          goTo(2)
          setValidation('Choose a state or territory for local programs.')
          return
        }
        try { revision = (await save(draft)).revision } catch { return }
      }
      setSubmissionRevision(revision)
      const submitted = await apiRequest('/api/assessments', {
        token, method: 'POST', data: { draft_key: draft.draft_key, revision }, signal,
      })
      setReceipt(submitted)
      setSubmissionRevision(null)
    } catch (error) {
      if (signal.aborted) return
      setSubmitError(error.message)
      if (error.status >= 400 && error.status < 500) setSubmissionRevision(null)
    } finally {
      if (!signal.aborted) setSubmitting(false)
    }
  }

  if (practiceComplete) return <section className="prose">
    <h2 ref={stepHeading} tabIndex={-1}>Practice complete</h2>
    <p>Have the veteran sign in to their own account to complete and submit their assessment with your help.</p>
    <a href="/assessment">Return to the needs assessment</a>
  </section>

  if (receipt) return <section className="prose">
    <h2 tabIndex={-1} ref={stepHeading}>Assessment submitted</h2>
    <p>Your answers were saved on {new Date(receipt.created_at).toLocaleDateString()}.</p>
    <div className="button-row">
      <a className="button button-primary" href={`/recommendations/${receipt.id}`}>Get recommendations</a>
      <a href={`/assessment?copy_from=${receipt.id}`}>Edit this assessment</a>
      <button className="button button-secondary" onClick={() => { setDraft(newDraft(profile)); setSaveStatus('idle'); setReceipt(null) }}>Start another assessment</button>
      <a href="/portal">Back to my portal</a>
    </div>
  </section>

  return <section className="assessment-wizard" aria-labelledby="assessment-step">
    {initial.draft && initial.source && <p className="hint">Your assessment draft in progress was resumed.</p>}
    <p className="hint">Step {draft.step} of 3</p>
    <h2 id="assessment-step" tabIndex={-1} ref={stepHeading}>{stepTitles[draft.step - 1]}</h2>
    {draft.step === 1 && <fieldset className="assessment-choices" aria-describedby={validation ? 'assessment-validation' : undefined}>
      <legend>Select all that apply</legend>
      {categories.map(category => <label className="check-label" key={category.id}>
        <input type="checkbox" checked={draft.category_ids.includes(category.id)} onChange={event => change({
          category_ids: event.target.checked ? [...draft.category_ids, category.id] : draft.category_ids.filter(id => id !== category.id),
        })} /> {category.name}
      </label>)}
    </fieldset>}
    {draft.step === 2 && <>
      {!practice && <p className="hint">Your saved profile preferences are used as a starting point for this assessment.</p>}
      <LocationChoices draft={draft} onChange={change} error={validation} />
    </>}
    {draft.step === 3 && <dl className="profile-details">
      <dt>Assistance categories</dt><dd>{categories.filter(category => draft.category_ids.includes(category.id)).map(category => category.name).join(', ') || 'None selected'}</dd>
      <dt>State or territory</dt><dd>{states[draft.preferred_state_code] || draft.preferred_state_code || 'No preference'}</dd>
      <dt>City</dt><dd>{draft.preferred_city || 'No preference'}</dd>
      <dt>Local programs only</dt><dd>{draft.local_only ? 'Yes' : 'No'}</dd>
      <dt>Nonprofit programs only</dt><dd>{draft.nonprofit_only ? 'Yes' : 'No'}</dd>
    </dl>}
    {validation && <p id="assessment-validation" className="form-error" role="alert">{validation}</p>}
    {saveError && <div>
      <p className="form-error" role="alert">{saveError} Unsaved changes are still on this page.</p>
      <button className="button button-secondary" onClick={() => save(draft)} disabled={submitting}>Retry draft save</button>
    </div>}
    {submitError && <p className="form-error" role="alert">{submitError}</p>}
    <p className="hint" role="status">{saveStatus === 'saving' ? 'Saving progress…' : saveStatus === 'saved' ? 'Progress saved to your account.' : ''}</p>
    <div className="button-row">
      {draft.step > 1 && <button className="button button-secondary" onClick={() => goTo(draft.step - 1)} disabled={submitting || Boolean(submissionRevision)}>Back</button>}
      {draft.step < 3 ? <button className="button button-primary" onClick={() => goTo(draft.step + 1)}>{draft.step === 1 ? 'Next' : 'Review'}</button>
        : <button className="button button-primary" onClick={submit} disabled={submitting}>{practice ? 'Finish practice' : submitting ? 'Submitting…' : submissionRevision ? 'Retry submission' : 'Submit assessment'}</button>}
    </div>
  </section>
}

function AssessmentLoader({ token }) {
  const [initial, setInitial] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const sourceId = new URLSearchParams(window.location.search).get('copy_from')
  const path = sourceId ? `/api/assessment?copy_from=${encodeURIComponent(sourceId)}` : '/api/assessment'

  useEffect(() => {
    if (initial) return
    const controller = new AbortController()
    const signal = controller.signal
    Promise.all([apiRequest('/api/profile', { token, signal }), apiRequest('/api/categories', { signal }), apiRequest(path, { token, signal })])
      .then(([profile, categories, assessment]) => {
        if (!signal.aborted) setInitial({ profile, categories, ...assessment })
      })
      .catch(failure => { if (!signal.aborted) setError(failure.message) })
    return () => controller.abort()
  }, [token, initial, attempt, path])

  if (error && !initial) return <>
    <p className="form-error" role="alert">{error}</p>
    <button className="button button-secondary" onClick={() => { setError(''); setAttempt(attempt + 1) }}>Try again</button>
  </>
  if (!initial) return <p role="status">Loading your assessment…</p>
  if (!initial.categories.length) return <p role="status">There are no assistance categories available right now.</p>
  return <AssessmentWizard initial={initial} token={token} />
}

function CaregiverPractice() {
  const [attempt, setAttempt] = useState(0)
  const categories = useApi('/api/categories', attempt)
  if (categories.loading) return <p role="status">Loading the practice assessment…</p>
  if (categories.error) return <><p className="form-error" role="alert">{categories.error}</p>
    <button className="text-button" onClick={() => setAttempt(attempt + 1)}>Try again</button></>
  if (!categories.data.length) return <p>No assistance categories are available.</p>
  return <>
    <p>Use example answers to learn the steps. Practice answers are cleared when you leave this page.</p>
    <AssessmentWizard initial={{ categories: categories.data, profile: { local_only: false, nonprofit_only: false } }} practice />
  </>
}

export function Assessment({ session }) {
  const practice = new URLSearchParams(window.location.search).get('practice') === '1'
  return <>
    <PageHeading title={practice ? 'Practice the needs assessment' : 'Needs assessment'}>
      {!practice && <p>Choose the kinds of assistance you’re looking for and where you’d prefer to receive it.</p>}
    </PageHeading>
    <div className="wrap content-section">
      {practice ? <CaregiverPractice /> : <>
      <details className="content-divider">
        <summary>Helping a veteran with this assessment?</summary>
        <p>You can help the veteran understand the questions and enter answers while they are signed in.
          Review the answers together and let the veteran confirm and submit them.</p>
        <a href="/assessment?practice=1">Practice the assessment steps</a>
      </details>
      {session === undefined ? <p role="status">Loading your account…</p> : session ? <AssessmentLoader key={session.user.id} token={session.access_token} />
        : !supabase ? <p role="alert">{accountUnavailable}</p> : <>
          <p>Sign in to start or resume your private needs assessment.</p>
          <a className="button button-primary" href="/login?next=%2Fassessment">Sign in</a>
        </>}
      </>}
    </div>
  </>
}
