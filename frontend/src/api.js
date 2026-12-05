import { useEffect, useState } from 'react'

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? 'http://127.0.0.1:8000' : '')).replace(/\/$/, '')

export async function apiRequest(path, { signal, token, data, method = data ? 'PATCH' : 'GET' } = {}) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {}
  if (data) headers['Content-Type'] = 'application/json'
  let response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      signal,
      headers,
      method,
      body: data ? JSON.stringify(data) : undefined,
      cache: token ? 'no-store' : 'default',
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('Could not reach OneVet. Check your connection and try again.')
  }
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) {
    const error = new Error(typeof body?.detail === 'string' ? body.detail : 'OneVet could not load this information. Please try again.')
    error.status = response.status
    throw error
  }
  return body
}

const loadingResult = { data: null, error: '', loading: true }

export function useApi(path, retry = 0, token = undefined) {
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    apiRequest(path, { signal: controller.signal, token })
      .then(data => { if (!controller.signal.aborted) setResult({ path, retry, token, data, error: '', loading: false }) })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ path, retry, token, data: null, error: error.message, status: error.status, loading: false })
      })
    return () => controller.abort()
  }, [path, retry, token])
  if (!path) return { data: null, error: '', loading: false }
  return result?.path === path && result.retry === retry && result.token === token ? result : loadingResult
}
