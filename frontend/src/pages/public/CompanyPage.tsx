import {
  Anchor,
  Box,
  Button,
  Container,
  EmptyState,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core'
import { IconMapQuestion } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { catalogKeys, getCompany, getVessels, PAGE_SIZE } from '../../api/catalog'
import { ApiError } from '../../api/client'
import { LoadError } from '../../components/LoadError'
import PageLoader from '../../components/PageLoader'
import { VesselPagination } from '../../components/VesselPagination'
import { VesselListSkeleton } from '../../components/VesselListSkeleton'
import { VesselCard } from '../../components/VesselCard'
import styles from './CompanyPage.module.css'

const profileLayout = { size: 'xl', maw: 1180, px: 0, py: 'md' } as const

const pluralRules = new Intl.PluralRules('hr-HR')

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
      <Anchor
        component={Link}
        to={`/?company=${companyId}`}
        w="fit-content"
        maw="100%"
        onClick={() => window.scrollTo({ top: 0 })}
      >
        Prikaži plovila ove tvrtke u pretrazi <span aria-hidden="true">›</span>
      </Anchor>
      {isPending ? (
        <VesselListSkeleton count={3} />
      ) : !data ? (
        <LoadError retry={refetch} pending={isFetching} />
      ) : (
        <>
          {error && <LoadError retry={refetch} pending={isFetching} />}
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
            <Box component="nav" aria-label="Stranice plovila tvrtke" mx="auto">
              <VesselPagination
                total={totalPages}
                value={page}
                onChange={(next) => {
                  setSearchParams(next === 1 ? {} : { page: String(next) })
                  headingRef.current?.focus({ preventScroll: true })
                  headingRef.current?.scrollIntoView({ block: 'start' })
                }}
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
  if (!company)
    return (
      <Container {...profileLayout}>
        <Stack>
          <Title order={1}>Profil tvrtke</Title>
          <LoadError retry={refetch} pending={isFetching} />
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
      <Stack gap="xl">
        <Stack gap="xs" align="start">
          <Anchor component="button" type="button" mih={44} onClick={goBack}>
            <span aria-hidden="true">‹</span> Natrag
          </Anchor>
          <Title order={1}>{company.name}</Title>
        </Stack>
        <Stack gap="sm">
          <Title order={2}>Osnovni podaci</Title>
          <Paper component="dl" withBorder radius="md" p="md" className={styles.details}>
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
              <Anchor
                w="fit-content"
                maw="100%"
                display="flex"
                mih={44}
                style={{ alignItems: 'center' }}
                href={`mailto:${company.email}`}
              >
                {company.email}
              </Anchor>
            </Text>
            <Text component="dt" c="dimmed">
              Telefon
            </Text>
            <Text component="dd" m={0}>
              <Anchor
                w="fit-content"
                maw="100%"
                display="flex"
                mih={44}
                style={{ alignItems: 'center' }}
                href={`tel:${company.phone}`}
              >
                {company.phone}
              </Anchor>
            </Text>
          </Paper>
        </Stack>
        {error && <LoadError retry={refetch} pending={isFetching} />}
        <CompanyVessels companyId={company.id} />
      </Stack>
    </Container>
  )
}

export default CompanyPage
