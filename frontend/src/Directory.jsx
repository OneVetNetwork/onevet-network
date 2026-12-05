import { useEffect, useState } from 'react'
import { ProgramReport } from './ProgramReport.jsx'
import { apiRequest, useApi } from './api.js'
import { PageHeading } from './Layout.jsx'
import { SaveProgramButton } from './ProgramSaves.jsx'
import { rememberProgram } from './recentPrograms.js'
import { serviceArea } from './serviceArea.js'
import { states } from './states.js'

const organizationTypes = { nonprofit: 'Nonprofit', government: 'Government', vso: 'Veterans service organization', other: 'Other' }
const deliveryModes = { in_person: 'In person', online: 'Online', hybrid: 'Hybrid' }
const coverageTypes = { nationwide: 'Nationwide', statewide: 'Statewide', local: 'Local', unknown: 'Unknown coverage' }
const compareKey = 'onevet-compare-programs'

function comparisonIds(value) {
  return [...new Set((value || '').split(',').filter(id => /^[1-9]\d{0,18}$/.test(id)))].slice(0, 3)
}

function Options({ choices }) {
  return Object.entries(choices).map(([value, label]) => <option key={value} value={value}>{label}</option>)
}

function Status({ result, retry }) {
  if (result.loading) return <p role="status">Loading…</p>
  if (!result.error) return null
  return <div>
    <p className="form-error" role="alert">{result.error}</p>
    <button className="button button-secondary" onClick={retry}>Try again</button>
  </div>
}

