import { Alert, Anchor, Button, Card, Divider, Select, Stack, Text, Title } from '@mantine/core'
import { IconAlertCircle, IconBrandGoogle, IconChevronLeft } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router'
import { getTestUsers, startGoogleLogin, TEST_LOGIN_ENABLED, type TestUser } from '../../api/auth'
import { catalogKeys, type VesselDetail } from '../../api/catalog'
import { useAuth } from '../../auth/AuthContext'
import { HOME_BY_ROLE, ROLE_LABELS } from '../../auth/roles'
import PageLoader from '../../components/PageLoader'
import { formatDateRange } from '../../utils/format'
import { todayInZagreb } from '../../utils/rentalPeriod'
import { readPublicSelection } from '../../utils/reservationDraft'

// Local development only (#49): log in as a seeded test user without OAuth.
// After the login LoginPage redirects, as it does for any logged-in user.
function TestLoginSelect() {
  const { loginAsTestUser } = useAuth()
  const [users, setUsers] = useState<TestUser[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    getTestUsers(controller.signal)
      .then((data) =>
        data.length ? setUsers(data) : setError('Trenutačno nema računa za testnu prijavu.'),
      )
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        setError('Ne možemo učitati testne račune. Pokušajte ponovno učitati stranicu.')
        console.error(err)
      })
    return () => controller.abort()
  }, [])

  const onChange = async (username: string | null) => {
    if (!username || pending) return
    setPending(true)
    setError(null)
    try {
      await loginAsTestUser(username)
    } catch (err) {
      setPending(false)
      setError('Prijava nije uspjela. Pokušajte ponovno.')
      console.error(err)
    }
  }

  return (
    <Select
      w="100%"
      label="Testna prijava"
      description="Odabir računa odmah prijavljuje korisnika."
      disabled={pending || users.length === 0}
      value={null}
      aria-busy={pending}
      placeholder="Testni korisnik"
      data={users.map((user) => ({
        value: user.username,
        label: user.company_name
          ? `${ROLE_LABELS[user.role]} · ${user.company_name} (${user.name})`
          : `${user.name} (${ROLE_LABELS[user.role]})`,
      }))}
      error={error}
      onChange={onChange}
    />
  )
}

// Codes the backend sends as /prijava?greska=<code> when the Google login fails
// (accounts/adapters.py). Users never see the technical cause.
const LOGIN_ERRORS = new Map([
  ['prijava_nije_uspjela', 'Prijava je prekinuta ili nije uspjela. Pokušajte ponovno.'],
  ['racun_deaktiviran', 'Vaš je račun deaktiviran. Obratite se podršci.'],
])
const UNKNOWN_LOGIN_ERROR = 'Prijava nije uspjela. Pokušajte ponovno.'
const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL?.trim() ?? ''

interface ReturnContext {
  message: string
  vesselBackTo?: string
  vesselName?: string
  dateRange?: string
  originSearch?: string
}

function withResumeParam(path: string): string {
  const [pathname, search = ''] = path.split('?')
  const params = new URLSearchParams(search)
  params.set('resume', '1')
  return `${pathname}?${params.toString()}`
}

function describeReturnTarget(
  from: string | undefined,
  navState: { originSearch?: string; backTo?: string } | null,
  queryClient: ReturnType<typeof useQueryClient>,
): ReturnContext | null {
  if (!from) return null
  const [pathname] = from.split('?')
  const requestMatch = pathname.match(/^\/plovila\/([1-9]\d*)(\/rezervacija)?\/?$/)
  if (requestMatch) {
    const vesselId = Number(requestMatch[1])
    const isRequest = Boolean(requestMatch[2])
    const cachedVessel = queryClient.getQueryData<VesselDetail>(catalogKeys.vessel(vesselId))
    const selection = readPublicSelection(vesselId, todayInZagreb())
    const vesselName = cachedVessel?.name ?? selection?.vesselName
    const dateRange =
      selection?.start_date && selection?.end_date
        ? formatDateRange(selection.start_date, selection.end_date)
        : undefined
    const originSearch =
      (typeof navState?.originSearch === 'string' && navState.originSearch.trim()) ||
      selection?.originSearch ||
      undefined
    const rawBackTo = isRequest
      ? typeof navState?.backTo === 'string' && navState.backTo.startsWith(`/plovila/${vesselId}`)
        ? navState.backTo
        : `/plovila/${vesselId}`
      : from
    const vesselBackTo = withResumeParam(rawBackTo)
    const targetPhrase = isRequest ? 'nastavit ćete zahtjev za' : 'vratit ćete se na'
    const vesselLabel = vesselName ? `plovilo ${vesselName}` : `odabrano plovilo`
    return {
      message: `Nakon prijave ${targetPhrase} ${vesselLabel}.`,
      vesselBackTo,
      vesselName,
      dateRange,
      originSearch,
    }
  }
  if (pathname.startsWith('/moje-rezervacije')) {
    return { message: 'Nakon prijave vratit ćete se na svoje rezervacije.' }
  }
  if (pathname.startsWith('/tvrtka')) {
    return { message: 'Nakon prijave vratit ćete se na panel tvrtke.' }
  }
  if (pathname.startsWith('/administracija')) {
    return { message: 'Nakon prijave vratit ćete se na administraciju platforme.' }
  }
  return { message: 'Nakon prijave vratit ćete se na traženu stranicu.' }
}

