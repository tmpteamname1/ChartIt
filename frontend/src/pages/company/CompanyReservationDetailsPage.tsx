import {
  Alert,
  Anchor,
  Button,
  Card,
  Container,
  Group,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core'
import { IconChevronLeft } from '@tabler/icons-react'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { authKeys, type CurrentUser } from '../../api/auth'
import { ApiError } from '../../api/client'
import {
  getCompanyReservation,
  invalidateBooking,
  recordPickup,
  recordReturn,
  removeCompanyReservations,
  reservationKeys,
  RESERVATION_STATUS_LABELS,
  type CompanyReservation,
} from '../../api/reservations'
import { useAuth } from '../../auth/AuthContext'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import { formatDate, formatDateTime, formatPrice } from '../../utils/format'
import { ReservationBadge } from '../../components/ReservationBadge'
import { todayInZagreb } from '../../utils/rentalPeriod'
import { cents, rentalDays } from '../../utils/quote'
import styles from './CompanyReservationDetailsPage.module.css'

type HandoffAction = 'pickup' | 'return'

type HandoffFeedback = {
  color: 'red' | 'teal'
  message: string
}

const SUCCESS_MESSAGES: Record<HandoffAction, string> = {
  pickup: 'Preuzimanje je evidentirano.',
  return: 'Povrat je evidentiran. Najam je završen.',
}

function isUnavailable(error: unknown) {
  return error instanceof ApiError && (error.status === 403 || error.status === 404)
}

function isForbidden(error: unknown) {
  return error instanceof ApiError && error.status === 403
}

function isConflict(error: unknown): error is ApiError {
  return error instanceof ApiError && error.code === 'invalid_status_transition'
}

// A dropped connection or an unreadable success response can follow a saved change.
function isUnknownOutcome(error: unknown) {
  return error instanceof ApiError ? error.status >= 500 : true
}

function canRecord(reservation: CompanyReservation, action: HandoffAction) {
  if (
    reservation.status !== 'CONFIRMED' ||
    reservation.returned_at ||
    reservation.start_date > todayInZagreb()
  )
    return false
  return action === 'pickup' ? !reservation.picked_up_at : !!reservation.picked_up_at
}

function statusText(reservation: CompanyReservation) {
  if (reservation.status === 'CONFIRMED') {
    return reservation.picked_up_at
      ? 'Potvrđena · Plovilo preuzeto'
      : 'Potvrđena · Čeka preuzimanje'
  }
  return RESERVATION_STATUS_LABELS[reservation.status]
}

function handoffErrorMessage(error: unknown, action: HandoffAction, startedOnline: boolean) {
  const recorded = action === 'pickup' ? 'preuzimanje evidentirano' : 'povrat evidentiran'

  if (isConflict(error)) {
    return `${error.message} Provjeravamo trenutačno stanje rezervacije.`
  }
  if (error instanceof TypeError && !startedOnline) {
    return action === 'pickup'
      ? 'Mrežna veza nije dostupna. Preuzimanje nije poslano.'
      : 'Mrežna veza nije dostupna. Povrat nije poslan.'
  }
  if (isUnknownOutcome(error)) {
    return `Nije moguće potvrditi je li ${recorded}. Provjeravamo trenutačno stanje rezervacije.`
  }
  // Without a structured body the client's message is technical and in English.
  if (error instanceof ApiError && error.code !== 'error') return error.message
  return `Radnju nije moguće završiti. Provjerite stanje rezervacije i pokušajte ponovno.`
}

// After a lost or rejected response, only the refreshed reservation tells what really happened.
function checkedFeedback(
  error: unknown,
  action: HandoffAction,
  refreshed: CompanyReservation | null,
): HandoffFeedback {
  const conflict = isConflict(error)
  const recorded = action === 'pickup' ? 'preuzimanje evidentirano' : 'povrat evidentiran'

  if (!refreshed) {
    return {
      color: 'red',
      message: conflict
        ? `${error.message} Trenutačno stanje rezervacije nije moguće provjeriti.`
        : `Nije moguće potvrditi je li ${recorded}. Provjerite stanje rezervacije prije ponovnog pokušaja.`,
    }
  }
  if (conflict) {
    return {
      color: 'red',
      message: `${error.message} Prikazano je trenutačno stanje rezervacije.`,
    }
  }
  if (action === 'pickup' ? refreshed.picked_up_at : refreshed.returned_at) {
    return { color: 'teal', message: SUCCESS_MESSAGES[action] }
  }
  const notRecorded =
    action === 'pickup' ? 'Preuzimanje nije evidentirano.' : 'Povrat nije evidentiran.'
  return {
    color: 'red',
    message: canRecord(refreshed, action)
      ? `${notRecorded} Pokušajte ponovno.`
      : `${notRecorded} Prikazano je trenutačno stanje rezervacije.`,
  }
}

function formatCents(amount: bigint) {
  return formatPrice(`${amount / 100n}.${String(amount % 100n).padStart(2, '0')}`)
}

function HandoffDetails({
  reservation,
  children,
}: {
  reservation: CompanyReservation
  children: ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  const { hash } = useLocation()
  useEffect(() => {
    if (hash === '#primopredaja') {
      panel.current?.focus({ preventScroll: true })
      panel.current?.scrollIntoView({ block: 'start' })
    }
  }, [hash])
  return (
    <Card
      withBorder
      id="primopredaja"
      ref={panel}
      tabIndex={-1}
      className={styles.feedback}
      aria-label="Primopredaja"
    >
      <Stack gap="sm">
        <Title order={2} size="h3">
          Preuzimanje i povrat
        </Title>
        <Text fw={700}>{statusText(reservation)}</Text>
        <SimpleGrid cols={{ base: 1, md: 2 }}>
          <div>
            <Text c="dimmed">Datum preuzimanja: {formatDate(reservation.start_date)}</Text>
            <Text>
              Preuzimanje:{' '}
              {reservation.picked_up_at
                ? formatDateTime(reservation.picked_up_at)
                : 'nije evidentirano'}
            </Text>
          </div>
          <div>
            <Text c="dimmed">Datum povrata: {formatDate(reservation.end_date)}</Text>
            <Text>
              Povrat:{' '}
              {reservation.returned_at
                ? formatDateTime(reservation.returned_at)
                : 'nije evidentiran'}
            </Text>
          </div>
        </SimpleGrid>
        {reservation.status === 'CONFIRMED' && reservation.start_date > todayInZagreb() && (
          <Text>Evidencija je moguća od {formatDate(reservation.start_date)}</Text>
        )}
        {canRecord(reservation, 'return') && (
          <Text c="dimmed">Evidentiranjem povrata završavate najam.</Text>
        )}
        {children}
      </Stack>
    </Card>
  )
}

// States without a loaded reservation still need the page heading.
function DetailsFallback({ children }: { children: ReactNode }) {
  return (
    <Stack gap="md">
      <Title order={1}>Detalji rezervacije</Title>
      {children}
    </Stack>
  )
}

function ReservationDetails({ id, userId }: { id: number; userId?: number }) {
  const client = useQueryClient()
  const feedbackRef = useRef<HTMLDivElement>(null)
  // State updates only on the next render, so a fast second click needs a synchronous guard.
  const sendingRef = useRef(false)
  const [feedback, setFeedback] = useState<HandoffFeedback | null>(null)
  const [checkingState, setCheckingState] = useState(false)
  // A failed action that no refreshed reservation has confirmed as recorded yet.
  const [unresolved, setUnresolved] = useState<{ error: unknown; kind: HandoffAction } | null>(null)
  const detailKey = reservationKeys.companyDetail(id)
  const query = useQuery({
    queryKey: detailKey,
    queryFn: ({ signal }) =>
      getCompanyReservation(id, signal).catch((error: unknown) => {
        if (isForbidden(error)) removeCompanyReservations(client)
        // Clear cached details so a later network failure cannot reveal them again.
        if (isUnavailable(error)) return null
        throw error
      }),
    retry: false,
  })
  const handoffKey = [...reservationKeys.companyDetail(id), 'handoff', userId] as const
  const pending = useIsMutating({ mutationKey: handoffKey }) > 0
  // Another user may log in from another tab before the response arrives. The cache then belongs
  // to that user, so the late response must not change it.
  const isSameUser = () => client.getQueryData<CurrentUser | null>(authKeys.me())?.id === userId
  const action = useMutation({
    mutationKey: handoffKey,
    mutationFn: ({ kind }: { kind: HandoffAction; startedOnline: boolean }) =>
      kind === 'pickup' ? recordPickup(id) : recordReturn(id),
    networkMode: 'always',
    retry: false,
    onSuccess: (updated, variables) => {
      if (!isSameUser()) return
      // A refresh may have hidden the details or already advanced the rental.
      // A late POST must not undo either change. Still recheck access with a GET.
      const current = client.getQueryData<CompanyReservation | null>(detailKey)
      if (current && canRecord(current, variables.kind)) {
        client.setQueryData(detailKey, updated)
        setFeedback({ color: 'teal', message: SUCCESS_MESSAGES[variables.kind] })
      }
      invalidateBooking(client, updated.vessel.id)
    },
    onError: async (error, variables) => {
      if (!isSameUser()) return
      setFeedback({
        color: 'red',
        message: handoffErrorMessage(error, variables.kind, variables.startedOnline),
      })
      const current = client.getQueryData<CompanyReservation | null>(detailKey)
      // A denied action hides the details at once. Only a successful refresh can bring them back.
      if (isUnavailable(error)) client.setQueryData(detailKey, null)
      if (isForbidden(error)) {
        // The employee may have moved to the list, requests or schedule while the POST was in flight.
        const companyKeys = [reservationKeys.company(), reservationKeys.schedule()]
        for (const queryKey of companyKeys) void client.cancelQueries({ queryKey })
        removeCompanyReservations(client)
        for (const queryKey of companyKeys) {
          client.setQueriesData({ queryKey, type: 'active' }, () => null)
        }
      }
      const notSent = error instanceof TypeError && !variables.startedOnline
      if (notSent) return

      setCheckingState(true)
      try {
        const keys = [
          reservationKeys.company(),
          reservationKeys.my(),
          reservationKeys.schedule(),
          ...(current
            ? [
                reservationKeys.busyPeriods(current.vessel.id),
                reservationKeys.quotes(current.vessel.id),
              ]
            : []),
        ]
        await Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })))
        if (isUnknownOutcome(error) || isConflict(error)) {
          setFeedback(checkedFeedback(error, variables.kind, null))
          setUnresolved({ error, kind: variables.kind })
        }
      } finally {
        setCheckingState(false)
      }
    },
    onSettled: () => {
      sendingRef.current = false
    },
  })
  const reservation = query.data
  const busy = action.isPending || pending || checkingState
  const idle = query.fetchStatus === 'idle'

  // Every successful refresh updates the outcome until one shows that the action was recorded.
  if (
    unresolved &&
    reservation &&
    query.isSuccess &&
    idle &&
    !client.getQueryState(detailKey)?.isInvalidated
  ) {
    const checked = checkedFeedback(unresolved.error, unresolved.kind, reservation)
    if (checked.color === 'teal') setUnresolved(null)
    if (checked.message !== feedback?.message) setFeedback(checked)
  }

  function startHandoff(kind: HandoffAction) {
    if (sendingRef.current || busy || query.isError || !idle) return
    sendingRef.current = true
    action.reset()
    setFeedback(null)
    setUnresolved(null)
    action.mutate({ kind, startedOnline: navigator.onLine })
  }

  useEffect(() => {
    if (feedback && !checkingState) {
      feedbackRef.current?.focus({ preventScroll: true })
      feedbackRef.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [feedback, checkingState])

  // null is the answer to a denied request, also when a later refresh fails.
  if (reservation === null) {
    return (
      <DetailsFallback>
        <Alert role="alert">Traženi podaci nisu dostupni.</Alert>
      </DetailsFallback>
    )
  }
  if (!reservation) {
    return (
      <DetailsFallback>
        {query.isPaused ? (
          <PausedLoad />
        ) : query.isError ? (
          <LoadError retry={() => void query.refetch()} pending={query.isFetching} />
        ) : (
          <PageLoader />
        )}
      </DetailsFallback>
    )
  }

  const days = (Date.parse(reservation.end_date) - Date.parse(reservation.start_date)) / 86400000
  const rent = BigInt(days) * cents(reservation.daily_price)
  const extras = reservation.services.reduce((sum, item) => sum + cents(item.price_at_booking), 0n)
  const handoff = reservation.status === 'CONFIRMED' || reservation.status === 'COMPLETED'
  return (
    <Stack gap="md" className={styles.page}>
      {query.isPaused && <PausedLoad previousResults />}
      {query.isError && !query.isPaused && (
        <LoadError
          retry={() => void query.refetch()}
          pending={query.isFetching}
          message="Osvježavanje nije uspjelo. Prikazani su posljednji poznati podaci o rezervaciji."
        />
      )}
      {feedback && (
        <div ref={feedbackRef} tabIndex={-1} className={styles.feedback}>
          <Alert color={feedback.color} role={feedback.color === 'teal' ? 'status' : 'alert'}>
            {feedback.message}
          </Alert>
        </div>
      )}

      {reservation && (
        <>
          <Group gap="sm" align="center" wrap="wrap">
            <Title order={1}>Detalji rezervacije #{reservation.id}</Title>
            <ReservationBadge status={reservation.status} />
            {reservation.status === 'CONFIRMED' && (
              <Text fw={600}>{reservation.picked_up_at ? 'Preuzeto' : 'Čeka preuzimanje'}</Text>
            )}
          </Group>

          {(reservation.status === 'REJECTED' || reservation.status === 'CANCELLED') &&
            reservation.status_note && (
              <Alert
                title={
                  reservation.status === 'REJECTED' ? 'Razlog odbijanja' : 'Razlog otkazivanja'
                }
              >
                {reservation.status_note}
              </Alert>
            )}

          {handoff && (
            <HandoffDetails reservation={reservation}>
              {(canRecord(reservation, 'pickup') || canRecord(reservation, 'return')) && (
                <Group gap="sm" wrap="wrap">
                  {canRecord(reservation, 'pickup') && (
                    <Button
                      mih={44}
                      loading={busy && action.variables?.kind === 'pickup'}
                      disabled={busy || query.isError || !idle}
                      onClick={() => startHandoff('pickup')}
                    >
                      {busy && action.variables?.kind !== 'pickup'
                        ? 'Radnja se obrađuje…'
                        : 'Evidentiraj preuzimanje'}
                    </Button>
                  )}
                  {canRecord(reservation, 'return') && (
                    <Button
                      mih={44}
                      loading={busy && action.variables?.kind === 'return'}
                      disabled={busy || query.isError || !idle}
                      onClick={() => startHandoff('return')}
                    >
                      {busy && action.variables?.kind !== 'return'
                        ? 'Radnja se obrađuje…'
                        : 'Evidentiraj povrat'}
                    </Button>
                  )}
                </Group>
              )}
            </HandoffDetails>
          )}
          {reservation.status === 'REQUESTED' && (
            <Button component={Link} to={`/tvrtka/zahtjevi?request=${reservation.id}`}>
              Obradi zahtjev #{reservation.id}
            </Button>
          )}
          <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            <Card withBorder>
              <Stack gap="sm">
                <Title order={2} size="h3">
                  Plovilo i termin
                </Title>
                <Text fw={600}>{reservation.vessel.name}</Text>
                {reservation.vessel.current_name &&
                  reservation.vessel.current_name !== reservation.vessel.name && (
                    <Text size="sm" c="dimmed">
                      Današnji naziv plovila: {reservation.vessel.current_name}
                    </Text>
                  )}
                <Text>
                  <Text component="span" c="dimmed">
                    Luka polaska:{' '}
                  </Text>
                  {reservation.pickup_port.name}
                </Text>
                {reservation.pickup_port.current_name &&
                  reservation.pickup_port.current_name !== reservation.pickup_port.name && (
                    <Text size="sm" c="dimmed">
                      Današnji naziv luke: {reservation.pickup_port.current_name}
                    </Text>
                  )}

                {!handoff && (
                  <>
                    <Text>
                      <Text component="span" c="dimmed">
                        Datum preuzimanja:{' '}
                      </Text>
                      {formatDate(reservation.start_date)}
                    </Text>
                    <Text>
                      <Text component="span" c="dimmed">
                        Datum povrata:{' '}
                      </Text>
                      {formatDate(reservation.end_date)}
                    </Text>
                  </>
                )}
              </Stack>
            </Card>

            <Card withBorder>
              <Stack gap="sm">
                <Title order={2} size="h3">
                  Korisnik
                </Title>
                <Text fw={600} className={styles.value}>
                  {[reservation.customer.first_name, reservation.customer.last_name]
                    .filter(Boolean)
                    .join(' ')}
                </Text>
                <Anchor
                  className={styles.value}
                  href={`mailto:${encodeURIComponent(reservation.customer.email).replace('%40', '@')}`}
                >
                  {reservation.customer.email}
                </Anchor>
                <Text>Broj putnika: {reservation.number_of_people}</Text>
              </Stack>
            </Card>
          </SimpleGrid>

          <Card withBorder>
            <Stack gap="sm">
              <Title order={2} size="h3">
                Odabrane dodatne usluge
              </Title>
              {reservation.services.length === 0 ? (
                <Text c="dimmed">Nisu odabrane dodatne usluge.</Text>
              ) : (
                reservation.services.map((service) => (
                  <Group key={service.id} justify="space-between" gap="sm" wrap="wrap">
                    <Text className={styles.value}>{service.name}</Text>
                    <Text fw={600}>{formatPrice(service.price_at_booking)}</Text>
                  </Group>
                ))
              )}
            </Stack>
          </Card>

          <Card withBorder>
            <Stack gap="sm">
              <Title order={2} size="h3">
                Iznos rezervacije
              </Title>
              <Group justify="space-between" gap="sm" wrap="wrap">
                <Text>
                  {rentalDays(days)} × {formatPrice(reservation.daily_price)}
                </Text>
                <Text fw={600}>{formatCents(rent)}</Text>
              </Group>
              <Group justify="space-between">
                <Text>Dodatne usluge</Text>
                <Text fw={600}>{formatCents(extras)}</Text>
              </Group>
              <Group justify="space-between" gap="sm" wrap="wrap">
                <Text fw={700}>Ukupno</Text>
                <Text fw={700} size="lg">
                  {formatPrice(reservation.total_price)}
                </Text>
              </Group>
              <Text size="sm" c="dimmed">
                Cijena pri rezerviranju
              </Text>
            </Stack>
          </Card>
        </>
      )}
    </Stack>
  )
}

type DetailsLocationState = {
  from?: 'schedule' | 'reservations'
  scheduleFrom?: string
  reservationSearch?: string
}

export default function CompanyReservationDetailsPage() {
  const { id } = useParams()
  const { user } = useAuth()
  const location = useLocation()
  const reservationId = Number(id)
  const valid = /^[1-9]\d*$/.test(id ?? '') && Number.isSafeInteger(reservationId)
  const state = location.state as DetailsLocationState | null
  const week = new URLSearchParams(location.search).get('scheduleFrom') ?? state?.scheduleFrom
  const scheduleFrom = week && formatDate(week) ? week : null
  const fromSchedule = Boolean(scheduleFrom) || state?.from === 'schedule'
  const reservationSearch =
    state?.from === 'reservations' && state.reservationSearch ? `?${state.reservationSearch}` : ''
  const backTo = fromSchedule
    ? `/tvrtka/raspored${scheduleFrom ? `?from=${encodeURIComponent(scheduleFrom)}` : ''}`
    : `/tvrtka/rezervacije${reservationSearch}`
  const backLabel = fromSchedule ? 'Povratak na raspored' : 'Povratak na rezervacije'

  useEffect(() => {
    if (location.hash !== '#primopredaja') window.scrollTo({ top: 0 })
  }, [id, location.hash])

  return (
    <Container size="md" px={0} className={styles.page}>
      <Button
        className={styles.back}
        component={Link}
        to={backTo}
        state={fromSchedule ? undefined : { focusReservation: reservationId }}
        variant="subtle"
        mih={44}
        mb="sm"
        leftSection={<IconChevronLeft size={16} aria-hidden />}
      >
        {backLabel}
      </Button>
      {valid ? (
        <ReservationDetails key={`${user?.id}-${id}`} id={reservationId} userId={user?.id} />
      ) : (
        <DetailsFallback>
          <Alert role="alert">Traženi podaci nisu dostupni.</Alert>
        </DetailsFallback>
      )}
    </Container>
  )
}
