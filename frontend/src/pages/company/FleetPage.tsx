import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Divider,
  EmptyState,
  Flex,
  Group,
  Loader,
  Modal,
  Pagination,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Anchor,
  Title,
} from '@mantine/core'
import { IconCircleCheck, IconCircleMinus, IconPlus, IconSailboat } from '@tabler/icons-react'
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router'
import { catalogKeys, PAGE_SIZE, type Paginated } from '../../api/catalog'
import { ApiError } from '../../api/client'
import { companyKeys, getCompanyVessels, updateVessel, type CompanyVessel } from '../../api/company'
import { reservationKeys } from '../../api/reservations'
import { LoadError } from '../../components/LoadError'
import { PausedLoad } from '../../components/PageLoader'
import { VesselListSkeleton } from '../../components/VesselListSkeleton'
import { formatPrice } from '../../utils/format'
import ForbiddenPage from '../errors/ForbiddenPage'
import styles from './Fleet.module.css'
import type { FleetNotice } from './FleetRoute'

// Names the table for screen readers after the visible list heading.
const LIST_HEADING_ID = 'fleet-list-heading'

// null marks a denied fleet until a new GET confirms access.
type FleetData = Paginated<CompanyVessel> | null

// Owners and admins type these names, so a name without spaces must still wrap.
// Only names get it: on headers or prices it would split words and amounts when space is short.
const WRAP_ANYWHERE = { overflowWrap: 'anywhere' } as const

function isUncertainOutcome(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500
}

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

function VesselStatus({ active, inTable = false }: { active: boolean; inTable?: boolean }) {
  const Icon = active ? IconCircleCheck : IconCircleMinus
  return (
    <Badge
      variant="light"
      color={active ? 'green' : 'gray'}
      className={active ? styles.success : styles.inactive}
      leftSection={<Icon size={15} aria-hidden />}
      size="lg"
      tt="none"
      miw={inTable ? undefined : 'max-content'}
    >
      {active ? 'U ponudi' : 'Izvan ponude'}
    </Badge>
  )
}

function VesselName({ vessel }: { vessel: CompanyVessel }) {
  return (
    <Box style={WRAP_ANYWHERE}>
      {vessel.is_active ? (
        <Anchor
          component={Link}
          to={`/plovila/${vessel.id}`}
          fw={600}
          underline="always"
          aria-label={`Pregled oglasa – ${vessel.name}`}
        >
          {vessel.name}
        </Anchor>
      ) : (
        <Text fw={600}>{vessel.name}</Text>
      )}
      <Text size="sm" c="dimmed">
        {vessel.category.name}
      </Text>
    </Box>
  )
}

interface RowActionsProps {
  vessel: CompanyVessel
  returnTo: string
  actionsDisabled: boolean
  activatingId: number | null
  onDeactivate: (vessel: CompanyVessel) => void
  onActivate: (vessel: CompanyVessel) => void
}

function VesselActions({
  vessel,
  returnTo,
  actionsDisabled,
  activatingId,
  onDeactivate,
  onActivate,
}: RowActionsProps) {
  const activatingThis = activatingId === vessel.id
  return (
    <>
      <Button
        component={Link}
        to={`/tvrtka/flota/${vessel.id}`}
        state={{ returnTo }}
        size="sm"
        variant="light"
      >
        Izmijeni
      </Button>
      <Button
        component={Link}
        to={`/tvrtka/flota/${vessel.id}/nedostupnost${returnTo.includes('?') ? returnTo.slice(returnTo.indexOf('?')) : ''}`}
        size="sm"
        variant="subtle"
      >
        Nedostupnost
      </Button>
      {vessel.is_active ? (
        <Button
          type="button"
          size="sm"
          variant="subtle"
          color="red.9"
          c="red.9"
          disabled={actionsDisabled}
          onClick={() => onDeactivate(vessel)}
        >
          Deaktiviraj
        </Button>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="subtle"
          disabled={actionsDisabled}
          leftSection={activatingThis && <Loader size="xs" color="currentColor" />}
          aria-busy={activatingThis}
          onClick={() => onActivate(vessel)}
        >
          {activatingThis ? 'Aktivacija…' : 'Aktiviraj'}
        </Button>
      )}
    </>
  )
}

interface ListViewProps {
  vessels: CompanyVessel[]
  returnTo: string
  actionsDisabled: boolean
  activatingId: number | null
  onDeactivate: (vessel: CompanyVessel) => void
  onActivate: (vessel: CompanyVessel) => void
}

