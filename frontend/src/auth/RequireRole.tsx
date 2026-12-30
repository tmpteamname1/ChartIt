import { Navigate, Outlet, useLocation } from 'react-router'
import PageLoader from '../components/PageLoader'
import ForbiddenPage from '../pages/errors/ForbiddenPage'
import { useAuth } from './AuthContext'
import type { Role } from './roles'

// Protected route: a visitor goes to /prijava and comes back here after logging in.
// Without roles any logged-in user may enter.
// Hiding pages in the UI is not protection; the API checks permissions again (4.6).
function RequireRole({ roles }: { roles?: Role[] }) {
  const { status, user, sessionExpired } = useAuth()
  const location = useLocation()

  if (status === 'loading') return <PageLoader />
  if (!user) {
    const from = location.pathname + location.search
    const navState = location.state as { originSearch?: unknown; backTo?: unknown } | null
    const originSearch =
      typeof navState?.originSearch === 'string' && navState.originSearch.trim()
        ? navState.originSearch.trim()
        : undefined
    const backTo =
      typeof navState?.backTo === 'string' && navState.backTo.startsWith('/plovila/')
        ? navState.backTo
        : undefined
    return (
      <Navigate
        to="/prijava"
        replace
        state={{
          from,
          sessionExpired,
          ...(originSearch ? { originSearch } : {}),
          ...(backTo ? { backTo } : {}),
        }}
      />
    )
  }
  if (roles && !roles.includes(user.role)) return <ForbiddenPage />
  return <Outlet />
}

export default RequireRole
