import { Alert, Button, Container } from '@mantine/core'
import { useQuery, useQueryClient, type Query, type QueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { authKeys, getCurrentUser, logout, testLogin, type CurrentUser } from '../api/auth'
import { clearRequestDrafts } from '../utils/reservationDraft'
import { setSessionContext, setUnauthorizedHandler } from '../api/client'
import { AuthContext, type AuthContextValue, type AuthStatus, type User } from './AuthContext'

// The login state is not stored in the browser; the server session decides (4.4.3).
const ME_KEY = authKeys.me()

function toUser({
  id,
  first_name,
  last_name,
  email,
  role,
  company_id,
  company_name,
}: CurrentUser): User {
  const name = `${first_name} ${last_name}`.trim()
  return { id, name: name || email, email, role, company_id, company_name }
}

// Every query except the login check holds data loaded for the current user.
const userData = { predicate: (query: Query) => query.queryKey[0] !== ME_KEY[0] }

// Data of the previous user must not stay in the cache for the next one.
function resetSession(queryClient: QueryClient) {
  clearRequestDrafts()
  queryClient.removeQueries(userData)
  queryClient.setQueryData(ME_KEY, null)
}

function contextOf(user: CurrentUser | null | undefined) {
  return user ? [user.id, user.role, user.company_id ?? '-'].join(':') : null
}

function AuthProvider({ children }: { children: ReactNode }) {
  const [sessionExpired, setSessionExpired] = useState(false)
  const clearSessionExpired = useCallback(() => setSessionExpired(false), [])
  const queryClient = useQueryClient()
  const [changed, setChanged] = useState(false)
  const { data, isPending } = useQuery({
    queryKey: ME_KEY,
    queryFn: async ({ signal }) => {
      const current = await getCurrentUser(signal)
      const previous = queryClient.getQueryData<CurrentUser | null>(ME_KEY)
      if (!signal.aborted && previous && contextOf(previous) !== contextOf(current)) {
        clearRequestDrafts()
        queryClient.removeQueries(userData)
      }
      return current
    },
    // Login and logout in this tab update it here, and a 401 below resets it.
    staleTime: Infinity,
    // Login or logout in another tab: checked again when the user comes back to this one.
    // Runs in the background, so the page does not show the loader again.
    refetchOnWindowFocus: 'always',
    // If the server cannot be reached, the app continues as for a visitor.
    retry: 1,
  })

  useLayoutEffect(() => {
    setSessionContext(contextOf(data), () => setChanged(true))
    return () => setSessionContext(null, null)
  }, [data])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (queryClient.getQueryData(ME_KEY)) {
        setSessionExpired(true)
        resetSession(queryClient)
      }
    })
    return () => setUnauthorizedHandler(null)
  }, [queryClient])

  // A page restored from the browser cache can predate the current login.
  useLayoutEffect(() => {
    const recheck = (event: PageTransitionEvent) => {
      if (event.persisted) void queryClient.invalidateQueries({ queryKey: ME_KEY })
    }
    window.addEventListener('pageshow', recheck)
    return () => window.removeEventListener('pageshow', recheck)
  }, [queryClient])

  if (data && sessionExpired) setSessionExpired(false)

  const value = useMemo<AuthContextValue>(() => {
    const user = data ? toUser(data) : null
    const status: AuthStatus = isPending ? 'loading' : user ? 'authenticated' : 'anonymous'
    return {
      status,
      user,
      sessionExpired,
      clearSessionExpired,
      loginAsTestUser: async (username: string) => {
        await testLogin(username)
        resetSession(queryClient)
        const me = await queryClient.fetchQuery({
          queryKey: ME_KEY,
          queryFn: () => getCurrentUser(),
        })
        if (!me) throw new Error('Test login did not create a session')
        return toUser(me)
      },
      logout: async () => {
        setSessionExpired(false)
        try {
          await logout()
        } finally {
          resetSession(queryClient)
        }
      },
    }
  }, [data, isPending, queryClient, sessionExpired, clearSessionExpired])

  if (changed) {
    return (
      <Container size="sm" py="xl">
        <Alert color="orange" role="alert" title="Prijavljeni račun ili ovlasti su se promijenili.">
          Prije nastavka ponovno učitajte podatke za trenutačni račun.
          <div>
            <Button mt="md" autoFocus onClick={() => window.location.reload()}>
              Učitaj ponovno
            </Button>
          </div>
        </Alert>
      </Container>
    )
  }

  return (
    <AuthContext key={contextOf(data)} value={value}>
      {children}
    </AuthContext>
  )
}

export default AuthProvider