function LoginPage() {
  const { status, user, clearSessionExpired } = useAuth()
  const location = useLocation()
  const queryClient = useQueryClient()
  const [searchParams] = useSearchParams()
  const errorCode = searchParams.get('greska')
  const errorMessage =
    errorCode === null ? null : (LOGIN_ERRORS.get(errorCode) ?? UNKNOWN_LOGIN_ERROR)
  const navState = location.state as {
    from?: string
    sessionExpired?: boolean
    originSearch?: string
    backTo?: string
  } | null
  // Set by RequireRole when a visitor opened a protected page, or header Prijava on a vessel page.
  const from = navState?.from
  const [showExpired] = useState(() => Boolean(navState?.sessionExpired))
  const returnContext = describeReturnTarget(from, navState, queryClient)
  const returnState = returnContext?.originSearch
    ? { originSearch: returnContext.originSearch }
    : null
  const [redirecting, setRedirecting] = useState(false)

  // Clear the global expiry flag once shown so later direct guest visits stay neutral (#276).
  useEffect(() => {
    if (navState?.sessionExpired) clearSessionExpired()
  }, [navState?.sessionExpired, clearSessionExpired])

  // Back from Google with the browser's back button: the page comes from the back-forward
  // cache with the button still loading.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setRedirecting(false)
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

  if (status === 'loading') return <PageLoader />
  // Already logged in, e.g. back from Google or /prijava opened by hand.
  if (user) return <Navigate to={from ?? HOME_BY_ROLE[user.role]} replace state={returnState} />

  return (
    <Card maw={440} mx="auto" mt={{ base: 'xs', sm: 'xl' }} p={{ base: 'md', sm: 'lg' }}>
      <Stack>
        <Stack gap="xs">
          <Title order={1}>Prijava</Title>
          <Text c="dimmed" size="sm">
            {returnContext
              ? returnContext.message
              : 'Prijavite se Google računom za pristup svojim rezervacijama ili upravljanju plovilima.'}
          </Text>
          {returnContext?.dateRange && (
            <Text size="sm" fw={600} c="blue.9">
              Odabrani termin: {returnContext.dateRange}
            </Text>
          )}
        </Stack>
        {showExpired && !errorMessage && (
          <Alert color="yellow" title="Prijava je istekla" role="status">
            Prijava je istekla. Ponovno se prijavite za nastavak.
          </Alert>
        )}
        {errorMessage && (
          <Alert color="red" icon={<IconAlertCircle aria-hidden />} role="alert">
            <Stack gap="xs">
              <span>{errorMessage}</span>
              {errorCode === 'racun_deaktiviran' && (
                <Text size="sm">
                  {SUPPORT_EMAIL ? (
                    <>
                      Kontakt podrške:{' '}
                      <Anchor href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</Anchor>
                    </>
                  ) : (
                    <>
                      Za ponovnu aktivaciju obratite se administratoru platforme ili svojoj charter
                      tvrtki (kontakti su u katalogu plovila).
                    </>
                  )}
                </Text>
              )}
            </Stack>
          </Alert>
        )}
        {/* After an error this button is the retry. */}
        <Button
          leftSection={<IconBrandGoogle size={18} aria-hidden />}
          loading={redirecting}
          onClick={() => {
            setRedirecting(true)
            // Without a protected page to return to, the login page sends the user to their home.
            startGoogleLogin(from ?? '/prijava')
          }}
        >
          Prijava putem Googlea
        </Button>
        {returnContext?.vesselBackTo && (
          <Button
            component={Link}
            to={returnContext.vesselBackTo}
            state={returnState}
            variant="subtle"
            leftSection={<IconChevronLeft size={17} aria-hidden />}
          >
            {returnContext.vesselName
              ? `Natrag na ${returnContext.vesselName}`
              : 'Natrag na plovilo'}
          </Button>
        )}
        {errorCode === 'racun_deaktiviran' && !returnContext?.vesselBackTo && (
          <Button component={Link} to="/" variant="light">
            Pretraži plovila
          </Button>
        )}
        {TEST_LOGIN_ENABLED && (
          <>
            <Divider />
            <TestLoginSelect />
          </>
        )}
      </Stack>
    </Card>
  )
}

export default LoginPage
