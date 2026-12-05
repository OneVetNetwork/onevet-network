import { useEffect, useRef, useState } from 'react'
import { apiRequest, useApi } from './api.js'
import { ExternalLink } from './Directory.jsx'
import { PageHeading } from './Layout.jsx'
import { PortalNavigation } from './PortalNavigation.jsx'
import { SaveProgramButton } from './ProgramSaves.jsx'
import { AddToSupportPlan, RecommendationExport, RecommendationShare } from './RecommendationActions.jsx'
import { serviceArea } from './serviceArea.js'
import { accountUnavailable, supabase } from './supabase.js'
import { SavedProgramsList, SupportPlan } from './VeteranCollections.jsx'
import { referralStatuses } from './recordLabels.js'

function dateLabel(value) {
  return new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function LoadStatus({ loading, error, retry }) {
  if (loading) return <p role="status">Loading…</p>
  if (!error) return null
  return <>
    <p className="form-error" role="alert">{error}</p>
    <button className="button button-secondary" type="button" onClick={retry}>Try again</button>
  </>
}

function AssessmentHistory({ assessments, heading = 'Recommendation history' }) {
  const owned = assessments.filter(item => item.owned)
  const shared = assessments.filter(item => !item.owned)
  return <>
    <h2>{heading}</h2>
    {owned.length ? <ul className="veteran-history">
      {owned.map(item => <li key={item.id}>
        <a href={`/recommendations/${item.id}`}>Assessment from {dateLabel(item.created_at)}</a>
        <p className="hint">{item.needs.map(need => need.name).join(', ') || 'No needs listed'} · {item.generated_at ? 'Results available' : 'Ready to generate'}</p>
      </li>)}
    </ul> : <p>Your submitted assessments will appear here.</p>}
    {shared.length > 0 && <>
      <h2>Shared with you</h2>
      <ul className="veteran-history">
        {shared.map(item => <li key={item.id}>
          <a href={`/recommendations/${item.id}`}>Recommendations shared on {dateLabel(item.shared_at)}</a>
        </li>)}
      </ul>
    </>}
  </>
}

function MatchRow({ match, compact, assessment }) {
  const program = match.programs
  const provider = program.organizations
  const criteria = program.eligibility_criteria || []
  const phone = program.contact_phone || provider?.contact_phone
  const email = program.contact_email || provider?.contact_email
  return <article className="recommendation-row">
    <h4><a href={`/programs/${program.id}`}>{program.name}</a></h4>
    {provider && <p><a href={`/organizations/${provider.id}`}>{provider.name}</a></p>}
    <p>{match.reason_for_match}</p>
    <div className="button-row recommendation-links">
      <SaveProgramButton programId={program.id} name={program.name} />
      {assessment.owned && <AddToSupportPlan assessmentId={assessment.id} program={program} />}
    </div>
    {!compact && <>
      {match.match_score !== null && <p className="hint">Relevance score {match.match_score}/100</p>}
      <p><strong>Service area</strong> · {serviceArea(program)}</p>
      {program.last_verified_at && <p className="hint">Listing last verified <time dateTime={program.last_verified_at}>{dateLabel(program.last_verified_at)}</time></p>}
      {program.eligibility_notes || criteria.length > 0 ? <details className="recommendation-eligibility">
        <summary>Provider eligibility information</summary>
        {program.eligibility_notes && <p>{program.eligibility_notes}</p>}
        {criteria.length > 0 && <ul>{criteria.map((criterion, index) => <li key={index}>
          {criterion.criterion_description}{' '}<ExternalLink href={criterion.source_url}>Eligibility source</ExternalLink>
        </li>)}</ul>}
        <p>Contact the provider to confirm how its requirements apply to you.</p>
      </details> : <p className="hint">Eligibility information is unavailable. Ask the provider about its requirements.</p>}
      <div className="button-row recommendation-links">
        <ExternalLink href={program.application_url || program.website_url || provider?.website_url}>
          {program.application_url ? 'Apply on the provider’s site' : 'Visit the provider’s site'}
        </ExternalLink>
        {phone && <a href={`tel:${phone}`}>Call {phone}</a>}
        {email && <a href={`mailto:${email}`}>Email the provider</a>}
      </div>
    </>}
  </article>
}

function MatchGroups({ assessment, recommendations, compact = false }) {
  if (recommendations.length === 0) return <div>
    <p>We found no published programs matching these needs and preferences.</p>
    <p>{assessment.owned && 'Review your assessment or '}<a href="/programs">Browse the program directory</a> to look for other options.</p>
  </div>

  const shown = new Set()
  const groups = (assessment.needs || []).map(need => {
    const matches = recommendations.filter(match => match.programs.program_categories.some(link => link.service_categories?.id === need.id))
    matches.forEach(match => shown.add(match.program_id))
    return { id: need.id, name: need.name, slug: need.slug, matches }
  })
  const other = recommendations.filter(match => !shown.has(match.program_id))
  if (other.length > 0) groups.push({ id: 'other', name: assessment.owned ? 'Other recommendations from this assessment' : 'Shared programs', matches: other })

  return groups.map(group => <section className="recommendation-group" key={group.id}>
    <h3>{group.name}</h3>
    {group.matches.length === 0 && <p>No programs matched this need. <a href={`/programs?category=${encodeURIComponent(group.slug)}`}>Search the directory</a>.</p>}
    {group.matches.slice(0, compact ? 1 : 4).map(match => <MatchRow key={match.program_id} match={match} compact={compact} assessment={assessment} />)}
    {!compact && group.matches.length > 4 && <details className="recommendation-eligibility">
      <summary>Show {group.matches.length - 4} more for {group.name}</summary>
      {group.matches.slice(4).map(match => <MatchRow key={match.program_id} match={match} assessment={assessment} />)}
    </details>}
  </section>)
}

function LatestMatches({ assessment, token }) {
  const [attempt, setAttempt] = useState(0)
  const result = useApi(`/api/assessments/${assessment.id}/recommendations`, attempt, token)
  return <>
    <LoadStatus {...result} retry={() => setAttempt(attempt + 1)} />
    {result.data && <MatchGroups {...result.data} compact />}
    <p><a href={`/recommendations/${assessment.id}`}>View all results for this assessment</a></p>
  </>
}

export function PortalRecommendations({ token }) {
  const [attempt, setAttempt] = useState(0)
  const result = useApi('/api/recommendations', attempt, token)
  if (!result.data) return <section className="content-divider">
    <h2>Needs assessment and recommendations</h2>
    <LoadStatus {...result} retry={() => setAttempt(attempt + 1)} />
  </section>

  const { assessments, has_draft } = result.data
  const latestAssessment = assessments.find(item => item.owned)
  const latestResults = assessments.find(item => item.owned && item.generated_at)
  return <>
    <section className="content-divider">
      <h2>Needs assessment</h2>
      {has_draft ? <p>Draft in progress. <a href="/assessment">Resume your assessment</a>.</p>
        : latestAssessment ? <p>Last submitted {dateLabel(latestAssessment.created_at)}. <a href={`/assessment?copy_from=${latestAssessment.id}`}>Edit your answers</a>.</p>
          : <p><a href="/assessment">Start your needs assessment</a> to get program recommendations.</p>}
      {latestAssessment && !latestAssessment.generated_at && <p><a href={`/recommendations/${latestAssessment.id}`}>Get recommendations for your latest assessment</a></p>}
    </section>
    <section className="content-divider">
      <h2>Latest recommendations</h2>
      {latestResults ? <>
        <p className="hint">Assessment from {dateLabel(latestResults.created_at)}</p>
        <LatestMatches assessment={latestResults} token={token} />
      </> : <p>Your latest results will appear here after you generate recommendations.</p>}
    </section>
    <section className="content-divider"><AssessmentHistory assessments={assessments} /></section>
  </>
}

function RecommendationList({ token }) {
  const [attempt, setAttempt] = useState(0)
  const result = useApi('/api/recommendations', attempt, token)
  return <>
    <LoadStatus {...result} retry={() => setAttempt(attempt + 1)} />
    {result.data && <>
      <AssessmentHistory assessments={result.data.assessments} />
      <p><a href="/assessment">Open your needs assessment</a></p>
    </>}
  </>
}

function SharedProgress({ id, token }) {
  const path = `/api/shared-referrals/${id}`
  const [attempt, setAttempt] = useState(0)
  const result = useApi(path, attempt, token)
  const [updated, setUpdated] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [disconnected, setDisconnected] = useState(false)
  const data = disconnected ? null : updated || result.data

  async function change(item, status) {
    if (item.status === status) return
    setBusy(true)
    setError('')
    try {
      setUpdated(await apiRequest(`${path}/${item.id}`, { token, data: { status } }))
    } catch (failure) {
      setError(failure.message)
      if ([401, 403, 404].includes(failure.status)) setDisconnected(true)
    } finally {
      setBusy(false)
    }
  }

  const loadError = result.status !== 404 ? result.error : ''
  if (!data && !error && !loadError) return null
  return <section className="content-divider">
    <h3>Shared support-plan progress</h3>
    {error && <p role="alert" className="form-error">{error}</p>}
    {loadError && <><p role="alert" className="form-error">{loadError}</p>
      <button className="text-button" type="button" onClick={() => setAttempt(attempt + 1)}>Try again</button></>}
    {data && <>
      <p>These statuses track progress in OneVet. Updating a status does not contact the organization.</p>
      {!data.items.length && <p>No support-plan items are linked to this assessment.</p>}
      <ul className="veteran-history">
        {data.items.map(item => <li key={item.id}>
          <strong>{item.program_name}</strong>
          <p>{referralStatuses[item.status]} · Updated {dateLabel(item.updated_at)}</p>
          {data.access === 'update' && <form className="button-row" key={item.status} onSubmit={event => {
            event.preventDefault()
            change(item, new FormData(event.currentTarget).get('status'))
          }}>
            <label>Progress for {item.program_name}
              <select name="status" defaultValue={item.status}>
                {Object.entries(referralStatuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <button className="button button-secondary" disabled={busy}>Save progress</button>
          </form>}
        </li>)}
      </ul>
    </>}
  </section>
}

function RecommendationDetail({ id, token }) {
  const path = `/api/assessments/${id}/recommendations`
  const [attempt, setAttempt] = useState(0)
  const result = useApi(path, attempt, token)
  const [updated, setUpdated] = useState(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const request = useRef(null)
  useEffect(() => () => request.current?.abort(), [])

  async function generate() {
    const controller = new AbortController()
    request.current = controller
    setWorking(true)
    setError('')
    try {
      setUpdated(await apiRequest(path, { method: 'POST', token, signal: controller.signal }))
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure.message)
    } finally {
      if (!controller.signal.aborted) setWorking(false)
    }
  }

  const data = updated || result.data
  if (!data) return <LoadStatus {...result} retry={() => setAttempt(attempt + 1)} />
  const { assessment } = data
  const hasResults = !assessment.owned || Boolean(assessment.generated_at)
  const date = assessment.owned ? assessment.created_at : assessment.shared_at
  return <>
    <div className="recommendation-screen">
    <p><a href={assessment.owned ? '/recommendations' : '/shared-recommendations'}>{assessment.owned ? 'Recommendation history' : 'Shared with me'}</a></p>
    <h2>{assessment.owned ? 'Your results' : 'Shared results'}</h2>
    <p>{assessment.owned ? 'Assessment from' : 'Shared on'} <time dateTime={date}>{dateLabel(date)}</time></p>
    {assessment.owned && <div className="button-row">
      <button className="button button-primary" type="button" disabled={working} onClick={generate}>
        {working ? 'Generating…' : assessment.generated_at ? 'Refresh recommendations' : 'Generate recommendations'}
      </button>
      <a href={`/assessment?copy_from=${assessment.id}`}>Edit this assessment</a>
    </div>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {updated && <p role="status">Recommendations saved.</p>}
    {assessment.owned && assessment.generated_at && <RecommendationShare id={assessment.id} token={token} />}
    </div>
    {!assessment.owned && <SharedProgress id={assessment.id} token={token} />}
    {hasResults && <RecommendationExport id={assessment.id} token={token} />}
    <div className="recommendation-screen">
    {hasResults ? <>
      <p className="hint">Only category and geographic matches affect the relevance score. Providers decide eligibility and acceptance.</p>
      <MatchGroups {...data} />
    </> : <p>Generate a list using the needs and preferences from this assessment.</p>}
    </div>
  </>
}

function VeteranPage({ title, session, path, children }) {
  return <>
    <PageHeading title={title} />
    <div className="wrap content-section portal-layout">
      <div>
        {session === undefined ? <p role="status">Loading your account…</p> : session ? children : !supabase ? <p role="alert">{accountUnavailable}</p> : <>
          <p>Sign in to view this part of your portal.</p>
          <a className="button button-primary" href={`/login?next=${encodeURIComponent(path)}`}>Sign in</a>
        </>}
      </div>
      {session && <PortalNavigation path={path} />}
    </div>
  </>
}

export function Recommendations({ id, session, path }) {
  const token = session?.access_token
  return <VeteranPage title="Recommendations" session={session} path={path}>
    {token && (id ? <RecommendationDetail id={id} token={token} /> : <RecommendationList token={token} />)}
  </VeteranPage>
}

function SharedList({ token }) {
  const [attempt, setAttempt] = useState(0)
  const result = useApi('/api/recommendations', attempt, token)
  if (!result.data) return <LoadStatus {...result} retry={() => setAttempt(attempt + 1)} />
  const shares = result.data.assessments.filter(item => !item.owned)
  return shares.length ? <ul className="veteran-history">
    {shares.map(item => <li key={item.id}><a href={`/recommendations/${item.id}`}>
      Recommendations shared on {dateLabel(item.shared_at)}
    </a></li>)}
  </ul> : <p>No recommendations have been shared with you.</p>
}

export function SharedRecommendations({ session }) {
  return <VeteranPage title="Shared recommendations" session={session} path="/shared-recommendations">
    {session && <SharedList token={session.access_token} />}
  </VeteranPage>
}

export function VeteranRecords({ kind, session }) {
  const saved = kind === 'saved-programs'
  const title = saved ? 'Saved programs' : 'Support plan'
  return <VeteranPage title={title} session={session} path={`/${kind}`}>
    {session && (saved ? <SavedProgramsList /> : <SupportPlan token={session.access_token} />)}
  </VeteranPage>
}
