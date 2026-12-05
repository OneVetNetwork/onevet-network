import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { isPublicSupabaseKey, supabaseKeyRole } from './src/supabaseKey.js'

export default defineConfig(({ mode }) => {
  const browserEnv = loadEnv(mode, import.meta.dirname, 'VITE_')
  for (const [name, value] of Object.entries(browserEnv)) {
    const credential = value.trim()
    if (/(SECRET|PASSWORD|SERVICE_ROLE|RESEND_API_KEY|RECOMMENDATION_WRITE_KEY)/i.test(name)
      || /^sb_secret_|^re_[a-z0-9_]+$|^postgres(?:ql)?:\/\//i.test(credential)
      || supabaseKeyRole(credential) === 'service_role') {
      throw new Error(`${name} would expose a server credential to the browser. Configure it on the backend.`)
    }
  }
  const publicKey = browserEnv.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  if (publicKey && !isPublicSupabaseKey(publicKey)) {
    throw new Error('VITE_SUPABASE_PUBLISHABLE_KEY must be a publishable key or legacy anon key.')
  }
  return { plugins: [react()] }
})
