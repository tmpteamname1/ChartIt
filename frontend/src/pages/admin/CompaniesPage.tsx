import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Group,
  Pagination,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import {
  IconBuilding,
  IconChevronRight,
  IconCircleCheck,
  IconCircleMinus,
  IconPlus,
} from '@tabler/icons-react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'
import { PAGE_SIZE } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  getPlatformCompanies,
  platformKeys,
  type PlatformCompany,
  type PlatformCompanyFilters,
} from '../../api/platform'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import styles from './CompaniesPage.module.css'

const STATUS_OPTIONS = [
  { value: '', label: 'Sve' },
  { value: 'true', label: 'Aktivne' },
  { value: 'false', label: 'Neaktivne' },
]

function parsePage(raw: string | null): number {
  const num = Number(raw)
  return Number.isSafeInteger(num) && num > 0 ? num : 1
}

function ownerName(company: PlatformCompany): string | null {
  if (!company.owner) return null
  const name = [company.owner.first_name, company.owner.last_name].join(' ').trim()
  return name || company.owner.email
}

function StatusBadge({ active }: { active: boolean }) {
  const Icon = active ? IconCircleCheck : IconCircleMinus
  return (
    <Badge
      variant="light"
      color={active ? 'green' : 'gray'}
      className={active ? styles.active : styles.inactive}
      leftSection={<Icon size={15} aria-hidden />}
      size="lg"
      tt="none"
      miw="max-content"
    >
      {active ? 'Aktivna' : 'Neaktivna'}
    </Badge>
  )
}

