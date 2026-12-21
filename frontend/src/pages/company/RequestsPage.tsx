import {
  Alert,
  Anchor,
  Button,
  Card,
  EmptyState,
  Group,
  Loader,
  Modal,
  Pagination,
  Paper,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  Title,
} from '@mantine/core'
import {
  IconAlertTriangle,
  IconCalendarEvent,
  IconCheck,
  IconEye,
  IconX,
} from '@tabler/icons-react'
import {
  keepPreviousData,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'
import { useAuth } from '../../auth/AuthContext'
import { PAGE_SIZE, type Paginated } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  confirmReservation,
  getCompanyReservations,
  invalidateBooking,
  rejectReservation,
  reservationKeys,
  type CompanyReservation,
} from '../../api/reservations'
import { LoadError } from '../../components/LoadError'
import PageLoader from '../../components/PageLoader'
import { formatDateRange, formatPrice } from '../../utils/format'

const REQUEST_FILTERS = { status: 'REQUESTED', ordering: 'start_date' } as const
const CONFLICT_MESSAGE = 'Zahtjev više nije dostupan. Drugi djelatnik već ga je obradio.'

function pageFromParams(searchParams: URLSearchParams) {
  const rawPage = searchParams.get('page') ?? ''
  return /^[1-9]\d*$/.test(rawPage) && Number.isSafeInteger(Number(rawPage)) ? Number(rawPage) : 1
}

function customerName(reservation: CompanyReservation) {
  return `${reservation.customer.first_name} ${reservation.customer.last_name}`.trim()
}

function ReservationDetails({ reservation }: { reservation: CompanyReservation }) {
  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <div>
          <Text size="sm" c="dimmed">
            Plovilo
          </Text>
          <Text fw={600}>{reservation.vessel.name}</Text>
        </div>
        <div>
          <Text size="sm" c="dimmed">
            Luka polaska
          </Text>
          <Text>{reservation.pickup_port.name}</Text>
        </div>
        <div>
          <Text size="sm" c="dimmed">
            Termin
          </Text>
          <Text>{formatDateRange(reservation.start_date, reservation.end_date)}</Text>
        </div>
        <div>
          <Text size="sm" c="dimmed">
            Korisnik
          </Text>
          <Text>{customerName(reservation)}</Text>
          <Text size="sm" c="dimmed">
            {reservation.customer.email}
          </Text>
        </div>
        <div>
          <Text size="sm" c="dimmed">
            Broj osoba
          </Text>
          <Text>{reservation.number_of_people}</Text>
        </div>
      </SimpleGrid>

      <div>
        <Text fw={600} mb="xs">
          Dodatne usluge
        </Text>
        {reservation.services.length ? (
          <Stack gap={4}>
            {reservation.services.map((service) => (
              <Group key={service.id} justify="space-between" gap="sm">
                <Text>{service.name}</Text>
                <Text>{formatPrice(service.price_at_booking)}</Text>
              </Group>
            ))}
          </Stack>
        ) : (
          <Text c="dimmed">Nisu odabrane dodatne usluge.</Text>
        )}
      </div>

      <Paper withBorder p="sm">
        <Group justify="space-between">
          <Text fw={700}>Ukupno</Text>
          <Text fw={700} c="blue.9">
            {formatPrice(reservation.total_price)}
          </Text>
        </Group>
      </Paper>
    </Stack>
  )
}

function RequestActions({
  busy,
  pending,
  onView,
  onConfirm,
  onReject,
}: {
  busy: boolean
  pending: boolean
  onView: () => void
  onConfirm: () => void
  onReject: () => void
}) {
  return (
    <Group gap="xs" wrap="wrap">
      <Button
        variant="default"
        leftSection={<IconEye size={16} aria-hidden />}
        onClick={onView}
        disabled={busy}
      >
        Pregled
      </Button>
      <Button
        color="teal"
        leftSection={<IconCheck size={16} aria-hidden />}
        onClick={onConfirm}
        loading={pending}
        disabled={busy}
      >
        Potvrdi
      </Button>
      <Button
        color="red"
        variant="light"
        leftSection={<IconX size={16} aria-hidden />}
        onClick={onReject}
        disabled={busy}
      >
        Odbij
      </Button>
    </Group>
  )
}

type RequestListProps = {
  requests: CompanyReservation[]
  pendingId: number | undefined
  busy: boolean
  onView: (request: CompanyReservation) => void
  onConfirm: (request: CompanyReservation) => void
  onReject: (request: CompanyReservation) => void
}

