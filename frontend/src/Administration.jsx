import { useId, useState } from 'react'
import { apiRequest, useApi } from './api.js'
import { PageHeading } from './Layout.jsx'
import { referralStatuses, reportReasons } from './recordLabels.js'
import { states } from './states.js'

const tabs = {
  organizations: 'Organizations', programs: 'Programs', categories: 'Service categories',
  accounts: 'User accounts', reports: 'Program reports',
}
const organizationTypes = { vso: 'Veteran service organization', nonprofit: 'Nonprofit', government: 'Government', other: 'Other' }
const deliveryModes = { in_person: 'In person', online: 'Online', hybrid: 'Hybrid' }
const areaTypes = { nationwide: 'Nationwide', statewide: 'Statewide', local: 'Local' }
const roles = { veteran: 'Veteran', case_manager: 'Case manager', caregiver: 'Caregiver', organization: 'Organization provider' }
const statuses = { draft: 'Draft', published: 'Published', archived: 'Archived' }
const emptyArea = { area_type: 'nationwide', state_code: null, city: null }
const emptyCriterion = { criterion_name: '', criterion_description: '', source_url: null }

function LoadResult({ result, retry }) {
  if (result.loading) return <p role="status">Loading records…</p>
  if (!result.error) return null
  return <><p className="form-error" role="alert">{result.error}</p>
    <button className="text-button" type="button" onClick={retry}>Try again</button></>
}

function Input({ label, name, value, required, type = 'text', maxLength, pattern }) {
  return <label>{label}
    <input name={name} defaultValue={value ?? ''} type={type} required={required} maxLength={maxLength} pattern={pattern} />
  </label>
}

function Select({ label, name, value, options, placeholder, onChange }) {
  const id = useId()
  return <div className="admin-select">
    <label htmlFor={id}>{label}</label>
    <select id={id} name={name} {...(onChange ? { value, onChange } : { defaultValue: value })} required>
      {placeholder && <option value="">{placeholder}</option>}
      {Object.entries(options).map(([key, caption]) => <option key={key} value={key}>{caption}</option>)}
    </select>
  </div>
}

function ContactFields({ record }) {
  return <>
    <label>Description<textarea name="description" maxLength={8000} defaultValue={record.description ?? ''} /></label>
    <div className="admin-fields">
      <Input label="Website URL" name="website_url" value={record.website_url} type="url" maxLength={2083} />
      <Input label="Contact email" name="contact_email" value={record.contact_email} type="email" maxLength={254} />
      <Input label="Contact phone" name="contact_phone" value={record.contact_phone} type="tel" maxLength={120} />
    </div>
  </>
}

function ServiceAreaEditor({ value, onChange, onRemove, index }) {
  const { area_type: type } = value
  return <div className="admin-fields">
    <Select label="Coverage" value={type} options={areaTypes} onChange={event => {
      const area_type = event.target.value
      onChange({ area_type, state_code: area_type === 'nationwide' ? null : value.state_code, city: null })
    }} />
    {type !== 'nationwide' && <Select label="State or territory" value={value.state_code || ''} options={states}
      placeholder="Choose a state or territory" onChange={event => onChange({ ...value, state_code: event.target.value })} />}
    {type === 'local' && <label>City<input required maxLength={120} value={value.city ?? ''}
      onChange={event => onChange({ ...value, city: event.target.value })} /></label>}
    <button className="text-button" type="button" onClick={onRemove}>Remove service area {index + 1}</button>
  </div>
}

function CriterionEditor({ value, onChange, onRemove, index }) {
  return <div className="stack-form">
    <label>Criterion name<input required maxLength={180} value={value.criterion_name}
      onChange={event => onChange({ ...value, criterion_name: event.target.value })} /></label>
    <label>Description<textarea required maxLength={4000} value={value.criterion_description}
      onChange={event => onChange({ ...value, criterion_description: event.target.value })} /></label>
    <label>Source URL<input type="url" maxLength={2083} value={value.source_url ?? ''}
      onChange={event => onChange({ ...value, source_url: event.target.value || null })} /></label>
    <button className="text-button" type="button" onClick={onRemove}>Remove criterion {index + 1}</button>
  </div>
}

function RowsEditor({ title, singular, items, setItems, blank, Editor, maximum, children }) {
  return <fieldset className="admin-fieldset">
    <legend>{title}</legend>
    {children}
    {items.map(({ key, value }, index) => <Editor key={key} value={value} index={index}
      onChange={next => setItems(items.map(item => item.key === key ? { key, value: next } : item))}
      onRemove={() => setItems(items.filter(item => item.key !== key))} />)}
    <button className="text-button" type="button" disabled={items.length >= maximum}
      onClick={() => setItems([...items, { key: crypto.randomUUID(), value: blank }])}>Add {singular}</button>
  </fieldset>
}

