import { useState } from 'react'
import { apiRequest, useApi } from './api.js'
import { ExternalLink } from './Directory.jsx'
import { SaveProgramButton } from './ProgramSaves.jsx'
import { useProgramSaves } from './programSavesContext.js'
import { recentProgramIds } from './recentPrograms.js'
import { referralStatuses } from './recordLabels.js'

function dateLabel(value) {
  return new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function RecentlyViewed() {
  const [ids] = useState(recentProgramIds)
  const recent = useApi(ids.length ? `/api/recent-programs?ids=${ids.join(',')}` : null)
  if (!recent.data?.length) return null
  return <section className="content-divider">
    <h2>Recently viewed</h2>
    <ul className="veteran-history">
      {recent.data.map(program => <li key={program.id}>
        <a href={`/programs/${program.id}`}>{program.name}</a>
        {program.organizations?.name && <p className="hint">{program.organizations.name}</p>}
        <SaveProgramButton programId={program.id} name={program.name} />
      </li>)}
    </ul>
  </section>
}

export function SavedProgramsList() {
  const { records, error, retry } = useProgramSaves()
  return <>
    {!records && !error && <p role="status">Loading saved programs…</p>}
    {error && <><p className="form-error" role="alert">{error}</p><button className="button button-secondary" onClick={retry}>Try again</button></>}
    {records?.length > 0 && <ul className="veteran-history">
      {records.map(record => <li key={record.program_id}>
        {record.programs ? <a href={`/programs/${record.program_id}`}>{record.programs.name}</a> : <span>Program unavailable in the public directory</span>}
        {record.programs?.organizations?.name && <p>{record.programs.organizations.name}</p>}
        <p className="hint">Saved {dateLabel(record.saved_at)}</p>
        <SaveProgramButton programId={record.program_id} name={record.programs?.name || 'unavailable program'} />
      </li>)}
    </ul>}
    {records?.length === 0 && <div role="status"><p>You have no saved programs.</p><a href="/programs">Browse the program directory</a></div>}
    <RecentlyViewed />
  </>
}

function supportGroups(records) {
  const groups = new Map()
  for (const record of records) {
    const needed = new Set(record.needs_assessments?.assessment_needs.map(link => link.service_categories?.id) || [])
    const matches = (record.programs?.program_categories || []).map(link => link.service_categories)
      .filter(category => category && needed.has(category.id)).map(category => category.name).sort((a, b) => a.localeCompare(b))
    const group = matches[0] || 'Other tracked programs'
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push({ record, otherNeeds: matches.slice(1) })
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b))
}

function SupportPlanItem({ record, otherNeeds, token, onUpdate }) {
  const [status, setStatus] = useState(record.status)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [shared, setShared] = useState(Boolean(record.organization_referral_shares))
  const program = record.programs

  async function update(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      onUpdate(await apiRequest(`/api/referrals/${record.id}`, { token, data: { status } }))
      setNotice('Progress updated.')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  async function changeOrganizationShare() {
    const description = shared
      ? 'Stop sharing this progress entry with the organization?'
      : `Share progress with ${program.organizations.name}? They can see the program name and status changes in OneVet until you revoke access.`
    if (!window.confirm(description)) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await apiRequest(`/api/referrals/${record.id}/organization-share`, {
        token, method: 'PUT', data: { shared: !shared, organization_id: shared ? null : program.organizations.id },
      })
      setShared(result.shared)
      setNotice(result.shared ? 'Progress shared with the organization.' : 'Organization access revoked.')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return <li>
    <h3>{program ? <a href={`/programs/${record.program_id}`}>{program.name}</a> : 'Program unavailable in the public directory'}</h3>
    {program?.organizations?.name && <p>{program.organizations.name}</p>}
    {otherNeeds.length > 0 && <p className="hint">Also matches {otherNeeds.join(', ')}</p>}
    <p className="hint">{referralStatuses[record.status]} · Updated {dateLabel(record.updated_at)}</p>
    <ExternalLink href={program?.application_url || program?.website_url}>
      {program?.application_url ? 'Open official application' : 'Visit the provider’s site'}
    </ExternalLink>
    <form className="referral-status-form" onSubmit={update}>
      <label htmlFor={`status-${record.id}`}>Progress status</label>
      <div className="button-row">
        <select id={`status-${record.id}`} value={status} onChange={event => setStatus(event.target.value)}>
          {Object.entries(referralStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button className="button button-secondary" type="submit" disabled={busy || status === record.status}>Save progress</button>
      </div>
    </form>
    {(shared || program?.organizations?.name) && <button className="text-button" type="button" disabled={busy}
      onClick={changeOrganizationShare}>{shared ? 'Revoke organization access' : 'Share progress with this organization'}</button>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </li>
}

export function SupportPlan({ token }) {
  const [attempt, setAttempt] = useState(0)
  const result = useApi('/api/referrals', attempt, token)
  const [updates, setUpdates] = useState({})
  const records = result.data?.map(record => ({ ...record, ...updates[record.id] }))
  return <>
    <p>Use this plan to track your own progress. Contact providers and submit applications on their official sites. Update your status here when you take a step.</p>
    {result.loading && <p role="status">Loading your support plan…</p>}
    {result.error && <><p className="form-error" role="alert">{result.error}</p>
      <button className="button button-secondary" type="button" onClick={() => setAttempt(attempt + 1)}>Try again</button></>}
    {records?.length === 0 && <p>Your support plan is empty. <a href="/recommendations">Open your recommendations</a> to add a program.</p>}
    {!!records?.length && <>
      <p role="status">{records.filter(record => record.status === 'completed').length} of {records.length} tracked programs completed.</p>
      {supportGroups(records).map(([group, items]) => <section key={group} className="content-divider">
        <h2>{group}</h2>
        <ul className="veteran-history">
          {items.map(({ record, otherNeeds }) => <SupportPlanItem key={record.id} record={record} otherNeeds={otherNeeds}
            token={token} onUpdate={update => setUpdates(previous => ({ ...previous, [update.id]: update }))} />)}
        </ul>
      </section>)}
    </>}
  </>
}
