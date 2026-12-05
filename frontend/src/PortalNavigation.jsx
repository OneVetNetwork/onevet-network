const links = [
  ['/portal', 'Overview'],
  ['/profile', 'My profile'],
  ['/assessment', 'Needs assessment'],
  ['/recommendations', 'Recommendations'],
  ['/shared-recommendations', 'Shared with me'],
  ['/saved-programs', 'Saved programs'],
  ['/referrals', 'Support plan'],
  ['/programs', 'Find programs'],
]

export function PortalNavigation({ path, role }) {
  return <aside className="portal-side">
    <nav aria-label="Veteran portal">
      <h2>My portal</h2>
      <ul className="portal-links">
        {links.map(([href, label]) => <li key={href}>
          <a href={href} aria-current={path === href || path.startsWith(`${href}/`) ? 'page' : undefined}>{label}</a>
        </li>)}
        {role === 'admin' && <li><a href="/admin">Administration</a></li>}
        {role === 'organization' && <li><a href="/provider">Organization portal</a></li>}
        {role === 'caregiver' && <li><a href="/assessment?practice=1">Practice the assessment</a></li>}
      </ul>
    </nav>
  </aside>
}
