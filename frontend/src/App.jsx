import { lazy, Suspense, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { Assessment } from './Assessment.jsx'
import { AccountPage, EmailAction } from './AuthPages.jsx'
import { Comparison, Directory, Organization, Program } from './Directory.jsx'
import { About, Home, Layout } from './Layout.jsx'
import { ProgramSavesProvider } from './ProgramSaves.jsx'
import { useSession } from './supabase.js'
import './App.css'

const Portal = lazy(() => import('./Portal.jsx').then(module => ({ default: module.Portal })))
const Recommendations = lazy(() => import('./Recommendations.jsx').then(module => ({ default: module.Recommendations })))
const VeteranRecords = lazy(() => import('./Recommendations.jsx').then(module => ({ default: module.VeteranRecords })))
const SharedRecommendations = lazy(() => import('./Recommendations.jsx').then(module => ({ default: module.SharedRecommendations })))
const Administration = lazy(() => import('./Administration.jsx').then(module => ({ default: module.Administration })))
const ProviderPortal = lazy(() => import('./Administration.jsx').then(module => ({ default: module.ProviderPortal })))

const pageTitles = {
  '/programs': 'Program directory', '/portal': 'Veteran portal', '/profile': 'My profile', '/about': 'About us',
  '/assessment': 'Needs assessment', '/register': 'Create an account', '/login': 'Sign in',
  '/recommendations': 'Recommendations', '/saved-programs': 'Saved programs', '/referrals': 'Support plan',
  '/shared-recommendations': 'Shared recommendations', '/admin': 'Administration', '/provider': 'Organization portal',
  '/programs/compare': 'Compare programs',
  '/forgot-password': 'Reset your password', '/auth/confirm': 'Confirm your email', '/auth/reset-password': 'Reset your password',
}

const privatePages = new Set(['/portal', '/profile', '/assessment', '/recommendations', '/saved-programs', '/referrals',
  '/shared-recommendations', '/admin', '/provider', '/login', '/register', '/forgot-password', '/auth/confirm', '/auth/reset-password'])

function App() {
  const path = window.location.pathname.replace(/\/$/, '') || '/'
  const organizationMatch = path.match(/^\/organizations\/([1-9]\d*)$/)
  const programMatch = path.match(/^\/programs\/([1-9]\d*)$/)
  const recommendationMatch = path.match(/^\/recommendations\/([1-9]\d*)$/)
  const session = useSession()
  const [privateViewCleared, setPrivateViewCleared] = useState(false)
  const title = pageTitles[path] || (recommendationMatch ? 'Recommendations' : organizationMatch ? 'Organization details' : programMatch ? 'Program details' : '')
  const privatePage = privatePages.has(path) || Boolean(recommendationMatch || session)
  useEffect(() => { document.title = title ? title + ' | OneVet Network' : 'OneVet Network' }, [title])
  useEffect(() => {
    if (!privatePage) return
    function clearPrivateContent() { flushSync(() => setPrivateViewCleared(true)) }
    function clearCachedPage(event) { if (event.persisted) clearPrivateContent() }
    function refreshCachedPage(event) { if (event.persisted) window.location.reload() }
    window.addEventListener('onevet-signed-out', clearPrivateContent)
    window.addEventListener('pagehide', clearCachedPage)
    window.addEventListener('pageshow', refreshCachedPage)
    return () => {
      window.removeEventListener('onevet-signed-out', clearPrivateContent)
      window.removeEventListener('pagehide', clearCachedPage)
      window.removeEventListener('pageshow', refreshCachedPage)
    }
  }, [privatePage])

  let page
  if (path === '/') page = <Home session={session} />
  else if (path === '/programs') page = <Directory />
  else if (path === '/programs/compare') page = <Comparison />
  else if (programMatch) page = <Program id={programMatch[1]} session={session} />
  else if (organizationMatch) page = <Organization id={organizationMatch[1]} />
  else if (path === '/assessment') page = <Assessment session={session} />
  else if (path === '/admin') page = <Administration key={session?.user.id || 'guest'} session={session} />
  else if (path === '/provider') page = <ProviderPortal key={session?.user.id || 'guest'} session={session} />
  else if (path === '/shared-recommendations') page = <SharedRecommendations key={session?.user.id || 'guest'} session={session} />
  else if (path === '/recommendations' || recommendationMatch) page = <Recommendations id={recommendationMatch?.[1]} path={path} key={session?.user.id || 'guest'} session={session} />
  else if (path === '/saved-programs' || path === '/referrals') page = <VeteranRecords kind={path.slice(1)} key={session?.user.id || 'guest'} session={session} />
  else if (path === '/profile' || path === '/portal') page = <Portal key={session?.user.id || 'guest'} path={path} session={session} />
  else if (path === '/about') page = <About />
  else if (['/register', '/login', '/forgot-password'].includes(path)) page = <div className="wrap content-section account-page"><AccountPage mode={path.slice(1)} /></div>
  else if (['/auth/confirm', '/auth/reset-password'].includes(path)) page = <div className="wrap content-section account-page"><EmailAction recovery={path.endsWith('reset-password')} session={session} /></div>
  else page = <div className="wrap content-section"><h1>Page not found</h1><a href="/">Back to home</a></div>
  return <ProgramSavesProvider session={session}>
    <Layout path={path} session={session}>
      <Suspense fallback={<p className="wrap content-section" role="status">Loading page…</p>}>
        {privateViewCleared ? null : page}
      </Suspense>
    </Layout>
  </ProgramSavesProvider>
}

export default App
