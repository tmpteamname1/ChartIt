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
  IconMapQuestion,
  IconMapPin,
  IconMail,
  IconPhone,
  IconChevronLeft,
} from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useLayoutEffect, useRef } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { catalogKeys, getCompany, getVessels, PAGE_SIZE } from '../../api/catalog'
import { restoreVesselPosition } from '../../utils/vesselSearch'
import { ApiError } from '../../api/client'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import { VesselListSkeleton } from '../../components/VesselListSkeleton'
import { VesselCard } from '../../components/VesselCard'
import styles from './CompanyPage.module.css'

const profileLayout = { size: 'xl', maw: 1180, px: 0, py: { base: 0, sm: 'md' } } as const

const pluralRules = new Intl.PluralRules('hr-HR')

function CompanyVessels({ companyId }: { companyId: number }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const { key, state } = useLocation()
  const position = window.history.state?.resultPosition ?? state?.resultPosition
  const restored = useRef<string | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const requestedPage = Number(searchParams.get('page'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const filters = { company: companyId, page }
  const { data, error, isPending, fetchStatus, isFetching, refetch } = useQuery({
    queryKey: catalogKeys.vessels(filters),
    queryFn: ({ signal }) => getVessels(filters, signal),
    retry: false,
  })

  useLayoutEffect(() => {
    if (!position || restored.current === key || isPending || fetchStatus !== 'idle') return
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
  }, [key, position, isPending, fetchStatus])

  // A bookmarked page may no longer exist after vessels are deactivated.
  if (page > 1 && error instanceof ApiError && error.status === 404) {
    return <Navigate to="." replace />
  }

  const totalPages = data ? Math.ceil(data.count / PAGE_SIZE) : 0

  return (
    <Stack component="section" aria-labelledby="company-vessels">
      <Group justify="space-between">
        <Title
          order={2}
          id="company-vessels"
          className={styles.fleetHeading}
          ref={headingRef}
          tabIndex={-1}
        >
          Plovila tvrtke
        </Title>
        <Text c="dimmed" size="sm" aria-live="polite">
          {data
            ? `${data.count} ${pluralRules.select(data.count) === 'one' ? 'plovilo' : 'plovila'}`
            : null}
        </Text>
      </Group>
      <Anchor
        component={Link}
        to={`/?company=${companyId}`}
        w="fit-content"
        maw="100%"
        onClick={() => window.scrollTo({ top: 0 })}
      >
        Prikaži plovila ove tvrtke u pretrazi <span aria-hidden="true">›</span>
      </Anchor>
      {isPending && fetchStatus === 'paused' ? (
        <PausedLoad />
      ) : isPending ? (
        <VesselListSkeleton count={3} />
      ) : !data ? (
        <LoadError message="Popis plovila se nije učitao." retry={refetch} pending={isFetching} />
      ) : (
        <>
          {error && (
            <LoadError
              message="Popis plovila se nije učitao."
              retry={refetch}
              pending={isFetching}
            />
          )}
          {data.count === 0 ? (
            <Text c="dimmed">Tvrtka trenutačno nema plovila u ponudi.</Text>
          ) : (
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
              {data.results.map((vessel, index) => (
                <VesselCard key={vessel.id} vessel={vessel} companyPage={page} lazy={index >= 3} />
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
                setSearchParams(next === 1 ? {} : { page: String(next) })
                headingRef.current?.focus({ preventScroll: true })
                headingRef.current?.scrollIntoView({ block: 'start' })
              }}
            />
          )}
        </>
      )}
    </Stack>
  )
}

function CompanyPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const companyId = Number(id)
  const validId = /^\d+$/.test(id ?? '') && Number.isSafeInteger(companyId) && companyId > 0
  const {
    data: company,
    error,
    isPending,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: catalogKeys.company(companyId),
    queryFn: ({ signal }) => getCompany(companyId, signal),
    enabled: validId,
    retry: false,
  })

  useLayoutEffect(() => {
    const entry = window.history.state
    if (!entry?.resultPosition && !entry?.usr?.resultPosition) window.scrollTo({ top: 0 })
  }, [companyId])

  if (!validId || (error instanceof ApiError && error.status === 404)) {
    return (
      <EmptyState mt="xl" icon={<IconMapQuestion aria-hidden="true" />}>
        <EmptyState.Title order={1}>Traženi podaci nisu dostupni.</EmptyState.Title>
        <Button component={Link} to="/">
          Na početnu
        </Button>
      </EmptyState>
    )
  }
  if (isPending) return <PageLoader />
  if (!company)
    return (
      <Container {...profileLayout}>
        <Stack>
          <Title order={1}>Profil tvrtke</Title>
          <LoadError message="Profil tvrtke se nije učitao." retry={refetch} pending={isFetching} />
        </Stack>
      </Container>
    )

  function goBack() {
    // React Router starts at index zero for a direct visit, even with external history.
    if (window.history.state?.idx > 0) void navigate(-1)
    else void navigate('/', { replace: true })
  }

  return (
    <Container {...profileLayout} style={{ overflowWrap: 'anywhere' }}>
      <Stack gap="xl" className={styles.profile}>
        <Stack gap="xs" align="start">
          <Anchor component="button" type="button" mih={44} onClick={goBack}>
            <Group component="span" gap={4}>
              <IconChevronLeft size={17} aria-hidden />
              Natrag
            </Group>
          </Anchor>
          <Title order={1}>{company.name}</Title>
        </Stack>
        <Stack gap="sm">
          <Title order={2}>Osnovni podaci</Title>
          <Paper component="dl" withBorder radius="md" p="md" className={styles.details}>
            <div>
              <dt>
                <IconMapPin aria-hidden size={20} />
                Adresa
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
        </Stack>
        {error && (
          <LoadError message="Profil tvrtke se nije učitao." retry={refetch} pending={isFetching} />
        )}
        <CompanyVessels companyId={company.id} />
      </Stack>
    </Container>
  )
}

export default CompanyPage
