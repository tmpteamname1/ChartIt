import {
  Alert,
  Button,
  Card,
  Divider,
  EmptyState,
  Group,
  Loader,
  Modal,
  Pagination,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  Title,
} from '@mantine/core'
import { useFocusReturn } from '@mantine/hooks'
import { IconAlertTriangle, IconCalendarEvent, IconCheck, IconEye } from '@tabler/icons-react'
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
import { useReservationLayout } from './useReservationLayout'
import { DecisionSummary } from './DecisionSummary'
import styles from './RequestsPage.module.css'

const REQUEST_FILTERS = { status: 'REQUESTED', ordering: 'start_date' } as const
function conflictMessage(status: unknown, withdrawn: unknown) {
  if (status === 'CANCELLED' && withdrawn === true)
    return 'Zahtjev je povučen. Termin je oslobođen.'
  if (status === 'CANCELLED') return 'Zahtjev je otkazan. Termin je oslobođen.'
  if (status === 'CONFIRMED') return 'Zahtjev je već potvrđen.'
  if (status === 'REJECTED') return 'Zahtjev je već odbijen.'
  if (status === 'COMPLETED') return 'Najam je već završen.'
  return 'Zahtjev više nije dostupan. Provjerite status u rezervacijama.'
}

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

function ReservationDetails({ reservation }: { reservation: CompanyReservation }) {
  // Both boundaries are ISO dates. The return day is not charged.
  const days = (Date.parse(reservation.end_date) - Date.parse(reservation.start_date)) / 86_400_000
  return (
    <Stack gap="sm" style={WRAP_ANYWHERE}>
      <DecisionSummary reservation={reservation} />
      <SimpleGrid cols={2} spacing="sm">
        <div>
          <Text size="sm" c="dimmed">
            Luka preuzimanja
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

type RequestListProps = {
  requests: CompanyReservation[]
  busy: boolean
  onView: (request: CompanyReservation) => void
}

function RequestsTable({ requests, busy, onView }: RequestListProps) {
  return (
    <Card p={0}>
      <Table layout="fixed" tabularNums aria-label="Zahtjevi za rezervaciju">
        <Table.Thead bg="blue.0">
          <Table.Tr>
            <Table.Th>Plovilo i zahtjev</Table.Th>
            <Table.Th>Korisnik</Table.Th>
            <Table.Th ta="right" w="14rem">
              Termin i ukupna cijena
            </Table.Th>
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
                <Text style={WRAP_ANYWHERE}>{customerName(request)}</Text>
              </Table.Td>
              <Table.Td ta="right">
                <Text size="sm" style={{ textWrap: 'balance' }}>
                  {formatDateRange(request.start_date, request.end_date)}
                </Text>
                <Text fw={600} style={PRICE_STYLE}>
                  {formatPrice(request.total_price)}
                </Text>
              </Table.Td>
              <Table.Td ta="center" className={styles.actionCell}>
                <Button
                  className={styles.review}
                  leftSection={<IconEye size={16} aria-hidden />}
                  onClick={() => onView(request)}
                  disabled={busy}
                >
                  Pregled
                </Button>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Card>
  )
}

function RequestCards({ requests, busy, onView, columns }: RequestListProps & { columns: number }) {
  return (
    <SimpleGrid cols={columns}>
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
              <Text style={WRAP_ANYWHERE}>{customerName(request)}</Text>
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
            <Button
              className={styles.review}
              leftSection={<IconEye size={16} aria-hidden />}
              onClick={() => onView(request)}
              disabled={busy}
            >
              Pregled
            </Button>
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
  const { ref: layoutRef, table, columns } = useReservationLayout(44)
  const [searchParams, setSearchParams] = useSearchParams()
  const rawId = searchParams.get('request') ?? ''
  const requestId =
    /^[1-9]\d*$/.test(rawId) && Number.isSafeInteger(Number(rawId)) ? Number(rawId) : null
  // Select the link only once. If a different dialog is opened while the request
  // is loading, its response must not change the employee's selection.
  const [dialog, setDialog] = useState<{ kind: 'view' | 'reject'; id: number } | null>(
    requestId ? { kind: 'view', id: requestId } : null,
  )
  const [reasons, setReasons] = useState<Record<number, string>>({})
  const reason = dialog ? (reasons[dialog.id] ?? '') : ''
  function clearReason(id: number) {
    setReasons((current) => {
      const next = { ...current }
      delete next[id]
      return next
    })
  }
  const [reasonError, setReasonError] = useState<string | null>(null)
  const [success, setSuccess] = useState<{
    kind: 'confirmed' | 'rejected'
    reservation: CompanyReservation
  } | null>(null)
  const [decisionConflict, setConflict] = useState('')
  const [missingId, setMissingId] = useState<number | null>(null)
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
    refetchInterval: dialog ? false : 60000,
    retry: false,
  })

  // The list also changes immediately after a decision. Its cached count is
  // still the count on screen if the subsequent background refresh fails.
  const listCount = requestsQuery.data?.count
  const hasList = requestsQuery.data !== undefined && !requestsQuery.isPlaceholderData
  useEffect(() => {
    if (!hasList) return
    const queryKey = reservationKeys.pendingCount(userId)
    void queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData(queryKey, listCount === undefined ? null : { count: listCount })
  }, [queryClient, userId, listCount, hasList])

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

  // A refresh can move the row to another page or remove it after a decision.
  // Read its status before telling the employee what happened.
  const missing = useQuery({
    queryKey: [...reservationKeys.company(), 'missing-request', userId, missingId],
    queryFn: ({ signal }) => getCompanyReservation(missingId!, signal),
    enabled: missingId !== null && !isForbidden,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  const conflict =
    decisionConflict ||
    (missingId !== null && !isForbidden
      ? missing.isSuccess
        ? missing.data.status === 'REQUESTED'
          ? 'Zahtjev je još na čekanju. Provjerite njegov položaj na popisu.'
          : conflictMessage(missing.data.status, missing.data.withdrawn)
        : missing.isError || missing.isPaused
          ? 'Status zahtjeva nije moguće provjeriti. Provjerite popis rezervacija.'
          : 'Provjeravamo status zahtjeva…'
      : '')

  // The preview and rejection form share the same trigger on the list.
  useFocusReturn({ opened: !!selected })

  // The request may disappear while the dialog is open, including after a lost POST response.
  if (dialog && !waitingForLink && !selected) {
    if (dialog.id !== requestId && requestsQuery.isSuccess && !isForbidden && !actionError) {
      setMissingId(dialog.id)
      setConflict('')
      setSuccess(null)
    }
    setDialog(null)
    setReasonError(null)
  }
  // The list can shift between pages while a reason is being written.
  const lostAccess =
    isForbidden || (missing.error instanceof ApiError && missing.error.status === 403)
  if (lostAccess && Object.keys(reasons).length) setReasons({})
  if (
    missingId !== null &&
    reasons[missingId] !== undefined &&
    !lostAccess &&
    ((missing.isSuccess && missing.data.status !== 'REQUESTED') ||
      (missing.error instanceof ApiError && missing.error.status === 404))
  )
    clearReason(missingId)
  if (isForbidden && missingId !== null) setMissingId(null)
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
        setReasons({})
        setMissingId(null)
        setConflict('')
        setReasonError(null)
        setActionError(false)
        setSuccess(null)
        return
      }
      if (error instanceof ApiError && error.code === 'invalid_status_transition') {
        removeProcessedRequest(variables.id)
        setConflict(conflictMessage(error.data.current_status, error.data.withdrawn))
        setDialog(null)
        clearReason(variables.id)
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

  function openPreview(request: CompanyReservation) {
    setMissingId(null)
    setConflict('')
    setDialog({ kind: 'view', id: request.id })
  }

  function startReject(request: CompanyReservation) {
    action.reset()
    setReasonError(null)
    setConflict('')
    setActionError(false)
    setSuccess(null)
    setDialog({ kind: 'reject', id: request.id })
  }

  function startConfirm(request: CompanyReservation) {
    if (action.isPending || queryClient.isMutating({ mutationKey }) > 0) return
    action.reset()
    setConflict('')
    setActionError(false)
    setSuccess(null)
    action.mutate(
      { id: request.id, vesselId: request.vessel.id, kind: 'confirmed', reason: '' },
      {
        onSuccess: (reservation, variables) => {
          setSuccess({ kind: variables.kind, reservation })
          setConflict('')
          setActionError(false)
          setDialog(null)
          clearReason(variables.id)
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
          setConflict('')
          setActionError(false)
          setDialog(null)
          clearReason(variables.id)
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
    <Stack gap="lg" ref={layoutRef}>
      <Stack gap="xs">
        <Title order={1} style={WRAP_ANYWHERE}>
          Zahtjevi za rezervaciju
        </Title>
        {count > 0 && (
          <Text c="dimmed" size="sm">
            Zahtjevi na čekanju ({count}) poredani su od najranijeg termina.
          </Text>
        )}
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
              {conflict}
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
                <Text>Sustav će pokušati poslati obavijest e-poštom.</Text>
                <Button
                  component={Link}
                  to={`/tvrtka/raspored?from=${success.reservation.start_date}`}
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
                <Text>
                  Termin je ponovno slobodan. Sustav će pokušati poslati obavijest e-poštom.
                </Text>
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
            <EmptyState icon={<IconCalendarEvent />}>
              <EmptyState.Title>Nema zahtjeva na čekanju.</EmptyState.Title>
              <Button component={Link} to="/tvrtka/rezervacije" variant="light">
                Pregledaj rezervacije
              </Button>
            </EmptyState>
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
                {table ? (
                  <RequestsTable requests={requests} busy={busy} onView={openPreview} />
                ) : (
                  <RequestCards
                    columns={columns}
                    requests={requests}
                    busy={busy}
                    onView={openPreview}
                  />
                )}
              </div>
            </>
          )}
          {pagination}
        </Stack>
      )}

      <Modal
        opened={!!viewing}
        onClose={() => setDialog(null)}
        title={viewing ? `Pregled zahtjeva #${viewing.id}` : 'Pregled zahtjeva'}
        transitionProps={{ duration: 0 }}
        returnFocus={false}
        closeButtonProps={{ 'aria-label': 'Povratak na popis', size: 44 }}
        classNames={{ title: styles.dialogTitle }}
        size="lg"
      >
        {viewing && (
          <Stack gap="md">
            {linkedProblem}
            <ReservationDetails reservation={viewing} />
            <Text size="sm">
              Potvrdom prihvaćate najam po prikazanim uvjetima. Odbijanjem uz obrazloženje oslobađa
              se termin.
            </Text>
            <Text size="sm" c="dimmed">
              Nakon odluke sustav će pokušati poslati obavijest e-poštom.
            </Text>
            <div className={styles.previewActions}>
              <Button data-autofocus variant="default" onClick={() => setDialog(null)}>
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
        title="Odbiti zahtjev za rezervaciju?"
        size="lg"
        returnFocus={false}
        closeButtonProps={{ 'aria-label': 'Povratak na popis', size: 44 }}
        classNames={{ title: styles.dialogTitle, body: styles.rejectBody }}
        closeOnEscape={!decisionPending}
        closeOnClickOutside={!decisionPending}
        withCloseButton={!decisionPending}
      >
        {rejecting && (
          <Stack gap="md" style={WRAP_ANYWHERE}>
            <DecisionSummary reservation={rejecting} />
            <Text size="sm">Nakon odluke sustav će pokušati poslati obavijest e-poštom.</Text>
            {linkedProblem}
            <Textarea
              ref={reasonRef}
              label="Razlog odbijanja"
              description="Termin će se osloboditi. Razlog će biti vidljiv korisniku."
              placeholder="Upišite razlog"
              value={reason}
              onChange={(event) => {
                const value = event.currentTarget.value
                setReasons((current) => ({ ...current, [rejecting.id]: value }))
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
            <div className={styles.previewActions}>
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
            </div>
          </Stack>
        )}
      </Modal>
    </Stack>
  )
}
