import {
  Badge,
  Box,
  Button,
  Card,
  Divider,
  EmptyState,
  Group,
  Pagination,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core'
import { IconCircleCheck, IconCircleMinus, IconPlus, IconSailboat } from '@tabler/icons-react'
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query'
import { Link, Navigate, useSearchParams } from 'react-router'
import { PAGE_SIZE, type Paginated } from '../../api/catalog'
import { ApiError } from '../../api/client'
import { companyKeys, getCompanyVessels, type CompanyVessel } from '../../api/company'
import { LoadError } from '../../components/LoadError'
import { PausedLoad } from '../../components/PageLoader'
import { VesselListSkeleton } from '../../components/VesselListSkeleton'
import { formatPrice } from '../../utils/format'
import styles from './Fleet.module.css'

// Names the table for screen readers after the visible list heading.
const LIST_HEADING_ID = 'fleet-list-heading'

// Owners and admins type these names, so a name without spaces must still wrap.
// Only names get it: on headers or prices it would split words and amounts when space is short.
const WRAP_ANYWHERE = { overflowWrap: 'anywhere' } as const

// The page lives in the URL (?page=2) so it survives a reload; anything else is the first page.
function pageFromSearch(searchParams: URLSearchParams): number {
  const page = Number(searchParams.get('page') ?? 1)
  return Number.isInteger(page) && page > 0 ? page : 1
}

function NewVesselButton() {
  return (
    <Button
      component={Link}
      to="/tvrtka/flota/novo"
      leftSection={<IconPlus size={18} aria-hidden />}
    >
      Novo plovilo
    </Button>
  )
}

function VesselStatus({ active }: { active: boolean }) {
  const Icon = active ? IconCircleCheck : IconCircleMinus
  return (
    <Badge
      variant="light"
      color={active ? 'green' : 'gray'}
      className={active ? styles.success : styles.inactive}
      leftSection={<Icon size={15} aria-hidden />}
      size="lg"
      tt="none"
      miw="max-content"
    >
      {active ? 'Aktivno' : 'Neaktivno'}
    </Badge>
  )
}

function VesselName({ vessel }: { vessel: CompanyVessel }) {
  return (
    <Box style={WRAP_ANYWHERE}>
      <Text fw={600}>{vessel.name}</Text>
      <Text size="sm" c="dimmed">
        {vessel.category.name}
      </Text>
    </Box>
  )
}

function VesselTable({ vessels }: { vessels: CompanyVessel[] }) {
  return (
    <Card visibleFrom="md" p={0}>
      <Table tabularNums aria-labelledby={LIST_HEADING_ID}>
        <Table.Thead bg="blue.0">
          <Table.Tr>
            <Table.Th>Plovilo</Table.Th>
            <Table.Th>Matična luka</Table.Th>
            <Table.Th ta="right">Broj osoba</Table.Th>
            <Table.Th ta="right">Cijena po danu</Table.Th>
            <Table.Th ta="center">Status</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {vessels.map((vessel) => (
            <Table.Tr key={vessel.id}>
              <Table.Td miw="8rem">
                <VesselName vessel={vessel} />
              </Table.Td>
              <Table.Td miw="6rem" style={WRAP_ANYWHERE}>
                {vessel.home_port.name}
              </Table.Td>
              <Table.Td ta="right">{vessel.max_people}</Table.Td>
              <Table.Td ta="right" fw={600} style={{ whiteSpace: 'nowrap' }}>
                {formatPrice(vessel.daily_price)}
              </Table.Td>
              <Table.Td ta="center">
                <VesselStatus active={vessel.is_active} />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Card>
  )
}

function VesselCards({ vessels }: { vessels: CompanyVessel[] }) {
  return (
    <SimpleGrid hiddenFrom="md" cols={{ base: 1, sm: 2 }}>
      {vessels.map((vessel) => (
        <Card key={vessel.id} component="article" aria-label={vessel.name}>
          <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
            <VesselName vessel={vessel} />
            <VesselStatus active={vessel.is_active} />
          </Group>
          <SimpleGrid cols={2} my="sm">
            <div>
              <Text size="xs" c="dimmed">
                Matična luka
              </Text>
              <Text size="sm" style={WRAP_ANYWHERE}>
                {vessel.home_port.name}
              </Text>
            </div>
            <div>
              <Text size="xs" c="dimmed">
                Broj osoba
              </Text>
              <Text size="sm">{vessel.max_people}</Text>
            </div>
          </SimpleGrid>
          <Divider mt="auto" />
          <Group justify="space-between" mt="sm" gap="xs">
            <Text size="sm" c="dimmed">
              Cijena po danu
            </Text>
            <Text fw={600}>{formatPrice(vessel.daily_price)}</Text>
          </Group>
        </Card>
      ))}
    </SimpleGrid>
  )
}

function VesselList({
  page,
  query,
  onPageChange,
}: {
  page: number
  query: UseQueryResult<Paginated<CompanyVessel>>
  onPageChange: (page: number) => void
}) {
  const { data, error, isPending, isPlaceholderData, refetch } = query

  if (query.isPaused && (!data || data.count === 0)) return <PausedLoad />
  // The cached empty list can be stale immediately after the first successful creation.
  if (isPending || (data?.count === 0 && !error && query.isFetching)) {
    return <VesselListSkeleton count={3} />
  }

  if (!data || (error && data.count === 0)) {
    // An edited or outdated link can point past the last page.
    if (error instanceof ApiError && error.status === 404 && page > 1) {
      return <Navigate to="." replace />
    }
    return (
      <LoadError message="Flotu nije moguće učitati." retry={refetch} pending={query.isFetching} />
    )
  }

  if (data.count === 0) {
    return (
      <EmptyState
        icon={<IconSailboat aria-hidden />}
        title="Još nemate plovila"
        description="Dodajte prvo plovilo svoje tvrtke."
      >
        <NewVesselButton />
      </EmptyState>
    )
  }

  return (
    <Stack>
      {query.isPaused && <PausedLoad previousResults={query.isPlaceholderData} />}
      {error && (
        <LoadError
          message="Flotu nije moguće osvježiti. Prikazani su posljednji učitani podaci."
          retry={refetch}
          pending={query.isFetching}
        />
      )}
      {isPlaceholderData && !query.isPaused && <Text role="status">Učitavanje stranice…</Text>}
      <Box aria-busy={isPlaceholderData}>
        <VesselTable vessels={data.results} />
        <VesselCards vessels={data.results} />
      </Box>
      <Pagination
        role="navigation"
        aria-label="Stranice flote"
        total={Math.ceil(data.count / PAGE_SIZE)}
        value={page}
        onChange={onPageChange}
        hideWithOnePage
      />
    </Stack>
  )
}

function FleetPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const page = pageFromSearch(searchParams)
  const query = useQuery({
    queryKey: companyKeys.vessels(page),
    queryFn: ({ signal }) => getCompanyVessels(page, signal),
    // The current page stays on screen while the next one loads.
    placeholderData: keepPreviousData,
    // A 4xx answer, such as a page past the end, would not change on retry.
    retry: (failureCount, err) =>
      failureCount < 3 && !(err instanceof ApiError && err.status < 500),
  })

  const changePage = (next: number) => {
    setSearchParams(next === 1 ? {} : { page: String(next) })
    window.scrollTo({ top: 0 })
  }

  return (
    <Stack>
      <Group justify="space-between" gap="xs">
        <Title order={1}>Flota</Title>
        {(query.data?.count !== 0 || query.isError || query.isFetching) && <NewVesselButton />}
      </Group>
      {query.data && query.data.count > 0 && (
        <Title order={2} size="h4" id={LIST_HEADING_ID}>
          Plovila vaše tvrtke ({query.data.count})
        </Title>
      )}
      <VesselList page={page} query={query} onPageChange={changePage} />
    </Stack>
  )
}

export default FleetPage
