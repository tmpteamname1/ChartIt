import {
  Alert,
  Button,
  Card,
  Divider,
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
import { useFocusReturn } from '@mantine/hooks'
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
import { authKeys, type CurrentUser } from '../../api/auth'
import { ApiError } from '../../api/client'
import {
  confirmReservation,
  getCompanyReservation,
  getCompanyReservations,
  invalidateBooking,
  rejectReservation,
  removeCompanyReservations,
  reservationKeys,
  type CompanyReservation,
} from '../../api/reservations'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import { formatDateRange, formatPrice } from '../../utils/format'
import { rentalDays } from '../../utils/quote'
import styles from './RequestsPage.module.css'

const REQUEST_FILTERS = { status: 'REQUESTED', ordering: 'start_date' } as const
const CONFLICT_MESSAGE = 'Zahtjev više nije dostupan. Drugi djelatnik već ga je obradio.'
const WRAP_ANYWHERE = { overflowWrap: 'anywhere' } as const
const PRICE_STYLE = {
  whiteSpace: 'nowrap',
  fontVariantNumeric: 'tabular-nums',
  flexShrink: 0,
} as const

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
  // Both boundaries are ISO dates. The return day is not charged.
  const days = (Date.parse(reservation.end_date) - Date.parse(reservation.start_date)) / 86_400_000
  return (
    <Stack gap="sm" style={WRAP_ANYWHERE}>
      <Paper bg="blue.0" p="sm">
        <Text fw={700} size="lg">
          {reservation.vessel.name}
        </Text>
        <Text size="sm">{formatDateRange(reservation.start_date, reservation.end_date)}</Text>
      </Paper>
      <SimpleGrid cols={2} spacing="sm">
        <div>
          <Text size="sm" c="dimmed">
            Luka polaska
          </Text>
          <Text>{reservation.pickup_port.name}</Text>
        </div>
        <div>
          <Text size="sm" c="dimmed">
            Broj osoba
          </Text>
          <Text>{reservation.number_of_people}</Text>
        </div>
      </SimpleGrid>
      <div>
        <Text size="sm" c="dimmed">
          Korisnik
        </Text>
        <CustomerText reservation={reservation} />
      </div>
      <Divider />
      <Group justify="space-between" gap="xs">
        <Text fw={600}>Najam</Text>
        <Text>
          {rentalDays(days)} ×{' '}
          <span style={PRICE_STYLE}>{formatPrice(reservation.daily_price)}</span>
        </Text>
      </Group>
      {reservation.services.length ? (
        <Stack gap={4}>
          <Text fw={600}>Dodatne usluge</Text>
          {reservation.services.map((service) => (
            <Group key={service.id} justify="space-between" align="baseline" wrap="nowrap" gap="xs">
              <Text style={{ minWidth: 0 }}>{service.name}</Text>
              <Text style={PRICE_STYLE}>{formatPrice(service.price_at_booking)}</Text>
            </Group>
          ))}
        </Stack>
      ) : (
        <Text size="sm" c="dimmed">
          Nisu odabrane dodatne usluge.
        </Text>
      )}
      <Divider />
      <Group justify="space-between" gap="xs">
        <Text fw={700}>Ukupno</Text>
        <Text size="lg" fw={700} c="blue.9" style={PRICE_STYLE}>
          {formatPrice(reservation.total_price)}
        </Text>
      </Group>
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
    <div className={styles.actions}>
      <Button
        variant="default"
        leftSection={<IconEye size={16} aria-hidden />}
        onClick={onView}
        disabled={busy}
      >
        Pregled
      </Button>
      <Button
        color="red.9"
        variant="outline"
        leftSection={<IconX size={16} aria-hidden />}
        onClick={onReject}
        disabled={busy}
      >
        Odbij
      </Button>
      <Button
        leftSection={<IconCheck size={16} aria-hidden />}
        onClick={onConfirm}
        loading={pending}
        disabled={busy}
      >
        Potvrdi
      </Button>
    </div>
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
    <Card p={0} visibleFrom="md">
      <Table layout="fixed" tabularNums aria-label="Zahtjevi za rezervaciju">
        <Table.Thead bg="blue.0">
          <Table.Tr>
            <Table.Th>Plovilo i zahtjev</Table.Th>
            <Table.Th>Korisnik</Table.Th>
            <Table.Th w="12.5rem">Termin i ukupna cijena</Table.Th>
            <Table.Th className={styles.actionCell} ta="center">
              Radnje
            </Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {requests.map((request) => (
            <Table.Tr key={request.id}>
              <Table.Th scope="row" style={WRAP_ANYWHERE}>
                <Text fw={600}>{request.vessel.name}</Text>
                <Text size="sm" c="dimmed">
                  #{request.id}
                </Text>
              </Table.Th>
              <Table.Td>
                <CustomerText reservation={request} />
              </Table.Td>
              <Table.Td>
                <Text size="sm" style={{ textWrap: 'balance' }}>
                  {formatDateRange(request.start_date, request.end_date)}
                </Text>
                <Text fw={600} style={PRICE_STYLE}>
                  {formatPrice(request.total_price)}
                </Text>
              </Table.Td>
              <Table.Td className={styles.actionCell}>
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
    </Card>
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
        <Card
          key={request.id}
          component="article"
          aria-label={`Zahtjev #${request.id}`}
          style={WRAP_ANYWHERE}
        >
          <Stack gap="sm" h="100%">
            <Group justify="space-between" align="start" gap="xs">
              <Text fw={700} size="lg" style={WRAP_ANYWHERE}>
                {request.vessel.name}
              </Text>
              <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>
                Zahtjev #{request.id}
              </Text>
            </Group>
            <Group gap="xs" wrap="nowrap" c="blue.9">
              <IconCalendarEvent size={18} aria-hidden style={{ flexShrink: 0 }} />
              <Text size="sm">{formatDateRange(request.start_date, request.end_date)}</Text>
            </Group>
            <div>
              <CustomerText reservation={request} />
            </div>
            <Divider mt="auto" />
            <Group justify="space-between" gap="xs">
              <Text size="sm" c="dimmed">
                Ukupno
              </Text>
              <Text fw={700} style={PRICE_STYLE}>
                {formatPrice(request.total_price)}
              </Text>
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
  const [params] = useSearchParams()
  return (
    user && (
      <RequestsPageContent key={`${user.id}-${params.get('request') ?? ''}`} userId={user.id} />
    )
  )
}

function RequestsPageContent({ userId }: { userId: number }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const rawId = searchParams.get('request') ?? ''
  const requestId =
    /^[1-9]\d*$/.test(rawId) && Number.isSafeInteger(Number(rawId)) ? Number(rawId) : null
  // Select the link only once. If a different dialog is opened while the request
  // is loading, its response must not change the employee's selection.
  const [dialog, setDialog] = useState<{ kind: 'view' | 'reject'; id: number } | null>(
    requestId ? { kind: 'view', id: requestId } : null,
  )
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState<string | null>(null)
  const [success, setSuccess] = useState<{
    kind: 'confirmed' | 'rejected'
    reservation: CompanyReservation
  } | null>(null)
  const [conflict, setConflict] = useState(false)
  const [actionError, setActionError] = useState(false)
  const feedbackRef = useRef<HTMLDivElement>(null)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const rejectErrorRef = useRef<HTMLDivElement>(null)
  const page = pageFromParams(searchParams)
  const queryClient = useQueryClient()
  const linkedKey = [...reservationKeys.company(), 'linked-request', requestId] as const
  const listKey = reservationKeys.companyList(REQUEST_FILTERS, page)
  // The list and the link load in parallel. On denial cancel the other read as well,
  // so a late success or a failed refresh cannot bring back the guest's data.
  function denyAccess(otherKey: readonly unknown[]) {
    void queryClient.cancelQueries({ queryKey: otherKey })
    queryClient.setQueryData(otherKey, null)
    removeCompanyReservations(queryClient)
  }
  const linked = useQuery({
    queryKey: linkedKey,
    enabled: requestId !== null,
    queryFn: ({ signal }) =>
      getCompanyReservation(requestId!, signal).catch((error: unknown) => {
        if (signal.aborted) throw error
        if (error instanceof ApiError && error.status === 403) denyAccess(listKey)
        if (error instanceof ApiError && [403, 404].includes(error.status)) return null
        throw error
      }),
    retry: false,
    gcTime: 0,
  })
  const requestsQuery = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) =>
      getCompanyReservations(REQUEST_FILTERS, page, signal).catch((error: unknown) => {
        if (signal.aborted || !(error instanceof ApiError && error.status === 403)) throw error
        denyAccess(linkedKey)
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
  const target =
    linked.data?.status === 'REQUESTED' && requestsQuery.data !== null ? linked.data : null
  // Only the detail can authorize the linked decision. A cached list can still
  // contain that ID after another employee has processed it.
  const rows = requestsQuery.data?.results ?? []
  const requests = rows.filter(
    (row) => row.id !== requestId || (target && linked.isSuccess && !linked.isFetching),
  )
  const waitingForLink =
    dialog?.id === requestId && !showFatalError && (linked.isPending || requestsQuery.isPending)
  const selected =
    dialog && !waitingForLink && !showFatalError
      ? dialog.id === requestId
        ? target
        : requests.find((request) => request.id === dialog.id)
      : null
  const viewing = dialog?.kind === 'view' ? selected : null
  const rejecting = dialog?.kind === 'reject' ? selected : null

  // The preview and rejection form share the same trigger on the list.
  useFocusReturn({ opened: !!selected })

  // The request may disappear while the dialog is open, including after a lost POST response.
  if (dialog && !waitingForLink && !selected) {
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
    if (id === requestId) queryClient.setQueryData(linkedKey, null)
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
  const rejectErrorKey =
    rejecting && !decisionPending
      ? reasonError
        ? `reason-${reasonError}`
        : requestsQuery.isError
          ? 'refresh-error'
          : actionError
            ? 'action-error'
            : null
      : null

  useEffect(() => {
    if (!rejectErrorKey) return
    if (reasonError) reasonRef.current?.focus()
    else rejectErrorRef.current?.focus()
  }, [rejectErrorKey, reasonError])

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
      if (error instanceof ApiError && error.status === 403) {
        // A late decision from a previous login must not clear the new employee's data.
        if (queryClient.getQueryData<CurrentUser>(authKeys.me())?.id !== userId) return
        const queryKey = reservationKeys.company()
        void queryClient.cancelQueries({ queryKey })
        void queryClient.cancelQueries({ queryKey: reservationKeys.schedule() })
        queryClient.setQueriesData({ queryKey, type: 'active' }, () => null)
        removeCompanyReservations(queryClient)
        setDialog(null)
        setReason('')
        setReasonError(null)
        setActionError(false)
        setSuccess(null)
        return
      }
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
  const busy =
    decisionPending ||
    (!!selected &&
      dialog?.id === requestId &&
      (linked.isFetching || linked.isError || linked.isPaused)) ||
    requestsQuery.isFetching ||
    requestsQuery.isPaused ||
    requestsQuery.isPlaceholderData ||
    requestsQuery.isError
  const pendingId = action.isPending ? action.variables?.id : undefined

  const linkedProblem =
    !!selected &&
    dialog?.id === requestId &&
    (linked.isPaused ? (
      <PausedLoad previousResults />
    ) : linked.isError ? (
      <LoadError
        retry={linked.refetch}
        pending={linked.isFetching}
        message="Nije moguće provjeriti stanje zahtjeva. Ponovno ga učitajte prije odluke."
      />
    ) : null)
  const pagination = !isForbidden && pageCount > 1 && (
    <Pagination
      role="navigation"
      aria-label="Stranice zahtjeva za rezervaciju"
      total={pageCount}
      value={page}
      onChange={(nextPage) => setSearchParams(nextPage === 1 ? {} : { page: String(nextPage) })}
    />
  )

  return (
    <Stack gap="lg">
      <Stack gap="xs">
        <Title order={1}>Zahtjevi za rezervaciju</Title>
        <Text c="dimmed" size="sm">
          Zahtjevi na čekanju poredani su od najranijeg termina.
        </Text>
      </Stack>

      {requestId &&
        !linkedProblem &&
        requestsQuery.data !== null &&
        !success &&
        (linked.isError ? (
          <LoadError retry={linked.refetch} pending={linked.isFetching} />
        ) : linked.isPaused ? (
          <PausedLoad />
        ) : linked.isPending ? (
          <Text role="status">Učitavanje zahtjeva #{requestId}…</Text>
        ) : target ? (
          <Button variant="light" onClick={() => setDialog({ kind: 'view', id: target.id })}>
            Pregledaj zahtjev #{target.id}
          </Button>
        ) : (
          <Text role="status">Zahtjev #{requestId} više nije na čekanju ili nije dostupan.</Text>
        ))}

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
              classNames={{ label: styles.success }}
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
                  variant="default"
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
              classNames={{ label: styles.success }}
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
          {requestsQuery.isPaused && (
            <PausedLoad previousResults={requestsQuery.isPlaceholderData && requests.length > 0} />
          )}
          {requestsQuery.isError && (
            <LoadError
              retry={requestsQuery.refetch}
              pending={requestsQuery.isFetching}
              message="Osvježavanje nije uspjelo. Popis možda nije ažuran."
            />
          )}
          {count === 0 && !requestsQuery.isPaused && !requestsQuery.isPlaceholderData && (
            <EmptyState
              icon={<IconCalendarEvent />}
              title="Nema novih zahtjeva za rezervaciju"
              description="Novi zahtjevi vaših korisnika pojavit će se ovdje."
            />
          )}
          {requests.length > 0 && (
            <>
              {requestsQuery.isFetching &&
                requestsQuery.isPlaceholderData &&
                !requestsQuery.isPaused && (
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
        returnFocus={false}
        closeButtonProps={{ 'aria-label': 'Povratak na popis', size: 44 }}
        classNames={{ title: styles.dialogTitle }}
        size="lg"
      >
        {viewing && (
          <Stack gap="md">
            {linkedProblem}
            <ReservationDetails reservation={viewing} />
            <div className={styles.previewActions}>
              <Button variant="default" onClick={() => setDialog(null)}>
                Zatvori
              </Button>
              <Button
                color="red.9"
                variant="outline"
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
            </div>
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
        returnFocus={false}
        closeButtonProps={{ 'aria-label': 'Povratak na popis', size: 44 }}
        classNames={{ title: styles.dialogTitle, body: styles.rejectBody }}
        closeOnEscape={!decisionPending}
        closeOnClickOutside={!decisionPending}
        withCloseButton={!decisionPending}
      >
        {rejecting && (
          <Stack gap="md" style={WRAP_ANYWHERE}>
            <Paper bg="blue.0" p="sm">
              <Text fw={600}>
                #{rejecting.id} · {rejecting.vessel.name}
              </Text>
              <Text size="sm">{formatDateRange(rejecting.start_date, rejecting.end_date)}</Text>
            </Paper>
            {linkedProblem}
            <Textarea
              ref={reasonRef}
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
              autosize
              minRows={3}
              maxRows={6}
              disabled={decisionPending}
            />
            {(requestsQuery.isError || (actionError && !reasonError)) && (
              <div ref={rejectErrorRef} tabIndex={-1}>
                {requestsQuery.isError ? (
                  <LoadError
                    retry={requestsQuery.refetch}
                    pending={requestsQuery.isFetching}
                    message="Osvježavanje nije uspjelo. Prije slanja ponovno učitajte popis zahtjeva."
                  />
                ) : (
                  <Alert color="red" role="alert">
                    {isOfflineError(action.error)
                      ? 'Mrežna veza je prekinuta. Razlog je sačuvan. Nakon povratka veze provjerite je li zahtjev još dostupan.'
                      : 'Nije moguće potvrditi je li odluka spremljena. Provjerite popis zahtjeva prije ponovnog slanja.'}
                  </Alert>
                )}
              </div>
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
