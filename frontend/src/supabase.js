import { createClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { isPublicSupabaseKey } from './supabaseKey.js'

function connectAuth() {
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || ''
  try {
    const url = new URL(import.meta.env.VITE_SUPABASE_URL)
    const local = import.meta.env.DEV && url.protocol === 'http:'
      && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if ((url.protocol === 'https:' || local) && isPublicSupabaseKey(key)) {
      return createClient(url.origin, key, { auth: { detectSessionInUrl: false } })
    }
  } catch {
    // The public directory remains available when account configuration is missing.
  }
  return null
}

export const supabase = connectAuth()
export const accountUnavailable = 'Accounts are unavailable right now. You can still browse programs.'

export function useSession() {
  const [session, setSession] = useState(undefined)
  useEffect(() => {
    if (!supabase) return
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, current) => setSession(current))
    return () => subscription.unsubscribe()
  }, [])
  return supabase ? session : null
}