function dateInputValue(value) {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function CatalogEditor({ collection, record, organizations, categories, token, onSaved, onCancel, provider = false }) {
  const [areas, setAreas] = useState(() => (record.service_areas || []).map((value, key) => ({ key, value })))
  const [criteria, setCriteria] = useState(() => (record.criteria || []).map((value, key) => ({ key, value })))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const program = collection === 'programs'
  const fullProgram = program && !provider
  const category = collection === 'categories'
  const noun = program ? 'program' : category ? 'service category' : 'organization'

  async function save(event) {
    event.preventDefault()
    if (program && record.status === 'published' && !window.confirm('Save changes to this public program listing?')) return
    const form = new FormData(event.currentTarget)
    const data = Object.fromEntries([...form.entries()].map(([key, value]) => [key, value.trim() || null]))
    if (fullProgram) {
      data.organization_id = Number(data.organization_id)
      data.category_ids = form.getAll('category_ids').map(Number)
      data.service_areas = areas.map(item => item.value)
      data.criteria = criteria.map(item => item.value)
      const initialDate = dateInputValue(record.last_verified_at)
      data.last_verified_at = data.last_verified_at
        ? data.last_verified_at === initialDate ? record.last_verified_at : new Date(data.last_verified_at).toISOString()
        : null
    }
    setBusy(true)
    setError('')
    try {
      const url = `/api/${provider ? 'provider' : 'admin'}/${collection}${record.id ? `/${record.id}` : ''}`
      await apiRequest(url, { token, method: record.id ? 'PUT' : 'POST', data })
      onSaved(program && !record.id ? 'Program saved as a draft.' : 'Record saved.')
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="content-divider">
    <h3>{record.id ? 'Edit' : 'Add'} {noun}</h3>
    <form className="stack-form admin-editor" onSubmit={save}>
      <Input label="Name" name="name" value={record.name} required maxLength={category ? 100 : 180} />
      {category ? <Input label="URL slug" name="slug" value={record.slug} required maxLength={100} pattern="[a-z0-9]+([_\-][a-z0-9]+)*" /> : <>
        {!program && <Select label="Organization type" name="organization_type" value={record.organization_type || 'nonprofit'} options={organizationTypes} />}
        {fullProgram && <div className="admin-fields">
          <Select label="Organization" name="organization_id" value={record.organization_id ?? ''}
            options={Object.fromEntries(organizations.map(org => [org.id, org.name]))} placeholder="Select an organization" />
          <Select label="Delivery method" name="delivery_mode" value={record.delivery_mode || 'in_person'} options={deliveryModes} />
          <Input label="Program type" name="program_type" value={record.program_type || 'service'} required maxLength={120} />
        </div>}
        <ContactFields record={record} />
      </>}
      {provider && <Select label="Delivery method" name="delivery_mode" value={record.delivery_mode || ''}
        options={deliveryModes} placeholder="Choose a delivery method" />}
      {program && <Input label="Application URL" name="application_url" value={record.application_url} type="url" maxLength={2083} />}
      {fullProgram && <>
        <div className="admin-fields">
          <Input label="Last verified (local time)" name="last_verified_at" value={dateInputValue(record.last_verified_at)} type="datetime-local" />
        </div>
        <fieldset className="admin-fieldset"><legend>Service categories</legend>
          {categories.map(item => <label className="admin-check" key={item.id}>
            <input type="checkbox" name="category_ids" value={item.id} defaultChecked={record.category_ids?.includes(item.id)} />{item.name}
          </label>)}
          {!categories.length && <p>Add service categories before assigning them to programs.</p>}
        </fieldset>
        <RowsEditor title="Service areas" singular="service area" items={areas} setItems={setAreas} blank={emptyArea}
          Editor={ServiceAreaEditor} maximum={200}><p>Leave empty if geographic coverage is unknown.</p></RowsEditor>
        <label>Eligibility notes<textarea name="eligibility_notes" maxLength={8000} defaultValue={record.eligibility_notes ?? ''} /></label>
        <RowsEditor title="Documented eligibility criteria" singular="criterion" items={criteria} setItems={setCriteria}
          blank={emptyCriterion} Editor={CriterionEditor} maximum={100} />
      </>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="button-row">
        <button className="button button-primary" disabled={busy}>Save {noun}</button>
        <button className="button button-secondary" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  </section>
}

function ProgramEditor({ id, token, onSaved, onCancel, onStatus }) {
  const program = useApi(id ? `/api/admin/programs/${id}` : null, 0, token)
  const organizations = useApi('/api/admin/organizations', 0, token)
  const categories = useApi('/api/admin/categories', 0, token)
  const result = [program, organizations, categories].find(item => item.loading || item.error)
  if (result) return <><p role={result.error ? 'alert' : 'status'}>{result.error || 'Loading editor…'}</p>
    {result.error && <button className="text-button" onClick={onCancel}>Return to programs</button>}</>
  const record = program.data || {}
  return <>
    {id && <div className="content-divider">
      <p>Current status <strong>{statuses[record.status]}</strong></p>
      <div className="button-row">
        {record.status !== 'published' && <button className="button button-secondary" onClick={() => onStatus(record, 'published')}>Publish</button>}
        {record.status === 'published' && <button className="button button-secondary" onClick={() => onStatus(record, 'draft')}>Unpublish</button>}
        {record.status !== 'archived' && <button className="button button-secondary" onClick={() => onStatus(record, 'archived')}>Archive</button>}
      </div>
    </div>}
    <CatalogEditor collection="programs" record={record} organizations={organizations.data} categories={categories.data}
      token={token} onSaved={onSaved} onCancel={onCancel} />
  </>
}

function AccountEditor({ account, organizations, onSave, busy }) {
  const [role, setRole] = useState(account.account_role)
  if (account.account_role === 'admin') {
    return <p>{account.email} · Administrator · {account.account_status} · Managed by the project owner</p>
  }
  return <form className="admin-account-row" onSubmit={event => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const status = form.get('status')
    const membership = role === 'organization' ? Number(form.get('organization_id')) : null
    if (role === account.account_role && status === account.account_status && membership === (account.organization_id ?? null)) return
    const organization = organizations.find(row => row.id === membership)
    const scope = organization ? ` for ${organization.name}` : ''
    if (window.confirm(`Set ${account.email} to ${roles[role]} (${status})${scope}? Role changes revoke received shares. Suspension revokes shares in both directions.`)) {
      onSave(account.id, role, status, membership)
    }
  }}>
    <strong>{account.email}</strong>
    <Select label="Role" value={role} options={roles} onChange={event => setRole(event.target.value)} />
    <Select label="Status" name="status" value={account.account_status} options={{ active: 'Active', suspended: 'Suspended' }} />
    {role === 'organization' && <Select label="Assigned organization" name="organization_id" value={account.organization_id ?? ''}
      placeholder="Select an organization" options={Object.fromEntries(organizations.map(org => [org.id, org.name]))} />}
    <button className="button button-secondary" disabled={busy}>Save account</button>
  </form>
}

function AdminRecords({ collection, token, initialProgram }) {
  const [attempt, setAttempt] = useState(0)
  const [selected, setSelected] = useState(collection === 'programs' ? initialProgram : null)
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const result = useApi(`/api/admin/${collection}`, attempt, token)
  const memberships = useApi(collection === 'accounts' ? '/api/admin/organizations' : null, attempt, token)
  const catalog = ['programs', 'organizations', 'categories'].includes(collection)
  const program = collection === 'programs'

  function saved(text) {
    setSelected(null)
    setAttempt(current => current + 1)
    setMessage(text)
  }

  async function change(path, data, text) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await apiRequest(path, { token, method: 'PUT', data })
      saved(text)
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }

  function changeStatus(record, status) {
    if (busy) return
    const action = { draft: 'Unpublish', published: 'Publish', archived: 'Archive' }[status]
    if (window.confirm(`${action} ${record.name}? This changes its visibility in the public directory.`)) {
      change(`/api/admin/programs/${record.id}/status`, { status, confirmation: status }, 'Program status updated.')
    }
  }

  if (!result.data) return <LoadResult result={result} retry={() => setAttempt(attempt + 1)} />
  if (collection === 'accounts' && !memberships.data) return <LoadResult result={memberships} retry={() => setAttempt(attempt + 1)} />
  const records = result.data.filter(record => [record.name, record.email, record.program_name, record.organization_name,
    record.status].some(value => value?.toLowerCase().includes(filter.trim().toLowerCase())))
  return <section>
    <h2>{tabs[collection]}</h2>
    {message && <p role="status">{message}</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {selected !== null ? program
      ? <ProgramEditor id={selected || null} token={token} onSaved={saved} onCancel={() => setSelected(null)} onStatus={changeStatus} />
      : <CatalogEditor collection={collection} record={records.find(row => row.id === selected) || {}} token={token}
        onSaved={saved} onCancel={() => setSelected(null)} />
      : <>
        {catalog && <button className="button button-primary" onClick={() => setSelected(0)}>Add {program ? 'program' : collection === 'categories' ? 'service category' : 'organization'}</button>}
        <label className="admin-filter">Filter {tabs[collection].toLowerCase()}
          <input type="search" value={filter} onChange={event => setFilter(event.target.value)} /></label>
        {!records.length && <p>No records found.</p>}
        {catalog && <ul className="admin-records">
          {records.map(record => <li key={record.id}>
            <button className="text-button" type="button" onClick={() => setSelected(record.id)}>{record.name}</button>
            {program && <span>{record.organization_name} · {statuses[record.status]}</span>}
          </li>)}
        </ul>}
        {collection === 'accounts' && records.map(account => <AccountEditor key={account.id} account={account}
          organizations={memberships.data} busy={busy} onSave={(id, role, status, organization_id) => change('/api/admin/accounts',
            { user_id: id, role, status, organization_id, confirmation: 'change_account' }, 'Account updated.')} />)}
        {collection === 'reports' && <ul className="admin-records">
          {records.map(report => <li key={report.id}>
            <a href={`/admin?program=${report.program_id}`}>{report.program_name}</a>
            <span>{reportReasons[report.reason]} · {report.status === 'pending' ? 'Pending' : 'Resolved'}</span>
            <time dateTime={report.created_at}>{new Date(report.created_at).toLocaleDateString()}</time>
            {report.status === 'pending' && <button className="text-button" disabled={busy}
              onClick={() => change(`/api/admin/reports/${report.id}/resolve`, undefined, 'Report resolved.')}>Mark resolved</button>}
          </li>)}
        </ul>}
      </>}
  </section>
}

export function Administration({ session }) {
  const queryProgram = new URLSearchParams(window.location.search).get('program')
  const [initialProgram, setInitialProgram] = useState(/^[1-9]\d{0,18}$/.test(queryProgram || '') ? queryProgram : null)
  const [collection, setCollection] = useState(initialProgram ? 'programs' : 'organizations')
  const token = session?.access_token
  const profile = useApi(token ? '/api/profile' : null, 0, token)
  return <>
    <PageHeading title="Administration" />
    <div className="wrap content-section">
      {session === undefined || profile.loading ? <p role="status">Loading your account…</p>
        : !token ? <a className="button button-primary" href="/login?next=%2Fadmin">Sign in</a>
          : profile.error || profile.data?.account_role !== 'admin' ? <p role="alert">{profile.error || 'Administrator access is required.'}</p>
            : <>
              <nav className="button-row admin-sections" aria-label="Administration sections">
                {Object.entries(tabs).map(([key, title]) => <button key={key} type="button" className="button button-secondary"
                  aria-pressed={collection === key} onClick={() => { setInitialProgram(null); setCollection(key) }}>{title}</button>)}
              </nav>
              <AdminRecords key={collection} collection={collection} token={token} initialProgram={initialProgram} />
            </>}
    </div>
  </>
}

function ProviderRecords({ token }) {
  const [attempt, setAttempt] = useState(0)
  const [record, setRecord] = useState(null)
  const [message, setMessage] = useState('')
  const listings = useApi('/api/provider/programs', attempt, token)
  const referrals = useApi('/api/provider/referrals', attempt, token)
  if (!listings.data) return <LoadResult result={listings} retry={() => setAttempt(attempt + 1)} />
  return <>
    <h2>{listings.data.organization}</h2>
    <p>Manage basic listing details for your assigned organization. A OneVet administrator reviews listings for publication.</p>
    {message && <p role="status">{message}</p>}
    {record ? <CatalogEditor collection="programs" record={record} token={token} provider
      onCancel={() => setRecord(null)} onSaved={notice => {
        setMessage(notice)
        setRecord(null)
        setAttempt(attempt + 1)
      }} /> : <>
      <button className="button button-primary" onClick={() => { setMessage(''); setRecord({}) }}>Add program</button>
      {listings.data.programs.length === 0 && <p>No programs are assigned to this organization.</p>}
      <ul className="admin-records">{listings.data.programs.map(program => <li key={program.id}>
        <button className="text-button" onClick={() => { setMessage(''); setRecord(program) }}>{program.name}</button>
        <span>{statuses[program.status]}</span>
      </li>)}</ul>
    </>}
    <section className="content-divider">
      <h2>Shared support-plan items</h2>
      <p>Veterans choose which progress entries your organization can see. These are internal OneVet records.</p>
      <LoadResult result={referrals} retry={() => setAttempt(attempt + 1)} />
      {referrals.data?.length === 0 && <p>No progress entries have been shared with your organization.</p>}
      {referrals.data?.length > 0 && <ul className="admin-records">{referrals.data.map(referral => <li key={referral.id}>
        <strong>{referral.program_name}</strong>
        <span>{referralStatuses[referral.status]}</span>
        <time dateTime={referral.shared_at}>{new Date(referral.shared_at).toLocaleDateString()}</time>
      </li>)}</ul>}
    </section>
  </>
}

export function ProviderPortal({ session }) {
  return <>
    <PageHeading title="Organization portal" />
    <div className="wrap content-section">
      {session === undefined ? <p role="status">Loading your account…</p>
        : session ? <ProviderRecords token={session.access_token} />
          : <a className="button button-primary" href="/login?next=%2Fprovider">Sign in</a>}
    </div>
  </>
}