function VesselTable({
  vessels,
  returnTo,
  actionsDisabled,
  activatingId,
  onDeactivate,
  onActivate,
}: ListViewProps) {
  return (
    <Card visibleFrom="md" p={0}>
      <Table
        className={styles.fleetTable}
        tabularNums
        horizontalSpacing="xs"
        aria-labelledby={LIST_HEADING_ID}
      >
        <Table.Thead bg="blue.0">
          <Table.Tr>
            <Table.Th>Plovilo</Table.Th>
            <Table.Th>Matična luka</Table.Th>
            <Table.Th ta="right">Kapacitet</Table.Th>
            <Table.Th ta="right">Cijena po danu</Table.Th>
            <Table.Th ta="center">Status</Table.Th>
            <Table.Th ta="right">Radnje</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {vessels.map((vessel) => (
            <Table.Tr key={vessel.id}>
              <Table.Td miw="5rem">
                <VesselName vessel={vessel} />
              </Table.Td>
              <Table.Td miw="4rem" style={WRAP_ANYWHERE}>
                {vessel.home_port.name}
              </Table.Td>
              <Table.Td ta="right">{vessel.max_people}</Table.Td>
              <Table.Td ta="right" fw={600} style={{ whiteSpace: 'nowrap' }}>
                {formatPrice(vessel.daily_price)}
              </Table.Td>
              <Table.Td ta="center">
                <VesselStatus active={vessel.is_active} inTable />
              </Table.Td>
              <Table.Td className={styles.actionCell}>
                <div className={styles.tableActions}>
                  <VesselActions
                    vessel={vessel}
                    returnTo={returnTo}
                    actionsDisabled={actionsDisabled}
                    activatingId={activatingId}
                    onDeactivate={onDeactivate}
                    onActivate={onActivate}
                  />
                </div>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Card>
  )
}

function VesselCards({
  vessels,
  returnTo,
  actionsDisabled,
  activatingId,
  onDeactivate,
  onActivate,
}: ListViewProps) {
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
                Kapacitet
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
          <Divider my="sm" />
          <div className={styles.cardActions}>
            <VesselActions
              vessel={vessel}
              returnTo={returnTo}
              actionsDisabled={actionsDisabled}
              activatingId={activatingId}
              onDeactivate={onDeactivate}
              onActivate={onActivate}
            />
          </div>
        </Card>
      ))}
    </SimpleGrid>
  )
}

function VesselList({
  page,
  search,
  query,
  onPageChange,
  returnTo,
  actionsDisabled,
  activatingId,
  onDeactivate,
  onActivate,
}: {
  page: number
  search: string
  query: UseQueryResult<FleetData>
  onPageChange: (page: number) => void
  returnTo: string
  actionsDisabled: boolean
  activatingId: number | null
  onDeactivate: (vessel: CompanyVessel) => void
  onActivate: (vessel: CompanyVessel) => void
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
      return <Navigate to={search ? '?' + new URLSearchParams({ search }) : '.'} replace />
    }
    return (
      <LoadError message="Flotu nije moguće učitati." retry={refetch} pending={query.isFetching} />
    )
  }

  if (data.count === 0 && search)
    return (
      <Text role="status">
        Nema plovila s tim nazivom. Promijenite pretragu ili odaberite sva plovila.
      </Text>
    )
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
        <VesselTable
          vessels={data.results}
          returnTo={returnTo}
          actionsDisabled={actionsDisabled}
          activatingId={activatingId}
          onDeactivate={onDeactivate}
          onActivate={onActivate}
        />
        <VesselCards
          vessels={data.results}
          returnTo={returnTo}
          actionsDisabled={actionsDisabled}
          activatingId={activatingId}
          onDeactivate={onDeactivate}
          onActivate={onActivate}
        />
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

