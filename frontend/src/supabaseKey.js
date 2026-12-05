export function supabaseKeyRole(key) {
  try {
    const payload = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(payload)).role
  } catch {
    return null
  }
}

export function isPublicSupabaseKey(key) {
  return key.startsWith('sb_publishable_') || supabaseKeyRole(key) === 'anon'
}
