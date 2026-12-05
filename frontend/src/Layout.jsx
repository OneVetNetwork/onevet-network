import { useEffect, useState } from 'react'
import { useApi } from './api.js'
import { supabase } from './supabase.js'

export function SignOut() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function signOut() {
    setBusy(true)
    setError('')
    try {
      const { error: failure } = await supabase.auth.signOut({ scope: 'local' })
      if (failure) throw failure
      window.dispatchEvent(new Event('onevet-signed-out'))
      window.location.replace('/')
    } catch {
      setBusy(false)
      setError('Could not sign out. Please try again.')
    }
  }

  return <div>
    <button className="text-button" onClick={signOut} disabled={busy}>{busy ? 'Signing out…' : 'Sign out'}</button>
    {error && <p className="form-error" role="alert">{error}</p>}
  </div>
}

export function Layout({ path, session, children }) {
  const [largeText, setLargeText] = useState(() => {
    try { return localStorage.getItem('onevet-large-text') === 'true' } catch { return false }
  })
  useEffect(() => { document.documentElement.dataset.largeText = String(largeText) }, [largeText])
  function toggleText() {
    const next = !largeText
    setLargeText(next)
    try { localStorage.setItem('onevet-large-text', String(next)) } catch { /* The setting still works for this page. */ }
  }

  const inDirectory = path === '/programs' || path.startsWith('/programs/') || path.startsWith('/organizations/')
  const inPortal = ['/portal', '/profile', '/recommendations', '/saved-programs', '/referrals', '/shared-recommendations', '/admin', '/provider'].includes(path) || path.startsWith('/recommendations/')
  return <>
    <a className="skip-link" href="#main-content">Skip to main content</a>
    <div className="crisis-bar">
      <div className="wrap">
        <a href="https://988lifeline.org">Crisis support for veterans</a>
        <button className="text-size-control" type="button" aria-pressed={largeText} onClick={toggleText}>Larger text</button>
      </div>
    </div>
    <header className="site-header">
      <div className="wrap header-inner">
        <a href="/" className="brand" aria-label="OneVet Network home">
          <span className="brand-shield" aria-hidden="true" />
          <span className="brand-name">One<span>Vet</span><small>NETWORK</small></span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          <a href="/programs" aria-current={inDirectory ? 'page' : undefined}>Find programs</a>
          <a href="/assessment" aria-current={path === '/assessment' ? 'page' : undefined}>Needs assessment</a>
          <a href="/portal" aria-current={inPortal ? 'page' : undefined}>My portal</a>
          <a href="/about" aria-current={path === '/about' ? 'page' : undefined}>About us</a>
        </nav>
        <div className="header-actions">
          {session ? <SignOut /> : session === null && <>
            <a href="/login" aria-current={path === '/login' ? 'page' : undefined}>Sign in</a>
            <a className="button button-primary" href="/register" aria-current={path === '/register' ? 'page' : undefined}>Create account</a>
          </>}
        </div>
      </div>
    </header>
    <main id="main-content" tabIndex={-1}>{children}</main>
    <footer className="site-footer">
      <div className="wrap footer-inner">
        <div>
          <p className="footer-brand">OneVet Network</p>
          <p>OneVet Network is an independent directory and is not part of the U.S. Department of Veterans Affairs.</p>
        </div>
        <nav aria-label="Footer program navigation"><a href="/programs">Find programs</a><a href="/assessment">Needs assessment</a><a href="/portal">My portal</a></nav>
        <nav aria-label="Footer organization navigation"><a href="/about">About OneVet</a><a href="/about#privacy">Privacy</a></nav>
      </div>
    </footer>
  </>
}

export function PageHeading({ title, children }) {
  return <div className="navy-section page-heading">
    <div className="wrap">
      <h1>{title}</h1>
      {children}
    </div>
  </div>
}

export function Home({ session }) {
  const categories = useApi('/api/categories')
  const organizations = useApi('/api/organizations?limit=3')
  return <>
    <section className="navy-section home-band">
      <div className="wrap home-layout">
        <div>
          <h1>Find programs and services for veterans</h1>
          <p>Search for housing, health care, education and other assistance from government agencies and nonprofits.</p>
          <form action="/programs" method="get" role="search" aria-label="Search the program directory">
            <label htmlFor="home-search">Search programs</label>
            <div className="home-search">
              <input id="home-search" type="search" name="q" maxLength={200} placeholder="e.g. GI Bill or rent assistance" />
              <button className="button button-primary">Search</button>
            </div>
          </form>
          <p className="quick-links">Common searches <a href="/programs?q=GI%20Bill">GI Bill</a><a href="/programs?q=housing">Housing</a><a href="/programs?q=employment">Employment</a></p>
        </div>
        <aside className="home-portal" aria-label="Veteran portal">
          <h2>My veteran portal</h2>
          <p>Keep your service information and program preferences in one place.</p>
          <a className="button button-outline" href={session ? '/portal' : '/register'}>{session ? 'Open my portal' : 'Create an account'}</a>
        </aside>
      </div>
    </section>
    <div className="wrap content-section home-resources">
      <section>
        <h2>Browse by category</h2>
        {categories.loading && <p role="status">Loading categories…</p>}
        {categories.error && <p role="status">Categories are temporarily unavailable.</p>}
        {!!categories.data?.length && <ul className="category-list">
          {categories.data.map(category => <li key={category.id}><a href={`/programs?category=${encodeURIComponent(category.slug)}`}>{category.name}</a></li>)}
        </ul>}
      </section>
      <section>
        <div className="section-heading"><h2>Organizations in the directory</h2><a href="/programs">View the full directory</a></div>
        {organizations.loading && <p role="status">Loading organizations…</p>}
        {organizations.error && <p role="status">Organization listings are temporarily unavailable.</p>}
        {organizations.data?.map(organization => <article className="home-organization" key={organization.id}>
          <h3><a href={`/organizations/${organization.id}`}>{organization.name}</a></h3>
          {organization.programs[0] && <p>{organization.programs[0].name}</p>}
        </article>)}
      </section>
    </div>
  </>
}

export function About() {
  return <>
    <PageHeading title="About OneVet Network"><p>OneVet brings veteran assistance programs from government agencies and nonprofits into one searchable directory.</p></PageHeading>
    <div className="wrap content-section">
      <div className="about-intro">
        <section className="prose">
          <h2>Why we built this</h2>
          <p>Veteran benefits and services are spread across federal agencies, state departments and local organizations. OneVet brings those listings together so veterans and their families can find programs and connect with the people who run them.</p>
          <p>We built OneVet as a software engineering project at California State University San Marcos.</p>
        </section>
        <aside className="about-facts" aria-label="About the directory">
          <h2>About the directory</h2>
          <ul><li>Free to browse without an account</li><li>Federal, state and nonprofit programs</li><li>Official links to program providers</li></ul>
        </aside>
      </div>
      <section className="content-divider prose">
        <h2>Where listings come from</h2>
        <p>Listings link to the government agency, veterans organization or nonprofit that provides the service. The provider can confirm eligibility, availability and application requirements.</p>
        <a href="/programs">Browse the program directory</a>
      </section>
      <section className="content-divider prose" id="privacy">
        <h2>Your privacy</h2>
        <p>With an account, you can keep a private profile with your name, email address, service branch, preferred state and program preferences. You can update this information in your portal.</p>
      </section>
    </div>
  </>
}