export function ExternalLink({ href, children, ...props }) {
  if (!href || !/^https?:\/\//i.test(href)) return null
  return <a href={href} target="_blank" rel="noopener noreferrer" {...props}>{children}</a>
}

function categoryNames(program) {
  return program.program_categories.map(link => link.service_categories?.name).filter(Boolean).join(', ')
}

function DirectoryFilters({ params, categories, view }) {
  const [state, setState] = useState(params.get('state')?.toUpperCase() || '')
  const [city, setCity] = useState(params.get('city') || '')
  const [category, setCategory] = useState(params.get('category') || '')
  const places = useApi(state ? `/api/service-areas?state=${encodeURIComponent(state)}` : null)
  const cities = places.data || []
  const expanded = ['area_type', 'organization_type', 'delivery_mode', 'eligibility_documented'].some(name => params.get(name))
    || params.get('sort') === 'alphabetical' || view === 'organizations'

  return <form className="directory-search" action="/programs" method="get" role="search" aria-label="Filter the program directory">
    <div className="search-field">
      <label htmlFor="search">Program or organization</label>
      <input id="search" name="q" type="search" maxLength={200} defaultValue={params.get('q') || ''} />
    </div>
    <div className="search-field">
      <label htmlFor="category">Category</label>
      <select id="category" name="category" value={category} onChange={event => setCategory(event.target.value)}>
        <option value="">All categories</option>
        {category && !categories.data?.some(item => item.slug === category) && <option value={category}>Selected category</option>}
        {categories.data?.map(item => <option key={item.id} value={item.slug}>{item.name}</option>)}
      </select>
    </div>
    <div className="search-field">
      <label htmlFor="state">State or territory</label>
      <select id="state" name="state" value={state} onChange={event => { setState(event.target.value); setCity('') }}>
        <option value="">All states and territories</option>
        {state && !states[state] && <option value={state}>{state}</option>}
        <Options choices={states} />
      </select>
    </div>
    <div className="search-field">
      <label htmlFor="city">City</label>
      <select id="city" name="city" value={city} onChange={event => setCity(event.target.value)} disabled={!state || (places.loading && !city)}>
        <option value="">{places.loading ? 'Loading cities…' : state ? 'All cities' : 'Select a state first'}</option>
        {city && !cities.includes(city) && <option value={city}>{city}</option>}
        {cities.map(name => <option key={name}>{name}</option>)}
      </select>
      {places.error && <p className="hint" role="status">City choices are temporarily unavailable.</p>}
    </div>
    <details className="directory-more" open={expanded}>
      <summary>More filters and sorting</summary>
      <div className="directory-options">
        <div className="search-field">
          <label htmlFor="coverage">Geographic coverage</label>
          <select id="coverage" name="area_type" defaultValue={params.get('area_type') || ''}>
            <option value="">All coverage types</option><Options choices={coverageTypes} />
          </select>
        </div>
        <div className="search-field">
          <label htmlFor="organization-type">Organization type</label>
          <select id="organization-type" name="organization_type" defaultValue={params.get('organization_type') || ''}>
            <option value="">All organization types</option><Options choices={organizationTypes} />
          </select>
        </div>
        <div className="search-field">
          <label htmlFor="delivery-mode">Delivery mode</label>
          <select id="delivery-mode" name="delivery_mode" defaultValue={params.get('delivery_mode') || ''}>
            <option value="">All delivery modes</option><Options choices={deliveryModes} />
          </select>
        </div>
        <div className="search-field">
          <label htmlFor="sort">Sort by</label>
          <select id="sort" name="sort" defaultValue={params.get('sort') || 'relevance'}>
            <option value="relevance">Relevance</option><option value="alphabetical">Alphabetical</option>
          </select>
        </div>
        <div className="search-field">
          <label htmlFor="view">Show results as</label>
          <select id="view" name="view" defaultValue={view}>
            <option value="programs">Programs</option><option value="organizations">Organizations</option>
          </select>
        </div>
      </div>
      <label className="check-label"><input type="checkbox" name="eligibility_documented" value="true" defaultChecked={params.get('eligibility_documented') === 'true'} /> Verified listings with an eligibility source</label>
    </details>
    <div className="directory-actions">
      <div className="button-row">
        <button className="button button-primary" type="submit">Search</button>
        <a href="/programs">Clear filters</a>
      </div>
    </div>
  </form>
}

function ResultList({ records, view, selected, onCompare }) {
  if (!records.length) return <p>No {view} match your search. Try a different keyword or clear some filters.</p>
  const isPrograms = view === 'programs'
  return <>
    <p className="hint" role="status">{records.length} {records.length === 1 ? view.slice(0, -1) : view} found</p>
    {records.map(record => <section key={record.id} className="directory-result">
      <h2><a href={`/${view}/${record.id}`}>{record.name}</a></h2>
      {isPrograms && record.organizations && <p><a href={`/organizations/${record.organizations.id}`}>{record.organizations.name}</a></p>}
      {record.description && <p>{record.description.split('\n\n')[0]}</p>}
      {isPrograms ? <>
        <p className="hint">{serviceArea(record)}{record.delivery_mode && ` · ${deliveryModes[record.delivery_mode]}`}</p>
        {categoryNames(record) && <p className="hint">{categoryNames(record)}</p>}
        <div className="button-row">
          <SaveProgramButton programId={record.id} name={record.name} />
          <label className="check-label">
            <input type="checkbox" aria-label={`Compare ${record.name}`} checked={selected.includes(String(record.id))}
              disabled={selected.length === 3 && !selected.includes(String(record.id))}
              onChange={event => onCompare(String(record.id), event.target.checked)} /> Compare
          </label>
        </div>
      </> : record.programs.length > 0 ? <ul>{record.programs.map(program => <li key={program.id}>
        <a href={`/programs/${program.id}`}>{program.name}</a> · {serviceArea(program)}
        {' '}<SaveProgramButton programId={program.id} name={program.name} />
      </li>)}</ul> : <p>No published programs listed.</p>}
    </section>)}
  </>
}

export function Directory() {
  const [attempt, setAttempt] = useState(0)
  const [compared, setCompared] = useState(() => {
    try { return comparisonIds(sessionStorage.getItem(compareKey)) } catch { return [] }
  })
  const params = new URLSearchParams(window.location.search)
  const view = params.get('view') === 'organizations' ? 'organizations' : 'programs'
  params.delete('view')
  const result = useApi(`/api/${view}?${params}`, attempt)
  const categories = useApi('/api/categories', attempt)

  function saveComparison(next) {
    setCompared(next)
    try { sessionStorage.setItem(compareKey, next.join(',')) } catch { /* Available for the current page. */ }
  }

  return <>
    <PageHeading title="Program directory" />
    <div className="wrap content-section">
      <DirectoryFilters params={params} categories={categories} view={view} />
      <p className="hint">Location filters show programs with listed coverage for that area. Providers determine eligibility.</p>
      {categories.error && <p role="status">Categories are temporarily unavailable.</p>}
      <Status result={result} retry={() => setAttempt(attempt + 1)} />
      {view === 'programs' && result.data && (result.data.length > 0 || compared.length > 0) && <div className="button-row">
        <p className="hint" role="status">{compared.length ? `${compared.length} of 3 selected for comparison` : 'Select two or three programs to compare.'}</p>
        {compared.length >= 2 && <a className="button button-secondary" href={`/programs/compare?ids=${compared.join(',')}`}>Compare selected programs</a>}
        {compared.length > 0 && <button className="text-button" type="button" onClick={() => saveComparison([])}>Clear comparison</button>}
      </div>}
      {result.data && <ResultList records={result.data} view={view} selected={compared}
        onCompare={(id, checked) => saveComparison(checked ? [...compared, id].slice(0, 3) : compared.filter(value => value !== id))} />}
    </div>
  </>
}

function Contact({ record }) {
  return <>
    {record.contact_phone && <p>Phone <a href={`tel:${record.contact_phone}`}>{record.contact_phone}</a></p>}
    {record.contact_email && <p>Email <a href={`mailto:${record.contact_email}`}>{record.contact_email}</a></p>}
  </>
}

const comparisonFields = [
  ['Organization', program => program.organizations
    ? <a href={`/organizations/${program.organizations.id}`}>{program.organizations.name}</a> : 'Not listed'],
  ['Service categories', program => categoryNames(program) || 'Not listed'],
  ['Geographic coverage', serviceArea],
  ['Delivery method', program => deliveryModes[program.delivery_mode] || 'Not listed'],
  ['Eligibility', program => program.eligibility_notes || program.eligibility_criteria.length ? <>
    {program.eligibility_notes && <p>{program.eligibility_notes}</p>}
    {program.eligibility_criteria.length > 0 && <ul>{program.eligibility_criteria.map((criterion, index) =>
      <li key={index}>{criterion.criterion_description}{' '}<ExternalLink href={criterion.source_url}>Source</ExternalLink></li>)}</ul>}
  </> : 'Not documented'],
  ['Application and contact', program => {
    const phone = program.contact_phone || program.organizations?.contact_phone
    const email = program.contact_email || program.organizations?.contact_email
    const website = program.website_url || program.organizations?.website_url
    if (![phone, email, website, program.application_url].some(Boolean)) return 'Not listed'
    return <>
      {program.application_url && <p><ExternalLink href={program.application_url}>Official application</ExternalLink></p>}
      {website && <p><ExternalLink href={website}>Official website</ExternalLink></p>}
      <Contact record={{ contact_phone: phone, contact_email: email }} />
    </>
  }],
]

function ComparisonTable({ ids }) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    Promise.allSettled(ids.split(',').map(id => apiRequest(`/api/programs/${id}`, { signal: controller.signal })))
      .then(rows => { if (!controller.signal.aborted) setResult({ rows, attempt }) })
    return () => controller.abort()
  }, [ids, attempt])
  if (result?.attempt !== attempt) return <p role="status">Loading selected programs…</p>
  const { rows } = result
  if (!rows.some(row => row.status === 'fulfilled')) return <>
    <p role="alert">The selected programs could not be loaded. They may be unavailable.</p>
    <button className="text-button" onClick={() => setAttempt(attempt + 1)}>Try again</button>
  </>
  return <>
    {rows.some(row => row.status === 'rejected') && <p role="status">Some selected programs are unavailable.</p>}
    <p>Contact the providers to confirm eligibility, availability, and how to apply.</p>
    <p className="comparison-hint hint" id="comparison-hint">Scroll sideways to see every program.</p>
    <div className="comparison-scroll" role="region" aria-label="Program comparison table" aria-describedby="comparison-hint" tabIndex={0}>
      <table className="comparison-table">
        <thead><tr><th scope="col">Program information</th>
          {rows.map((row, index) => <th scope="col" key={index}>{row.value
            ? <a href={`/programs/${row.value.id}`}>{row.value.name}</a> : 'Program unavailable'}</th>)}
        </tr></thead>
        <tbody>{comparisonFields.map(([label, render]) => <tr key={label}>
          <th scope="row">{label}</th>
          {rows.map((row, index) => <td key={index}>{row.value ? render(row.value) : 'Unavailable'}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </>
}

export function Comparison() {
  const ids = comparisonIds(new URLSearchParams(window.location.search).get('ids'))
  return <>
    <PageHeading title="Compare programs" />
    <div className="wrap content-section">
      <p className="breadcrumb"><a href="/programs">Back to program directory</a></p>
      {ids.length < 2 ? <p>Select two or three programs in the directory.</p> : <ComparisonTable ids={ids.join(',')} />}
    </div>
  </>
}

function ProgramInformation({ program, embedded = false }) {
  const Heading = embedded ? 'h4' : 'h2'
  return <>
    {program.description?.split('\n\n').map((paragraph, index) => <p key={index}>{paragraph}</p>)}
    {categoryNames(program) && <p>{categoryNames(program)}</p>}
    <Heading>Geographic coverage</Heading>
    <p>{serviceArea(program)}{!program.program_service_areas.length && '. Contact the provider to ask where services are available.'}</p>
    {program.delivery_mode && <p>{deliveryModes[program.delivery_mode]}</p>}
    <Heading>Eligibility information</Heading>
    <p>{program.eligibility_notes || 'Contact the organization for its eligibility requirements.'}</p>
    {program.eligibility_criteria.length > 0 && <ul>{program.eligibility_criteria.map((criterion, index) => <li key={index}>
      {criterion.criterion_description}{' '}<ExternalLink href={criterion.source_url}>Eligibility source</ExternalLink>
    </li>)}</ul>}
    <p>The provider determines eligibility and availability.</p>
    <Heading>How to get assistance</Heading>
    <Contact record={program} />
    {(program.application_url || program.website_url) ? <p><ExternalLink className="button button-primary" href={program.application_url || program.website_url}>
      {program.application_url ? 'Apply on the provider’s website' : 'Visit the provider’s website'} (opens in a new tab)
    </ExternalLink></p> : <p>Contact the organization for application instructions.</p>}
    {program.website_url && program.application_url && <p><ExternalLink href={program.website_url}>Official program information</ExternalLink></p>}
    {program.last_verified_at && <p className="hint">Listing last verified {program.last_verified_at.slice(0, 10)}</p>}
  </>
}

export function Program({ id, session }) {
  const [attempt, setAttempt] = useState(0)
  const result = useApi(`/api/programs/${id}`, attempt)
  const program = result.data
  const programId = program?.id
  useEffect(() => { if (programId) rememberProgram(programId) }, [programId])
  return <div className="wrap content-section">
    <p className="breadcrumb"><a href="/programs">Program directory</a></p>
    <Status result={result} retry={() => setAttempt(attempt + 1)} />
    {program && <article className="prose">
      <h1>{program.name}</h1>
      {program.organizations && <p><a href={`/organizations/${program.organizations.id}`}>{program.organizations.name}</a></p>}
      <SaveProgramButton programId={program.id} name={program.name} detail />
      <ProgramInformation program={program} />
      <ProgramReport key={session?.user.id || 'guest'} id={program.id} session={session} />
    </article>}
  </div>
}

export function Organization({ id }) {
  const [attempt, setAttempt] = useState(0)
  const result = useApi(`/api/organizations/${id}`, attempt)
  const organization = result.data
  return <div className="wrap content-section">
    <p className="breadcrumb"><a href="/programs">Program directory</a><span aria-hidden="true"> / </span>Organization details</p>
    <Status result={result} retry={() => setAttempt(attempt + 1)} />
    {organization && <>
      <h1>{organization.name}</h1>
      {organization.website_url && <p><ExternalLink href={organization.website_url}>Official website</ExternalLink></p>}
      <div className="prose">
        {organization.description?.split('\n\n').map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        {organization.organization_type && <p>{organizationTypes[organization.organization_type]}</p>}
        {(organization.contact_phone || organization.contact_email) && <><h2>Contact information</h2><Contact record={organization} /></>}
      </div>
      <h2>Programs and services offered</h2>
      {organization.programs.length === 0 && <p>No published programs listed.</p>}
      {organization.programs.map(program => <section className="directory-result" key={program.id}>
        <h3><a href={`/programs/${program.id}`}>{program.name}</a></h3>
        <ProgramInformation program={program} embedded />
      </section>)}
      <p><a href="/programs?view=organizations">Back to organizations</a></p>
    </>}
  </div>
}