function RequestsTable({
  requests,
  pendingId,
  busy,
  onView,
  onConfirm,
  onReject,
}: RequestListProps) {
  return (
    <Table visibleFrom="md" tabularNums aria-label="Zahtjevi za rezervaciju">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>Broj zahtjeva</Table.Th>
          <Table.Th>Plovilo</Table.Th>
          <Table.Th>Korisnik</Table.Th>
          <Table.Th>Termin</Table.Th>
          <Table.Th aria-label="Radnje" />
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {requests.map((request) => (
          <Table.Tr key={request.id}>
            <Table.Th scope="row">#{request.id}</Table.Th>
            <Table.Td>{request.vessel.name}</Table.Td>
            <Table.Td>
              <Text>{customerName(request)}</Text>
              <Text size="sm" c="dimmed">
                {request.customer.email}
              </Text>
            </Table.Td>
            <Table.Td style={{ whiteSpace: 'nowrap' }}>
              {formatDateRange(request.start_date, request.end_date)}
            </Table.Td>
            <Table.Td>
              <RequestActions
                busy={busy}
                pending={pendingId === request.id}
                onView={() => onView(request)}
                onConfirm={() => onConfirm(request)}
                onReject={() => onReject(request)}
              />
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  )
}

function RequestCards({
  requests,
  pendingId,
  busy,
  onView,
  onConfirm,
  onReject,
}: RequestListProps) {
  return (
    <SimpleGrid hiddenFrom="md" cols={{ base: 1, sm: 2 }}>
      {requests.map((request) => (
        <Card key={request.id} withBorder>
          <Stack gap="sm">
            <Group justify="space-between" align="start">
              <Text fw={700} size="lg">
                {request.vessel.name}
              </Text>
              <Text size="sm" c="dimmed">
                Zahtjev #{request.id}
              </Text>
            </Group>
            <div>
              <Text>{customerName(request)}</Text>
              <Text size="sm" c="dimmed">
                {request.customer.email}
              </Text>
            </div>
            <Group gap="xs" wrap="nowrap">
              <IconCalendarEvent size={18} aria-hidden />
              <Text>{formatDateRange(request.start_date, request.end_date)}</Text>
            </Group>
            <RequestActions
              busy={busy}
              pending={pendingId === request.id}
              onView={() => onView(request)}
              onConfirm={() => onConfirm(request)}
              onReject={() => onReject(request)}
            />
          </Stack>
        </Card>
      ))}
    </SimpleGrid>
  )
}

export default function RequestsPage() {
  const { user } = useAuth()
  return user && <RequestsPageContent key={user.id} userId={user.id} />
}

function RequestsPageContent({ userId }: { userId: number }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const [viewing, setViewing] = useState<CompanyReservation | null>(null)
  const [rejecting, setRejecting] = useState<CompanyReservation | null>(null)
  const [reason, setReason] = useState('')
  const [success, setSuccess] = useState<{
    kind: 'confirmed' | 'rejected'
    reservation: CompanyReservation
  } | null>(null)
  const [conflict, setConflict] = useState(false)
  const [actionError, setActionError] = useState(false)
  const page = pageFromParams(searchParams)
  const queryClient = useQueryClient()
  const requestsQuery = useQuery({
    queryKey: reservationKeys.companyList(REQUEST_FILTERS, page),
    queryFn: ({ signal }) => getCompanyReservations(REQUEST_FILTERS, page, signal),
    placeholderData: keepPreviousData,
    retry: false,
  })

  function removeProcessedRequest(id: number) {
    // A GET started before the decision must not put the request back on a cached page.
    const lists = { queryKey: reservationKeys.companyLists({ status: 'REQUESTED' }) }
    void queryClient.cancelQueries(lists)
    queryClient.setQueriesData<Paginated<CompanyReservation>>(lists, (current) => {
      if (!current?.results.some((request) => request.id === id)) return undefined
      return {
        ...current,
        count: current.count - 1,
        results: current.results.filter((request) => request.id !== id),
      }
    })
  }

  const mutationKey = reservationKeys.requestDecision(userId)
  const decisionPending = useIsMutating({ mutationKey }) > 0
  const action = useMutation({
    mutationKey,
    gcTime: 0,
    mutationFn: async ({
      id,
      kind,
      reason,
    }: {
      id: number
      kind: 'confirmed' | 'rejected'
      reason: string
    }) => (kind === 'confirmed' ? confirmReservation(id) : rejectReservation(id, reason)),
    networkMode: 'always',
    retry: false,
    onSuccess: (reservation, variables) => {
      removeProcessedRequest(variables.id)
      invalidateBooking(queryClient, reservation.vessel.id)
    },
    onError: (error, variables) => {
      if (error instanceof ApiError && error.code === 'invalid_status_transition') {
        removeProcessedRequest(variables.id)
        setConflict(true)
        setRejecting(null)
        void queryClient.invalidateQueries({ queryKey: reservationKeys.company() })
      } else {
        setActionError(true)
      }
    },
  })

  function startReject(request: CompanyReservation) {
    action.reset()
    setReason('')
    setConflict(false)
    setActionError(false)
    setSuccess(null)
    setRejecting(request)
  }

  function startConfirm(request: CompanyReservation) {
    action.reset()
    setConflict(false)
    setActionError(false)
    setSuccess(null)
    action.mutate(
      { id: request.id, kind: 'confirmed', reason: '' },
      {
        onSuccess: (reservation, variables) => {
          setSuccess({ kind: variables.kind, reservation })
          setConflict(false)
          setActionError(false)
          setRejecting(null)
          setReason('')
        },
      },
    )
  }

  function closeReject() {
    if (action.isPending) return
    setRejecting(null)
    setActionError(false)
  }

  if (requestsQuery.error instanceof ApiError && requestsQuery.error.status === 404 && page > 1) {
    return <Navigate to="/tvrtka/zahtjevi" replace />
  }

  const requests = requestsQuery.data?.results ?? []
  const count = requestsQuery.data?.count ?? 0
  // Keep the way back until the server confirms the last page is gone (404).
  const pageCount = Math.max(page, Math.ceil(count / PAGE_SIZE))
  const busy = decisionPending || requestsQuery.isFetching
  const pendingId = action.isPending ? action.variables?.id : undefined

  return (
    <Stack gap="lg">
      <Title order={1}>Zahtjevi za rezervaciju</Title>
      <Text c="dimmed" size="sm">
        Poredano prema početku najma, od najranijeg termina.
      </Text>

      {conflict && (
        <Alert color="orange" icon={<IconAlertTriangle aria-hidden />} role="alert">
          {CONFLICT_MESSAGE}
        </Alert>
      )}
      {actionError && !rejecting && (
        <Alert color="red" role="alert">
          Radnju nije bilo moguće završiti. Pokušajte ponovno.
        </Alert>
      )}
      {success?.kind === 'confirmed' && (
        <Alert
          color="teal"
          icon={<IconCheck aria-hidden />}
          role="status"
          title="Zahtjev je potvrđen"
        >
          <Stack gap={4}>
            <Text>
              #{success.reservation.id} · {success.reservation.vessel.name} ·{' '}
              {formatDateRange(success.reservation.start_date, success.reservation.end_date)}
            </Text>
            <Text>Korisnik će dobiti obavijest e-poštom.</Text>
            <Anchor component={Link} to="/tvrtka/raspored">
              Otvori raspored
            </Anchor>
          </Stack>
        </Alert>
      )}
      {success?.kind === 'rejected' && (
        <Alert
          color="teal"
          icon={<IconCheck aria-hidden />}
          role="status"
          title="Zahtjev je odbijen"
        >
          <Stack gap={4}>
            <Text>
              #{success.reservation.id} · {success.reservation.vessel.name} ·{' '}
              {formatDateRange(success.reservation.start_date, success.reservation.end_date)}
            </Text>
            <Text>Termin je ponovno slobodan, a korisnik će dobiti obavijest e-poštom.</Text>
          </Stack>
        </Alert>
      )}

      {requestsQuery.isPending ? (
        <PageLoader />
      ) : requestsQuery.isError && !requestsQuery.data ? (
        <LoadError retry={requestsQuery.refetch} pending={requestsQuery.isFetching} />
      ) : (
        <Stack>
          {requestsQuery.isError && requestsQuery.data && (
            <Alert color="orange" role="status">
              Osvježavanje nije uspjelo. Popis možda nije ažuran.
              <Button
                variant="subtle"
                size="compact-sm"
                onClick={() => requestsQuery.refetch()}
                loading={requestsQuery.isFetching}
              >
                Pokušaj ponovno
              </Button>
            </Alert>
          )}
          {count === 0 && (
            <EmptyState
              icon={<IconCalendarEvent />}
              title="Nema novih zahtjeva za rezervaciju"
              description="Novi zahtjevi vaših korisnika pojavit će se ovdje."
            />
          )}
          {requests.length > 0 && (
            <>
              {requestsQuery.isFetching && requestsQuery.isPlaceholderData && (
                <Group gap="xs" c="dimmed" role="status">
                  <Loader size="xs" />
                  <Text size="sm">Učitavanje zahtjeva...</Text>
                </Group>
              )}
              <div aria-busy={requestsQuery.isPlaceholderData}>
                <RequestsTable
                  requests={requests}
                  pendingId={pendingId}
                  busy={busy}
                  onView={setViewing}
                  onConfirm={startConfirm}
                  onReject={startReject}
                />
                <RequestCards
                  requests={requests}
                  pendingId={pendingId}
                  busy={busy}
                  onView={setViewing}
                  onConfirm={startConfirm}
                  onReject={startReject}
                />
              </div>
            </>
          )}
          {pageCount > 1 && (
            <Pagination
              role="navigation"
              aria-label="Stranice zahtjeva za rezervaciju"
              layout="responsive"
              formatLabel={({ page, totalPages }) => `${page} / ${totalPages}`}
              size="xl"
              total={pageCount}
              value={page}
              onChange={(nextPage) => {
                setSearchParams(nextPage === 1 ? {} : { page: String(nextPage) })
                window.scrollTo({ top: 0 })
              }}
              getItemProps={(pageNumber) => ({ 'aria-label': `Stranica ${pageNumber}` })}
            />
          )}
          {requests.length > 0 && (
            <Text size="sm" c="dimmed">
              Nakon potvrde ili odbijanja korisnik prima obavijest e-poštom.
            </Text>
          )}
        </Stack>
      )}

      <Modal
        opened={viewing !== null}
        onClose={() => setViewing(null)}
        title={viewing ? `Pregled zahtjeva #${viewing.id}` : 'Pregled zahtjeva'}
        centered
        size="lg"
      >
        {viewing && (
          <Stack gap="md">
            <ReservationDetails reservation={viewing} />
            <Group justify="end" gap="sm">
              <Button
                variant="default"
                onClick={() => setViewing(null)}
                disabled={action.isPending}
              >
                Zatvori
              </Button>
              <Button
                color="red"
                variant="light"
                onClick={() => {
                  const request = viewing
                  setViewing(null)
                  startReject(request)
                }}
                disabled={action.isPending}
              >
                Odbij
              </Button>
              <Button
                color="teal"
                onClick={() => {
                  const request = viewing
                  setViewing(null)
                  startConfirm(request)
                }}
                disabled={action.isPending}
              >
                Potvrdi
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <Modal
        opened={rejecting !== null}
        onClose={closeReject}
        title={
          rejecting
            ? `Odbiti zahtjev korisnika ${customerName(rejecting)}?`
            : 'Odbiti zahtjev za rezervaciju?'
        }
        centered
        closeOnEscape={!action.isPending}
        closeOnClickOutside={!action.isPending}
        withCloseButton={!action.isPending}
      >
        {rejecting && (
          <Stack gap="md">
            <div>
              <Text fw={600}>{rejecting.vessel.name}</Text>
              <Text>{formatDateRange(rejecting.start_date, rejecting.end_date)}</Text>
            </div>
            <Textarea
              label="Razlog odbijanja"
              description="Termin će se osloboditi. Korisnik će primiti obavijest."
              placeholder="Upišite razlog"
              value={reason}
              onChange={(event) => setReason(event.currentTarget.value)}
              required
              minRows={3}
              maxRows={6}
              disabled={action.isPending}
            />
            {actionError && (
              <Alert color="red" role="alert">
                {action.error instanceof TypeError ||
                (typeof navigator !== 'undefined' && !navigator.onLine)
                  ? 'Mrežna veza je prekinuta. Zahtjev nije obrađen. Razlog je sačuvan; vratite vezu i pokušajte ponovno.'
                  : 'Zahtjev nije odbijen. Provjerite vezu i pokušajte ponovno.'}
              </Alert>
            )}
            <Group justify="end" gap="sm">
              <Button
                data-autofocus
                variant="default"
                onClick={closeReject}
                disabled={action.isPending}
              >
                Odustani
              </Button>
              <Button
                color="red"
                onClick={() => {
                  if (reason.trim()) {
                    action.mutate(
                      { id: rejecting.id, kind: 'rejected', reason: reason.trim() },
                      {
                        onSuccess: (reservation, variables) => {
                          setSuccess({ kind: variables.kind, reservation })
                          setConflict(false)
                          setActionError(false)
                          setRejecting(null)
                          setReason('')
                        },
                      },
                    )
                  }
                }}
                disabled={!reason.trim()}
                loading={action.isPending}
              >
                Odbij zahtjev
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  )
}
