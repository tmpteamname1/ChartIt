import { phoneHref } from '../../utils/phone'
import {
  Anchor,
  Button,
  Container,
  EmptyState,
  Group,
  Pagination,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core'
import {
  IconChevronLeft,
  IconMail,
  IconMapPin,
  IconMapQuestion,
  IconPhone,
} from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useLayoutEffect, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router'
import { catalogKeys, getCompany, getVessels, PAGE_SIZE } from '../../api/catalog'
import { ApiError } from '../../api/client'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import { VesselCard } from '../../components/VesselCard'
import { VesselListSkeleton } from '../../components/VesselListSkeleton'
import { formatDateRange } from '../../utils/format'
import { searchPeriod, todayInZagreb } from '../../utils/rentalPeriod'
import { restoreVesselPosition, resultSummary, searchFilters } from '../../utils/vesselSearch'
import styles from './CompanyPage.module.css'

const profileLayout = { size: 'xl', maw: 1180, px: 0, py: { base: 0, sm: 'md' } } as const

interface FromVesselState {
  id: number
  name: string
  pathname: string
  search: string
  reservationDraft?: unknown
}

function readFromVessel(state: unknown): FromVesselState | null {
  if (!state || typeof state !== 'object') return null
  const value = (state as { fromVessel?: unknown }).fromVessel
  if (!value || typeof value !== 'object') return null
  const { id, name, pathname, search, reservationDraft } = value as Partial<FromVesselState>
  if (
    typeof id === 'number' &&
    Number.isSafeInteger(id) &&
    typeof name === 'string' &&
    name.trim() &&
    typeof pathname === 'string' &&
    pathname.startsWith('/plovila/')
  ) {
    return {
      id,
      name: name.trim(),
      pathname,
      search: typeof search === 'string' ? search : '',
      ...(reservationDraft ? { reservationDraft } : {}),
    }
  }
  return null
}

function CompanyPage() {
  const { id } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const { key, state } = useLocation()
  const [nameExpanded, setNameExpanded] = useState(false)
  const position = window.history.state?.resultPosition ?? state?.resultPosition
  const restored = useRef<string | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const companyId = Number(id)
  const validId = /^\d+$/.test(id ?? '') && Number.isSafeInteger(companyId) && companyId > 0
  const today = todayInZagreb()
  const activePeriod = searchPeriod(searchParams, today)
  const requestedPage = Number(searchParams.get('page'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1

  const originSearch =
    typeof state?.originSearch === 'string' && state.originSearch.trim()
      ? searchFilters(state.originSearch, today).toString()
      : ''
  const fromVessel = readFromVessel(state)

  const companyQuery = useQuery({
    queryKey: catalogKeys.company(companyId),
    queryFn: ({ signal }) => getCompany(companyId, signal),
    enabled: validId,
    retry: false,
  })

  const filters = {
    company: companyId,
    page,
    ...(activePeriod.start_date && activePeriod.end_date
      ? { start_date: activePeriod.start_date, end_date: activePeriod.end_date }
      : {}),
  }
  const vesselsQuery = useQuery({
    queryKey: catalogKeys.vessels(filters),
    queryFn: ({ signal }) => getVessels(filters, signal),
    enabled: validId,
    retry: false,
  })

  useLayoutEffect(() => {
    const entry = window.history.state
    if (!entry?.resultPosition && !entry?.usr?.resultPosition) window.scrollTo({ top: 0 })
  }, [companyId])

  useLayoutEffect(() => {
    if (
      !position ||
      restored.current === key ||
      vesselsQuery.isPending ||
      vesselsQuery.fetchStatus !== 'idle'
    )
      return
    const heading = headingRef.current
    if (!heading) return
    restored.current = key
    // Do not steal focus after the visitor has already moved to another control.
    if (document.activeElement !== document.body) return
    const link = Number.isSafeInteger(position.id)
      ? heading
          .closest('section')
          ?.querySelector<HTMLAnchorElement>(`[data-vessel-id="${position.id}"]`)
      : null
    if (link) restoreVesselPosition(link, position.top)
    else {
      heading.focus({ preventScroll: true })
      heading.scrollIntoView({ block: 'start' })
    }
  }, [key, position, vesselsQuery.isPending, vesselsQuery.fetchStatus])

  if (!validId || (companyQuery.error instanceof ApiError && companyQuery.error.status === 404)) {
    return (
      <EmptyState mt="xl" icon={<IconMapQuestion aria-hidden="true" />}>
        <EmptyState.Title order={1}>Profil tvrtke nije dostupan.</EmptyState.Title>
        <Button component={Link} to="/">
          Pretraži plovila
        </Button>
      </EmptyState>
    )
  }

  // A bookmarked page may no longer exist after vessels are deactivated.
  if (page > 1 && vesselsQuery.error instanceof ApiError && vesselsQuery.error.status === 404) {
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    return <Navigate to={{ search: next.toString() }} replace state={state} />
  }

  if (companyQuery.isPending) return companyQuery.isPaused ? <PausedLoad /> : <PageLoader />
  if (!companyQuery.data)
    return (
      <Container {...profileLayout}>
        <Stack>
          <Title order={1}>Profil tvrtke</Title>
          <LoadError
            message="Profil tvrtke se nije učitao."
            retry={companyQuery.refetch}
            pending={companyQuery.isFetching}
          />
        </Stack>
      </Container>
    )

  const company = companyQuery.data
  const checkingDates = Boolean(activePeriod.start_date && vesselsQuery.fetchStatus !== 'idle')
  const vesselsData =
    checkingDates || (activePeriod.start_date && vesselsQuery.isError)
      ? undefined
      : vesselsQuery.data
  const totalPages = vesselsData ? Math.ceil(vesselsData.count / PAGE_SIZE) : 0
  const isLongName = company.name.length > 80

  const compareParams = new URLSearchParams(originSearch)
  compareParams.set('company', String(company.id))
  compareParams.delete('page')
  compareParams.delete('start_date')
  compareParams.delete('end_date')
  if (activePeriod.start_date && activePeriod.end_date) {
    compareParams.set('start_date', activePeriod.start_date)
    compareParams.set('end_date', activePeriod.end_date)
  }
  const hasTravelCriteria = Boolean(activePeriod.start_date && activePeriod.end_date)

  return (
    <Container {...profileLayout} style={{ overflowWrap: 'anywhere' }}>
      <Stack gap="xl" className={styles.profile}>
        <Stack gap="xs" align="start">
          {fromVessel ? (
            <Anchor
              component={Link}
              to={{ pathname: fromVessel.pathname, search: fromVessel.search }}
              state={{
                ...(originSearch ? { originSearch } : {}),
                ...(fromVessel.reservationDraft
                  ? { reservationDraft: fromVessel.reservationDraft }
                  : {}),
              }}
              mih={44}
              py="xs"
            >
              <Group component="span" gap={4} wrap="nowrap">
                <IconChevronLeft size={17} aria-hidden />
                Natrag na {fromVessel.name}
              </Group>
            </Anchor>
          ) : (
            <Anchor component={Link} to={{ pathname: '/', search: originSearch }} mih={44} py="xs">
              <Group component="span" gap={4} wrap="nowrap">
                <IconChevronLeft size={17} aria-hidden />
                {originSearch ? 'Natrag na rezultate' : 'Natrag na pretragu'}
              </Group>
            </Anchor>
          )}
          <div className={styles.headingBlock}>
            <Title
              order={1}
              className={isLongName && !nameExpanded ? styles.clampedTitle : undefined}
            >
              {company.name}
            </Title>
            {isLongName && (
              <Button
                variant="subtle"
                size="sm"
                px={0}
                mih={44}
                className={styles.nameToggle}
                onClick={() => setNameExpanded((current) => !current)}
              >
                {nameExpanded ? 'Skrij dio naziva' : 'Prikaži puni naziv'}
              </Button>
            )}
            {vesselsData && (
              <Text c="dimmed" size="sm" mt={4} aria-live="polite">
                {resultSummary(vesselsData.count)} u ponudi
                {activePeriod.start_date && activePeriod.end_date
                  ? ` za termin ${formatDateRange(activePeriod.start_date, activePeriod.end_date)}`
                  : ''}
              </Text>
            )}
          </div>
        </Stack>

        <Stack gap="sm">
          <Title order={2}>Osnovni podaci</Title>
          <Paper component="dl" withBorder radius="md" p="md" className={styles.details}>
            <div>
              <dt>
                <IconMapPin aria-hidden size={20} />
                Ured tvrtke
              </dt>
              <dd>{company.address}</dd>
            </div>
            <div>
              <dt>
                <IconMail aria-hidden size={20} />
                E-pošta
              </dt>
              <dd>
                <Anchor href={`mailto:${company.email}`}>{company.email}</Anchor>
              </dd>
            </div>
            <div>
              <dt>
                <IconPhone aria-hidden size={20} />
                Telefon
              </dt>
              <dd>
                <Anchor href={phoneHref(company.phone)}>{company.phone}</Anchor>
              </dd>
            </div>
          </Paper>
          <Text size="sm" c="dimmed">
            Mjesto preuzimanja ovisi o matičnoj luci pojedinog plovila.
          </Text>
        </Stack>

        {companyQuery.error && (
          <LoadError
            message="Profil tvrtke se nije učitao."
            retry={companyQuery.refetch}
            pending={companyQuery.isFetching}
          />
        )}

        <Stack component="section" aria-labelledby="company-vessels">
          <Group justify="space-between" gap="xs" wrap="wrap">
            <Title
              order={2}
              id="company-vessels"
              className={styles.fleetHeading}
              ref={headingRef}
              tabIndex={-1}
            >
              Plovila tvrtke
            </Title>
            {vesselsData && (
              <Text c="dimmed" size="sm">
                {resultSummary(vesselsData.count)}
              </Text>
            )}
          </Group>

          {vesselsData && vesselsData.count > 0 && (
            <Anchor
              component={Link}
              to={{ pathname: '/', search: compareParams.toString() }}
              w="fit-content"
              maw="100%"
              onClick={() => window.scrollTo({ top: 0 })}
            >
              {hasTravelCriteria
                ? 'Usporedi u istom terminu'
                : 'Prikaži plovila ove tvrtke u pretrazi'}{' '}
              <span aria-hidden="true">›</span>
            </Anchor>
          )}

          {(vesselsQuery.isPending || checkingDates) && vesselsQuery.isPaused ? (
            <PausedLoad />
          ) : vesselsQuery.isPending || checkingDates ? (
            <VesselListSkeleton count={3} />
          ) : !vesselsData ? (
            <LoadError
              message="Popis plovila se nije učitao."
              retry={vesselsQuery.refetch}
              pending={vesselsQuery.isFetching}
            />
          ) : (
            <>
              {vesselsQuery.error && (
                <LoadError
                  message="Popis plovila se nije učitao."
                  retry={vesselsQuery.refetch}
                  pending={vesselsQuery.isFetching}
                />
              )}
              {vesselsData.count === 0 ? (
                <Stack gap="sm" align="start">
                  <Text c="dimmed">
                    {hasTravelCriteria
                      ? 'Za odabrani termin nema dostupnih plovila.'
                      : 'Tvrtka trenutačno nema plovila u ponudi.'}
                  </Text>
                  {hasTravelCriteria && (
                    <Anchor component={Link} to={`/tvrtke/${company.id}`} state={state}>
                      Prikaži sva plovila tvrtke
                    </Anchor>
                  )}
                  <Button component={Link} to="/" variant="light" mih={44}>
                    Pretraži sva plovila
                  </Button>
                </Stack>
              ) : (
                <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
                  {vesselsData.results.map((vessel, index) => (
                    <VesselCard
                      key={vessel.id}
                      vessel={vessel}
                      companyPage={page}
                      originSearch={originSearch || undefined}
                      lazy={index >= 3}
                    />
                  ))}
                </SimpleGrid>
              )}
              {totalPages > 1 && (
                <Pagination
                  role="navigation"
                  aria-label="Stranice plovila tvrtke"
                  total={totalPages}
                  value={page}
                  onChange={(next) => {
                    const updated = new URLSearchParams(searchParams)
                    if (next === 1) updated.delete('page')
                    else updated.set('page', String(next))
                    setSearchParams(updated, { state })
                    headingRef.current?.focus({ preventScroll: true })
                    headingRef.current?.scrollIntoView({ block: 'start' })
                  }}
                />
              )}
            </>
          )}
        </Stack>
      </Stack>
    </Container>
  )
}

export default CompanyPage
