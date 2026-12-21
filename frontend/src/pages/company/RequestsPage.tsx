import {
  Alert,
  Box,
  Button,
  Card,
  EmptyState,
  Flex,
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
import { useEffect, useRef, useState } from 'react'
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
const WRAP_ANYWHERE = { overflowWrap: 'anywhere' } as const
const PRICE_STYLE = { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } as const

function pageFromParams(searchParams: URLSearchParams) {
  const rawPage = searchParams.get('page') ?? ''
  return /^[1-9]\d*$/.test(rawPage) && Number.isSafeInteger(Number(rawPage)) ? Number(rawPage) : 1
}

function customerName(reservation: CompanyReservation) {
  return (
    `${reservation.customer.first_name} ${reservation.customer.last_name}`.trim() ||
    reservation.customer.email
  )
}

function isOfflineError(error: unknown) {
  return error instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine)
}

function CustomerText({ reservation }: { reservation: CompanyReservation }) {
  const name = customerName(reservation)
  return (
    <>
      <Text style={WRAP_ANYWHERE}>{name}</Text>
      {name !== reservation.customer.email && (
        <Text size="sm" c="dimmed" style={WRAP_ANYWHERE}>
          {reservation.customer.email}
        </Text>
      )}
    </>
  )
}

function ReservationDetails({ reservation }: { reservation: CompanyReservation }) {
  return (
    <Stack gap="md" style={WRAP_ANYWHERE}>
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
          <CustomerText reservation={reservation} />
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
              <Group
                key={service.id}
                justify="space-between"
                align="baseline"
                wrap="nowrap"
                gap="sm"
              >
                <Text style={WRAP_ANYWHERE}>{service.name}</Text>
                <Text style={PRICE_STYLE}>{formatPrice(service.price_at_booking)}</Text>
              </Group>
            ))}
          </Stack>
        ) : (
          <Text c="dimmed">Nisu odabrane dodatne usluge.</Text>
        )}
      </div>

      <Paper withBorder p="sm">
        <Group justify="space-between" wrap="nowrap" gap="sm">
          <Text fw={700}>Ukupno</Text>
          <Text fw={700} c="blue.9" style={PRICE_STYLE}>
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
        leftSection={<IconCheck size={16} aria-hidden />}
        onClick={onConfirm}
        loading={pending}
        disabled={busy}
      >
        Potvrdi
      </Button>
      <Button
        color="red.9"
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
    <Table.ScrollContainer minWidth={680} visibleFrom="md">
      <Table tabularNums aria-label="Zahtjevi za rezervaciju">
        <Table.Thead>
          <Table.Tr>
            <Table.Th style={{ whiteSpace: 'nowrap' }}>Broj zahtjeva</Table.Th>
            <Table.Th>Plovilo</Table.Th>
            <Table.Th>Korisnik</Table.Th>
            <Table.Th style={{ whiteSpace: 'nowrap' }}>Termin</Table.Th>
            <Table.Th aria-label="Radnje" />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {requests.map((request) => (
            <Table.Tr key={request.id}>
              <Table.Th scope="row" style={{ whiteSpace: 'nowrap' }}>
                #{request.id}
              </Table.Th>
              <Table.Td>
                <Box miw="6rem" style={WRAP_ANYWHERE}>
                  {request.vessel.name}
                </Box>
              </Table.Td>
              <Table.Td>
                <Box miw="6rem" style={WRAP_ANYWHERE}>
                  <CustomerText reservation={request} />
                </Box>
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
    </Table.ScrollContainer>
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
        <Card key={request.id} component="article" withBorder style={WRAP_ANYWHERE}>
          <Stack gap="sm">
            <Group justify="space-between" align="start" wrap="nowrap" gap="xs">
              <Text fw={700} size="lg" style={WRAP_ANYWHERE}>
                {request.vessel.name}
              </Text>
              <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
                Zahtjev #{request.id}
              </Text>
            </Group>
            <div>
              <CustomerText reservation={request} />
            </div>
            <Group gap="xs" wrap="nowrap">
              <IconCalendarEvent size={18} aria-hidden style={{ flexShrink: 0 }} />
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
  const [dialog, setDialog] = useState<{ kind: 'view' | 'reject'; id: number } | null>(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | null>(null)
  const [success, setSuccess] = useState<{
    kind: 'confirmed' | 'rejected'
    reservation: CompanyReservation
  } | null>(null)
  const [conflict, setConflict] = useState(false)
  const [actionError, setActionError] = useState(false)
  const feedbackRef = useRef<HTMLDivElement>(null)
  const page = pageFromParams(searchParams)
  const queryClient = useQueryClient()
  const requestsQuery = useQuery({
    queryKey: reservationKeys.companyList(REQUEST_FILTERS, page),
    queryFn: ({ signal }) =>
      getCompanyReservations(REQUEST_FILTERS, page, signal).catch((error: unknown) => {
        if (!(error instanceof ApiError && error.status === 403)) throw error
        // A later network failure must not bring back pages from before access was denied.
        queryClient.removeQueries({
          queryKey: reservationKeys.companyLists(REQUEST_FILTERS),
          type: 'inactive',
        })
        return null
      }),
    placeholderData: keepPreviousData,
    retry: false,
  })

  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [page])

  const isForbidden = requestsQuery.data === null && !requestsQuery.isError
  const showFatalError = isForbidden || (requestsQuery.isError && !requestsQuery.data)
  const requests = requestsQuery.data?.results ?? []
  const selected = dialog && requests.find((request) => request.id === dialog.id)
  const viewing = dialog?.kind === 'view' ? selected : null
  const rejecting = dialog?.kind === 'reject' ? selected : null

  // The request may disappear while the dialog is open, including after a lost POST response.
  if (dialog && !selected) {
    setDialog(null)
    setReason('')
    setReasonError(null)
  }
  if (requestsQuery.data === null && success) setSuccess(null)

  const feedbackKey = conflict
    ? 'conflict'
    : actionError && !rejecting
      ? 'error'
      : success
        ? `${success.kind}-${success.reservation.id}`
        : null

  useEffect(() => {
    if (feedbackKey) feedbackRef.current?.focus()
  }, [feedbackKey])

  function removeProcessedRequest(id: number) {
    // A GET started before the decision must not put the request back on a cached page.
    void queryClient.cancelQueries({ queryKey: reservationKeys.company() })
    const lists = { queryKey: reservationKeys.companyLists({ status: 'REQUESTED' }) }
    queryClient.setQueriesData<Paginated<CompanyReservation>>(lists, (current) => {
      if (!current?.results.some((request) => request.id === id)) return undefined
      return {
        ...current,
        count: Math.max(0, current.count - 1),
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
      vesselId: number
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
        setDialog(null)
        setReason('')
        setReasonError(null)
        invalidateBooking(queryClient, variables.vesselId)
        return
      }
      const fieldError =
        error instanceof ApiError && error.status === 400
          ? (error.errors?.reason?.[0] ?? null)
          : null
      if (fieldError) {
        setReasonError(fieldError)
        setActionError(false)
        return
      }
      setActionError(true)
      if (!(error instanceof ApiError && error.status === 400)) {
        invalidateBooking(queryClient, variables.vesselId)
      }
    },
  })

  function startReject(request: CompanyReservation) {
    action.reset()
    setReason('')
    setReasonError(null)
    setConflict(false)
    setActionError(false)
    setSuccess(null)
    setDialog({ kind: 'reject', id: request.id })
  }

  function startConfirm(request: CompanyReservation) {
    if (action.isPending || queryClient.isMutating({ mutationKey }) > 0) return
    action.reset()
    setConflict(false)
    setActionError(false)
    setSuccess(null)
    action.mutate(
      { id: request.id, vesselId: request.vessel.id, kind: 'confirmed', reason: '' },
      {
        onSuccess: (reservation, variables) => {
          setSuccess({ kind: variables.kind, reservation })
          setConflict(false)
          setActionError(false)
          setDialog(null)
          setReason('')
          setReasonError(null)
        },
      },
    )
  }

  function submitReject() {
    if (!rejecting || !reason.trim()) return
    if (action.isPending || queryClient.isMutating({ mutationKey }) > 0) return
    setActionError(false)
    setReasonError(null)
    action.mutate(
      { id: rejecting.id, vesselId: rejecting.vessel.id, kind: 'rejected', reason: reason.trim() },
      {
        onSuccess: (reservation, variables) => {
          setSuccess({ kind: variables.kind, reservation })
          setConflict(false)
          setActionError(false)
          setDialog(null)
          setReason('')
          setReasonError(null)
        },
      },
    )
  }

  function closeReject() {
    if (decisionPending) return
    action.reset()
    setDialog(null)
    setActionError(false)
    setReasonError(null)
  }

  if (requestsQuery.error instanceof ApiError && requestsQuery.error.status === 404 && page > 1) {
    return <Navigate to="/tvrtka/zahtjevi" replace />
  }

  const count = requestsQuery.data?.count ?? 0
  // Keep the way back until the server confirms the last page is gone (404).
  const pageCount = Math.max(page, Math.ceil(count / PAGE_SIZE))
  const busy = decisionPending || requestsQuery.isFetching || requestsQuery.isError
  const pendingId = action.isPending ? action.variables?.id : undefined

  const pagination = !isForbidden && pageCount > 1 && (
    <Pagination
      role="navigation"
      aria-label="Stranice zahtjeva za rezervaciju"
      layout="responsive"
      formatLabel={({ page, totalPages }) => `${page} / ${totalPages}`}
      size="xl"
      total={pageCount}
      value={page}
      onChange={(nextPage) => setSearchParams(nextPage === 1 ? {} : { page: String(nextPage) })}
      getItemProps={(pageNumber) => ({ 'aria-label': `Stranica ${pageNumber}` })}
    />
  )

  return (
    <Stack gap="lg">
      <Title order={1}>Zahtjevi za rezervaciju</Title>
      <Text c="dimmed" size="sm">
        Poredano prema početku najma, od najranijeg termina.
      </Text>

      {feedbackKey && !isForbidden && (
        <div ref={feedbackRef} tabIndex={-1} style={{ scrollMarginTop: 76 }}>
          {conflict && (
            <Alert color="orange" icon={<IconAlertTriangle aria-hidden />} role="alert">
              {CONFLICT_MESSAGE}
            </Alert>
          )}
          {actionError && !rejecting && (
            <Alert color="red" role="alert">
              {isOfflineError(action.error)
                ? 'Mrežna veza je prekinuta. Nakon povratka veze provjerite je li zahtjev još na popisu.'
                : 'Nije moguće potvrditi je li odluka spremljena. Provjerite popis zahtjeva prije ponovnog slanja.'}
            </Alert>
          )}
          {success?.kind === 'confirmed' && (
            <Alert
              color="teal"
              icon={<IconCheck aria-hidden />}
              role="status"
              title="Zahtjev je potvrđen"
            >
              <Stack gap="xs">
                <Text style={WRAP_ANYWHERE}>
                  #{success.reservation.id} · {success.reservation.vessel.name} ·{' '}
                  {formatDateRange(success.reservation.start_date, success.reservation.end_date)}
                </Text>
                <Text>Korisnik će dobiti obavijest e-poštom.</Text>
                <Button
                  component={Link}
                  to="/tvrtka/raspored"
                  variant="light"
                  color="teal.9"
                  style={{ alignSelf: 'flex-start' }}
                >
                  Otvori raspored
                </Button>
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
                <Text style={WRAP_ANYWHERE}>
                  #{success.reservation.id} · {success.reservation.vessel.name} ·{' '}
                  {formatDateRange(success.reservation.start_date, success.reservation.end_date)}
                </Text>
                <Text>Termin je ponovno slobodan, a korisnik će dobiti obavijest e-poštom.</Text>
              </Stack>
            </Alert>
          )}
        </div>
      )}

      {requestsQuery.isPending ? (
        <PageLoader />
      ) : showFatalError ? (
        <Stack>
          {isForbidden ? (
            <Alert color="red" role="alert">
              Nemate pristup. Ova stranica nije dostupna vašoj ulozi.
            </Alert>
          ) : (
            <LoadError retry={requestsQuery.refetch} pending={requestsQuery.isFetching} />
          )}
          {pagination}
        </Stack>
      ) : (
        <Stack>
          {requestsQuery.isError && (
            <LoadError
              retry={requestsQuery.refetch}
              pending={requestsQuery.isFetching}
              message="Osvježavanje nije uspjelo. Popis možda nije ažuran."
            />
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
                  onView={(request) => setDialog({ kind: 'view', id: request.id })}
                  onConfirm={startConfirm}
                  onReject={startReject}
                />
                <RequestCards
                  requests={requests}
                  pendingId={pendingId}
                  busy={busy}
                  onView={(request) => setDialog({ kind: 'view', id: request.id })}
                  onConfirm={startConfirm}
                  onReject={startReject}
                />
              </div>
            </>
          )}
          {pagination}
          {requests.length > 0 && (
            <Text size="sm" c="dimmed">
              Nakon potvrde ili odbijanja korisnik prima obavijest e-poštom.
            </Text>
          )}
        </Stack>
      )}

      <Modal
        opened={!!viewing}
        onClose={() => setDialog(null)}
        title={viewing ? `Pregled zahtjeva #${viewing.id}` : 'Pregled zahtjeva'}
        centered
        size="lg"
      >
        {viewing && (
          <Stack gap="md">
            <ReservationDetails reservation={viewing} />
            <Flex gap="sm" direction={{ base: 'column', sm: 'row' }} justify="end">
              <Button variant="default" onClick={() => setDialog(null)}>
                Zatvori
              </Button>
              <Button
                color="red.9"
                variant="light"
                onClick={() => startReject(viewing)}
                disabled={busy}
              >
                Odbij
              </Button>
              <Button
                onClick={() => {
                  setDialog(null)
                  startConfirm(viewing)
                }}
                disabled={busy}
              >
                Potvrdi
              </Button>
            </Flex>
          </Stack>
        )}
      </Modal>

      <Modal
        opened={!!rejecting}
        onClose={closeReject}
        title={
          rejecting
            ? `Odbiti zahtjev korisnika ${customerName(rejecting)}?`
            : 'Odbiti zahtjev za rezervaciju?'
        }
        centered
        closeOnEscape={!decisionPending}
        closeOnClickOutside={!decisionPending}
        withCloseButton={!decisionPending}
      >
        {rejecting && (
          <Stack gap="md" style={WRAP_ANYWHERE}>
            <div>
              <Text fw={600}>
                #{rejecting.id} · {rejecting.vessel.name}
              </Text>
              <Text>{formatDateRange(rejecting.start_date, rejecting.end_date)}</Text>
            </div>
            <Textarea
              label="Razlog odbijanja"
              description="Termin će se osloboditi. Korisnik će primiti obavijest."
              placeholder="Upišite razlog"
              value={reason}
              onChange={(event) => {
                setReason(event.currentTarget.value)
                setReasonError(null)
              }}
              error={reasonError}
              required
              minRows={3}
              maxRows={6}
              disabled={decisionPending}
            />
            {requestsQuery.isError && (
              <LoadError
                retry={requestsQuery.refetch}
                pending={requestsQuery.isFetching}
                message="Osvježavanje nije uspjelo. Prije slanja ponovno učitajte popis zahtjeva."
              />
            )}
            {!requestsQuery.isError && actionError && !reasonError && (
              <Alert color="red" role="alert">
                {isOfflineError(action.error)
                  ? 'Mrežna veza je prekinuta. Razlog je sačuvan. Nakon povratka veze provjerite je li zahtjev još dostupan.'
                  : 'Nije moguće potvrditi je li odluka spremljena. Provjerite popis zahtjeva prije ponovnog slanja.'}
              </Alert>
            )}
            <Flex gap="sm" direction={{ base: 'column', sm: 'row' }} justify="end">
              <Button
                data-autofocus
                variant="default"
                onClick={closeReject}
                disabled={decisionPending}
              >
                Odustani
              </Button>
              <Button
                color="red.9"
                onClick={submitReject}
                disabled={!reason.trim() || busy}
                loading={decisionPending}
              >
                Odbij zahtjev
              </Button>
            </Flex>
          </Stack>
        )}
      </Modal>
    </Stack>
  )
}