function FleetPage({ onNotice }: { onNotice?: (notice: FleetNotice | null) => void }) {
  const { pathname, search } = useLocation()
  const returnTo = `${pathname}${search}`
  const [searchParams, setSearchParams] = useSearchParams()
  const page = pageFromSearch(searchParams)
  const term = searchParams.get('search')?.trim() ?? ''
  const queryClient = useQueryClient()
  const toggling = useRef(false)
  const errorSeqRef = useRef(0)
  const pageErrorRef = useRef<HTMLDivElement>(null)
  const modalErrorRef = useRef<HTMLDivElement>(null)
  const [deactivating, setDeactivating] = useState<CompanyVessel | null>(null)
  const [returnFocus, setReturnFocus] = useState(true)
  const [activatingId, setActivatingId] = useState<number | null>(null)
  const [modalError, setModalError] = useState<{ id: number; message: string } | null>(null)
  const [pageError, setPageError] = useState<{ id: number; message: string } | null>(null)

  const showPageError = (message: string) => setPageError({ id: ++errorSeqRef.current, message })
  const showModalError = (message: string) => setModalError({ id: ++errorSeqRef.current, message })

  const query = useQuery<FleetData>({
    queryKey: companyKeys.vessels(page, term),
    queryFn: ({ signal }) => getCompanyVessels(page, signal, term),
    // The current page stays on screen while the next one loads.
    placeholderData: keepPreviousData,
    // A 4xx answer, such as a page past the end, would not change on retry.
    retry: (failureCount, err) =>
      failureCount < 3 && !(err instanceof ApiError && err.status < 500),
  })

  const toggleMutation = useMutation({
    mutationFn: ({ vessel, active }: { vessel: CompanyVessel; active: boolean }) =>
      updateVessel(vessel.id, { is_active: active }),
    networkMode: 'always',
    retry: false,
    onSuccess: (updated, { active }) => {
      queryClient.setQueriesData<FleetData>({ queryKey: companyKeys.vesselLists() }, (current) =>
        current
          ? {
              ...current,
              results: current.results.map((item) => (item.id === updated.id ? updated : item)),
            }
          : current,
      )
      void queryClient.invalidateQueries({ queryKey: companyKeys.vesselLists() })
      void queryClient.invalidateQueries({ queryKey: companyKeys.vessel(updated.id) })
      void queryClient.invalidateQueries({ queryKey: catalogKeys.all })
      void queryClient.invalidateQueries({ queryKey: reservationKeys.companyVessels() })
      setReturnFocus(false)
      setDeactivating(null)
      setModalError(null)
      setPageError(null)
      onNotice?.({
        title: active ? 'Plovilo je aktivirano.' : 'Plovilo je deaktivirano.',
        body: updated.name,
      })
    },
    onError: (err, { vessel, active }) => {
      const notFound = err instanceof ApiError && err.status === 404
      if (notFound) {
        void queryClient.invalidateQueries({ queryKey: companyKeys.vesselLists() })
        void queryClient.invalidateQueries({ queryKey: companyKeys.vessel(vessel.id) })
        if (!active) {
          setReturnFocus(false)
          setDeactivating(null)
          setModalError(null)
        }
        showPageError('Plovilo više nije dostupno.')
        return
      }
      if (isUncertainOutcome(err)) {
        void queryClient.invalidateQueries({ queryKey: companyKeys.vesselLists() })
        void queryClient.invalidateQueries({ queryKey: companyKeys.vessel(vessel.id) })
        void queryClient.invalidateQueries({ queryKey: catalogKeys.all })
        void queryClient.invalidateQueries({ queryKey: reservationKeys.companyVessels() })
      }
      const message = active
        ? 'Plovilo nije moguće aktivirati. Pokušajte ponovno.'
        : 'Plovilo nije moguće deaktivirati. Pokušajte ponovno.'
      if (active) showPageError(message)
      else showModalError(message)
    },
    onSettled: () => {
      toggling.current = false
      setActivatingId(null)
    },
  })

  if (deactivating && !toggleMutation.isPending && !query.isPlaceholderData && query.data) {
    const refreshed = query.data.results.find((item) => item.id === deactivating.id)
    if (refreshed && !refreshed.is_active) {
      setReturnFocus(false)
      setDeactivating(null)
      setModalError(null)
    }
  }

  useEffect(() => {
    if (pageError) {
      pageErrorRef.current?.focus({ preventScroll: true })
      pageErrorRef.current?.scrollIntoView({ block: 'center' })
    }
  }, [pageError])

  useEffect(() => {
    if (modalError) {
      modalErrorRef.current?.focus({ preventScroll: true })
      modalErrorRef.current?.scrollIntoView({ block: 'center' })
    }
  }, [modalError])

  const changePage = (next: number) => {
    const params = new URLSearchParams(searchParams)
    if (next === 1) params.delete('page')
    else params.set('page', String(next))
    setSearchParams(params)
    window.scrollTo({ top: 0 })
  }

  const openDeactivate = (vessel: CompanyVessel) => {
    if (query.isPlaceholderData || toggling.current || toggleMutation.isPending) return
    setReturnFocus(true)
    setModalError(null)
    setPageError(null)
    setDeactivating(vessel)
  }

  const closeDeactivate = () => {
    if (toggling.current || toggleMutation.isPending) return
    setDeactivating(null)
    setModalError(null)
  }

  const confirmDeactivate = () => {
    if (!deactivating || toggling.current || toggleMutation.isPending) return
    setModalError(null)
    onNotice?.(null)
    if (!navigator.onLine) {
      showModalError(
        'Mrežna veza je prekinuta. Plovilo nije deaktivirano. Nakon povratka veze pokušajte ponovno.',
      )
      return
    }
    toggling.current = true
    toggleMutation.mutate({ vessel: deactivating, active: false })
  }

  const activateVessel = (vessel: CompanyVessel) => {
    if (query.isPlaceholderData || toggling.current || toggleMutation.isPending) return
    setPageError(null)
    onNotice?.(null)
    if (!navigator.onLine) {
      showPageError(
        'Mrežna veza je prekinuta. Plovilo nije aktivirano. Nakon povratka veze pokušajte ponovno.',
      )
      return
    }
    toggling.current = true
    setActivatingId(vessel.id)
    toggleMutation.mutate({ vessel, active: true })
  }

  const deactivatingPending = toggleMutation.isPending && activatingId === null
  const actionsDisabled = toggleMutation.isPending || query.isPlaceholderData

  // A late 403 from another panel page also invalidates the open confirmation.
  if (query.data === null) {
    if (deactivating) setDeactivating(null)
    if (modalError) setModalError(null)
    return <ForbiddenPage />
  }

  return (
    <Stack>
      <Group justify="space-between" gap="xs">
        <Title order={1}>Flota</Title>
        {(term || query.data?.count !== 0 || query.isError || query.isFetching) && (
          <NewVesselButton />
        )}
      </Group>
      <form
        key={term}
        role="search"
        onSubmit={(event) => {
          event.preventDefault()
          const search = String(new FormData(event.currentTarget).get('search') ?? '').trim()
          setSearchParams(search ? { search } : {})
        }}
      >
        <Group align="end" gap="xs">
          <TextInput
            name="search"
            label="Naziv plovila"
            defaultValue={term}
            style={{ flex: '1 1 12rem', minWidth: 0 }}
          />
          <Button type="submit" variant="light">
            Pretraži
          </Button>
          {term && (
            <Button variant="subtle" onClick={() => setSearchParams({})}>
              Sva plovila
            </Button>
          )}
        </Group>
      </form>
      {pageError && (
        <Alert
          ref={pageErrorRef}
          tabIndex={-1}
          color="red"
          role="alert"
          withCloseButton
          classNames={{ closeButton: styles.closeButton }}
          closeButtonLabel="Zatvori poruku"
          onClose={() => setPageError(null)}
        >
          {pageError.message}
        </Alert>
      )}
      {query.data && query.data.count > 0 && (
        <Title order={2} size="h4" id={LIST_HEADING_ID}>
          Plovila vaše tvrtke ({query.data.count})
        </Title>
      )}
      <VesselList
        page={page}
        search={term}
        query={query}
        onPageChange={changePage}
        returnTo={returnTo}
        actionsDisabled={actionsDisabled}
        activatingId={activatingId}
        onDeactivate={openDeactivate}
        onActivate={activateVessel}
      />
      <Modal
        opened={Boolean(deactivating)}
        onClose={closeDeactivate}
        title={
          deactivating ? `Deaktivirati plovilo ${deactivating.name}?` : 'Deaktivirati plovilo?'
        }
        returnFocus={returnFocus}
        closeOnEscape={!deactivatingPending}
        closeOnClickOutside={!deactivatingPending}
        withCloseButton={!deactivatingPending}
        closeButtonProps={{ 'aria-label': 'Zatvori dijalog', size: 44 }}
        classNames={{ title: styles.dialogTitle }}
      >
        <Stack gap="md" style={WRAP_ANYWHERE}>
          <Stack gap="xs">
            <Text>Plovilo se više neće nuditi u javnoj pretrazi.</Text>
            <Text>Postojeće rezervacije i povijest ostaju dostupne.</Text>
          </Stack>
          {modalError && (
            <Alert ref={modalErrorRef} tabIndex={-1} color="red" role="alert">
              {modalError.message}
            </Alert>
          )}
          <Flex direction={{ base: 'column', sm: 'row' }} justify="flex-end" gap="sm">
            <Button
              type="button"
              data-autofocus
              variant="default"
              disabled={deactivatingPending}
              onClick={closeDeactivate}
            >
              Odustani
            </Button>
            <Button
              type="button"
              color="red.9"
              disabled={deactivatingPending}
              leftSection={deactivatingPending && <Loader size="xs" color="currentColor" />}
              aria-busy={deactivatingPending}
              onClick={confirmDeactivate}
            >
              {deactivatingPending ? 'Deaktivacija…' : 'Deaktiviraj'}
            </Button>
          </Flex>
        </Stack>
      </Modal>
    </Stack>
  )
}

export default FleetPage
