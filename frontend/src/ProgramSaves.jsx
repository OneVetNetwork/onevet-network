import { useEffect, useRef, useState } from 'react'
import { apiRequest } from './api.js'
import { ProgramSavesContext, useProgramSaves } from './programSavesContext.js'

export function ProgramSavesProvider({ session, children }) {
  const token = session?.access_token
  const owner = session?.user.id
  const [snapshot, setSnapshot] = useState(null)
  if (snapshot && snapshot.owner !== owner) setSnapshot(null)
  const records = snapshot?.owner === owner ? snapshot?.records : null
  const error = snapshot?.owner === owner ? snapshot?.error : ''
  const [attempt, setAttempt] = useState(0)
  const requests = useRef(new Map())
  const [pending, setPending] = useState(() => new Set())

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    apiRequest('/api/saved-programs', { token, signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setSnapshot({ owner, records: data, error: '' })
    }).catch(failure => {
      if (!controller.signal.aborted) setSnapshot({ owner, records: null, error: failure.message })
    })
    const active = requests.current
    return () => {
      controller.abort()
      active.forEach(request => request.abort())
    }
  }, [token, owner, attempt])

  async function toggle(programId) {
    if (!records || requests.current.has(programId)) return
    const saved = records.some(record => record.program_id === programId)
    const controller = new AbortController()
    requests.current.set(programId, controller)
    setPending(new Set(requests.current.keys()))
    try {
      const result = await apiRequest(`/api/saved-programs/${programId}`, {
        token, signal: controller.signal, method: saved ? 'DELETE' : 'PUT',
      })
      if (!controller.signal.aborted) setSnapshot(previous => {
        if (previous?.owner !== owner) return previous
        const other = previous.records.filter(record => record.program_id !== programId)
        return { owner, records: result.saved ? [result.record, ...other] : other, error: '' }
      })
    } finally {
      if (requests.current.get(programId) === controller) {
        requests.current.delete(programId)
        setPending(new Set(requests.current.keys()))
      }
    }
  }

  return <ProgramSavesContext.Provider value={{ token, records, error, pending, toggle, retry: () => setAttempt(attempt + 1) }}>
    {children}
  </ProgramSavesContext.Provider>
}

export function SaveProgramButton({ programId, name, detail = false }) {
  const { token, records, error, pending, toggle, retry } = useProgramSaves()
  const [failure, setFailure] = useState('')
  if (!token) return detail ? <a href={`/login?next=%2Fprograms%2F${programId}`}>Sign in to save this program</a> : null
  if (error && detail) return <button className="text-button" onClick={retry}>Retry saved programs</button>
  if (!records) return null

  const saved = records.some(record => record.program_id === programId)
  async function change() {
    setFailure('')
    try { await toggle(programId) } catch (error) { if (error.name !== 'AbortError') setFailure(error.message) }
  }

  return <span className="program-save">
    <button className="button button-secondary" type="button" disabled={pending.has(programId)}
      aria-label={`${saved ? 'Unsave' : 'Save'} ${name || 'program'}`} onClick={change}>
      {saved ? 'Unsave program' : 'Save program'}
    </button>
    {failure && <span className="form-error" role="alert">{failure}</span>}
  </span>
}
