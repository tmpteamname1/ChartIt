import {
  Anchor,
  Box,
  Button,
  Container,
  Divider,
  EmptyState,
  Group,
  Pagination,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  Title,
} from '@mantine/core'
import { IconAlertTriangle, IconMapQuestion } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { catalogKeys, getCompany, getVessels, PAGE_SIZE } from '../../api/catalog'
import { ApiError } from '../../api/client'
import PageLoader from '../../components/PageLoader'
import { VesselCard } from '../../components/VesselCard'
import styles from './CompanyPage.module.css'

const pluralRules = new Intl.PluralRules('hr-HR')

const paginationLabels = {
  first: 'Prva stranica',
  previous: 'Prethodna stranica',
  next: 'Sljedeća stranica',
  last: 'Zadnja stranica',
}

function LoadError({
  onRetry,
  retrying,
  titleOrder,
}: {
  onRetry: () => void
  retrying: boolean
  titleOrder: 1 | 3
}) {
  return (
    <EmptyState
      role="alert"
      mt={titleOrder === 1 ? 'xl' : undefined}
      icon={<IconAlertTriangle aria-hidden="true" />}
    >
      <EmptyState.Title order={titleOrder}>Podatke nije moguće učitati.</EmptyState.Title>
      <EmptyState.Description>Pokušajte ponovno kasnije.</EmptyState.Description>
      <Button onClick={onRetry} loading={retrying}>
        Pokušaj ponovno
      </Button>
    </EmptyState>
  )
}

function VesselsSkeleton() {
  return (
    <Stack gap="sm" role="status" aria-live="polite">
      <Text c="dimmed" size="sm">
        Učitavanje rezultata…
      </Text>
      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} aria-hidden="true">
        {Array.from({ length: 3 }, (_, index) => (
          <Paper key={index} p="sm" radius="md" withBorder>
            <Skeleton height={150} />
            <Skeleton height={18} mt="md" width="65%" />
            <Skeleton height={14} mt="sm" />
            <Skeleton height={14} mt="xs" width="45%" />
          </Paper>
        ))}
      </SimpleGrid>
    </Stack>
  )
}

function CompanyVessels({ companyId }: { companyId: number }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const requestedPage = Number(searchParams.get('page'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1
  const filters = { company: companyId, page }
  const { data, error, isPending, isFetching, refetch } = useQuery({
    queryKey: catalogKeys.vessels(filters),
    queryFn: ({ signal }) => getVessels(filters, signal),
    retry: false,
  })

  // A bookmarked page may no longer exist after vessels are deactivated.
  if (page > 1 && error instanceof ApiError && error.status === 404) {
    return <Navigate to="." replace />
  }

  const totalPages = data ? Math.ceil(data.count / PAGE_SIZE) : 0

  return (
    <Stack component="section" aria-labelledby="company-vessels">
      <Group justify="space-between">
        <Title order={2} id="company-vessels" ref={headingRef} tabIndex={-1}>
          Plovila tvrtke
        </Title>
        <Text c="dimmed" size="sm" aria-live="polite">
          {data
            ? `${data.count} ${pluralRules.select(data.count) === 'one' ? 'plovilo' : 'plovila'}`
            : null}
        </Text>
      </Group>
      {isPending ? (
        <VesselsSkeleton />
      ) : !data ? (
        <LoadError onRetry={() => refetch()} retrying={isFetching} titleOrder={3} />
      ) : (
        <>
          {data.count === 0 ? (
            <Text c="dimmed">Tvrtka trenutačno nema plovila u ponudi.</Text>
          ) : (
            <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
              {data.results.map((vessel) => (
                <VesselCard key={vessel.id} vessel={vessel} showCompany={false} />
              ))}
            </SimpleGrid>
          )}
          {totalPages > 1 && (
            <Box component="nav" aria-label="Stranice plovila tvrtke" mx="auto">
              <Pagination
                total={totalPages}
                value={page}
                onChange={(next) => {
                  setSearchParams(next === 1 ? {} : { page: String(next) })
                  headingRef.current?.focus({ preventScroll: true })
                  headingRef.current?.scrollIntoView({ block: 'start' })
                }}
                getControlProps={(control) => ({ 'aria-label': paginationLabels[control] })}
                siblings={0}
              />
            </Box>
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

  useEffect(() => {
    window.scrollTo({ top: 0 })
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
  if (!company) return <LoadError onRetry={() => refetch()} retrying={isFetching} titleOrder={1} />

  function goBack() {
    // React Router starts at index zero for a direct visit, even with external history.
    if (window.history.state?.idx > 0) void navigate(-1)
    else void navigate('/', { replace: true })
  }

  return (
    <Container size="xl" maw={1180} py="xl" style={{ overflowWrap: 'anywhere' }}>
      <Stack gap="xl">
        <Stack gap="xs" align="start">
          <Anchor component="button" type="button" onClick={goBack}>
            <span aria-hidden="true">‹</span> Natrag
          </Anchor>
          <Title order={1}>{company.name}</Title>
        </Stack>
        <Stack gap="sm">
          <Title order={2}>Osnovni podaci</Title>
          <Box component="dl" className={styles.details}>
            <Text component="dt" c="dimmed">
              Adresa
            </Text>
            <Text component="dd" m={0}>
              {company.address}
            </Text>
            <Text component="dt" c="dimmed">
              E-pošta
            </Text>
            <Text component="dd" m={0}>
              {company.email}
            </Text>
            <Text component="dt" c="dimmed">
              Telefon
            </Text>
            <Text component="dd" m={0}>
              {company.phone}
            </Text>
          </Box>
        </Stack>
        <Divider />
        <CompanyVessels companyId={company.id} />
        <Anchor
          component={Link}
          to={`/?company=${company.id}`}
          w="fit-content"
          onClick={() => window.scrollTo({ top: 0 })}
        >
          Prikaži plovila ove tvrtke u pretrazi <span aria-hidden="true">›</span>
        </Anchor>
      </Stack>
    </Container>
  )
}

export default CompanyPage