function CompaniesPage() {
  const [params, setParams] = useSearchParams()
  const searchInputRef = useRef<HTMLInputElement>(null)

  const rawSearch = params.get('search') ?? ''
  const trimmedSearch = rawSearch.trim()
  const rawStatus = params.get('is_active')
  const statusParam = rawStatus === 'true' || rawStatus === 'false' ? rawStatus : ''
  const page = parsePage(params.get('page'))

  const withoutOwner = params.get('without_owner') === 'true'
  const filters: PlatformCompanyFilters = {}
  if (withoutOwner) filters.without_owner = true
  if (trimmedSearch) filters.search = trimmedSearch
  if (statusParam === 'true') filters.is_active = true
  else if (statusParam === 'false') filters.is_active = false
  if (page > 1) filters.page = page

  const hasFilters = Boolean(trimmedSearch || statusParam || withoutOwner)

  const query = useQuery({
    queryKey: platformKeys.companies(filters),
    queryFn: ({ signal }) => getPlatformCompanies(filters, signal),
    placeholderData: keepPreviousData,
    retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500),
  })

  function updateParams(
    next: { without_owner?: boolean; search?: string; is_active?: string; page?: number },
    replace = false,
  ) {
    setParams(
      (prev) => {
        const updated = new URLSearchParams()
        const search = next.search ?? prev.get('search')
        const status = next.is_active ?? prev.get('is_active')
        if (next.without_owner ?? prev.get('without_owner') === 'true')
          updated.set('without_owner', 'true')
        if (search) updated.set('search', search)
        if (status === 'true' || status === 'false') updated.set('is_active', status)
        if (next.page && next.page > 1) updated.set('page', String(next.page))
        return updated
      },
      // A second filter change can arrive before a deferred navigation renders.
      { replace, flushSync: true },
    )
  }

  function clearFilters() {
    setParams({}, { flushSync: true })
  }

  if (page > 1 && query.error instanceof ApiError && query.error.status === 404) {
    const fallback = new URLSearchParams()
    if (withoutOwner) fallback.set('without_owner', 'true')
    if (trimmedSearch) fallback.set('search', trimmedSearch)
    if (statusParam) fallback.set('is_active', statusParam)
    const search = fallback.toString()
    return (
      <Navigate
        to={search ? `/administracija/tvrtke?${search}` : '/administracija/tvrtke'}
        replace
      />
    )
  }

  const isAuthError = query.error instanceof ApiError && [401, 403].includes(query.error.status)

  const newCompanyLink = (
    <Button
      component={Link}
      to="/administracija/tvrtke/nova"
      leftSection={<IconPlus size={18} aria-hidden />}
    >
      Nova tvrtka
    </Button>
  )

  const companies = query.data?.results ?? []
  const totalPages = query.data ? Math.ceil(query.data.count / PAGE_SIZE) : 0

  let content
  if (isAuthError) {
    const status = (query.error as ApiError).status
    content = (
      <LoadError
        message={status === 403 ? 'Nemate pristup popisu tvrtki.' : undefined}
        pending={query.isFetching}
        retry={() => void query.refetch()}
      />
    )
  } else if (!query.data) {
    if (query.isPaused) {
      content = <PausedLoad />
    } else if (query.isError) {
      content = <LoadError pending={query.isFetching} retry={() => void query.refetch()} />
    } else {
      content = <PageLoader />
    }
  } else {
    const refreshBanner = query.isPaused ? (
      <PausedLoad previousResults={query.isPlaceholderData} />
    ) : query.isError ? (
      <LoadError
        message="Podatke nije moguće osvježiti. Prikazani su posljednji učitani podaci."
        pending={query.isFetching}
        retry={() => void query.refetch()}
      />
    ) : null

    content = (
      <>
        {refreshBanner}
        {companies.length === 0 ? (
          hasFilters ? (
            <EmptyState
              icon={<IconBuilding aria-hidden />}
              title="Nema tvrtki za odabrane kriterije"
              description="Promijenite pretragu ili filtar statusa."
            >
              <Button type="button" variant="light" onClick={clearFilters}>
                Ukloni filtre
              </Button>
            </EmptyState>
          ) : (
            <EmptyState
              icon={<IconBuilding aria-hidden />}
              title="Još nema tvrtki"
              description="Dodajte prvu charter tvrtku u sustav."
            >
              {newCompanyLink}
            </EmptyState>
          )
        ) : (
          <>
            <Card p={0} visibleFrom="md">
              <Table aria-label="Tvrtke" highlightOnHover highlightOnHoverColor="blue.0">
                <Table.Thead bg="blue.0">
                  <Table.Tr>
                    <Table.Th>Naziv</Table.Th>
                    <Table.Th>OIB</Table.Th>
                    <Table.Th>Vlasnik</Table.Th>
                    <Table.Th w="10rem">Status</Table.Th>
                    <Table.Th w="8.5rem">Radnje</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {companies.map((company) => {
                    const owner = ownerName(company)
                    return (
                      <Table.Tr key={company.id}>
                        <Table.Td className={styles.wrap} fw={600}>
                          {company.name}
                        </Table.Td>
                        <Table.Td className={styles.oib} c="gray.7">
                          {company.oib}
                        </Table.Td>
                        <Table.Td className={styles.wrap} c={owner ? undefined : 'dimmed'}>
                          {owner ?? (
                            <Text component="span" fw={700} c="orange.9">
                              Nema vlasnika
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <StatusBadge active={company.is_active} />
                        </Table.Td>
                        <Table.Td>
                          <Button
                            component={Link}
                            to={`/administracija/tvrtke/${company.id}`}
                            size="sm"
                            variant="light"
                            rightSection={<IconChevronRight size={16} aria-hidden />}
                          >
                            Uredi
                          </Button>
                        </Table.Td>
                      </Table.Tr>
                    )
                  })}
                </Table.Tbody>
              </Table>
            </Card>
            <SimpleGrid hiddenFrom="md" cols={{ base: 1, sm: 2 }}>
              {companies.map((company) => {
                const owner = ownerName(company)
                return (
                  <Card
                    component="article"
                    key={company.id}
                    aria-label={company.name}
                    className={styles.wrap}
                  >
                    <Stack gap="xs" h="100%">
                      <Group justify="space-between" align="flex-start" gap="xs" wrap="nowrap">
                        <Text fw={600} className={styles.wrap}>
                          {company.name}
                        </Text>
                        <StatusBadge active={company.is_active} />
                      </Group>
                      <Text size="sm" c="gray.7" className={styles.oib}>
                        OIB: {company.oib}
                      </Text>
                      <Text size="sm" c={owner ? 'gray.7' : 'dimmed'} mb="auto">
                        {owner ? 'Vlasnik: ' : ''}
                        {owner ?? (
                          <Text component="span" fw={700} c="orange.9">
                            Nema vlasnika
                          </Text>
                        )}
                      </Text>
                      <Group justify="flex-end">
                        <Button
                          component={Link}
                          to={`/administracija/tvrtke/${company.id}`}
                          size="sm"
                          variant="light"
                          rightSection={<IconChevronRight size={16} aria-hidden />}
                        >
                          Uredi
                        </Button>
                      </Group>
                    </Stack>
                  </Card>
                )
              })}
            </SimpleGrid>
          </>
        )}
        <Pagination
          role="navigation"
          aria-label="Stranice tvrtki"
          total={totalPages}
          value={page}
          hideWithOnePage
          onChange={(nextPage) => {
            updateParams({ page: nextPage })
            window.scrollTo({ top: 0 })
          }}
        />
      </>
    )
  }

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center" wrap="wrap" gap="sm">
        <Title order={1}>Tvrtke</Title>
        {newCompanyLink}
      </Group>
      <Card>
        <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
          <TextInput
            ref={searchInputRef}
            label="Pretraga"
            placeholder="Naziv ili OIB"
            value={rawSearch}
            rightSectionPointerEvents="auto"
            onChange={(event) => updateParams({ search: event.currentTarget.value, page: 1 }, true)}
            rightSection={
              rawSearch ? (
                <Button
                  type="button"
                  variant="subtle"
                  color="gray"
                  size="xs"
                  px="xs"
                  mih={36}
                  aria-label="Poništi pretragu"
                  onClick={(event) => {
                    updateParams({ search: '', page: 1 }, true)
                    if (event.detail === 0) searchInputRef.current?.focus()
                  }}
                >
                  ×
                </Button>
              ) : undefined
            }
          />
          <Select
            label="Status"
            data={STATUS_OPTIONS}
            value={statusParam}
            allowDeselect={false}
            onChange={(value) => updateParams({ is_active: value ?? '', page: 1 })}
          />
          <Checkbox
            mt={{ base: 0, sm: 'xl' }}
            label="Bez vlasnika"
            checked={withoutOwner}
            onChange={(event) => updateParams({ without_owner: event.currentTarget.checked })}
          />
        </SimpleGrid>
      </Card>
      {content}
    </Stack>
  )
}

export default CompaniesPage
