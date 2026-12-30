import { phoneHref } from '../../utils/phone'
import {
  Alert,
  Anchor,
  Button,
  Card,
  Container,
  Divider,
  Flex,
  Group,
  Loader,
  Modal,
  Paper,
  Stack,
  Text,
  Title,
} from '@mantine/core'
import { IconCalendarEvent, IconChevronLeft, IconMail, IconPhone } from '@tabler/icons-react'
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { ApiError, toQueryString } from '../../api/client'
import {
  cancelMyReservation,
  getMyReservation,
  invalidateBooking,
  reservationKeys,
  type MyReservation,
} from '../../api/reservations'
import { useAuth } from '../../auth/AuthContext'
import PageLoader from '../../components/PageLoader'
import { formatDateRange, formatPrice } from '../../utils/format'
import { rentalDays, rentalSubtotal } from '../../utils/quote'
import { searchPeriod, todayInZagreb } from '../../utils/rentalPeriod'
import { LoadError } from '../../components/LoadError'
import { ReservationBadge } from '../../components/ReservationBadge'
import styles from './MyReservationDetailsPage.module.css'

function cancellationReason({ status, picked_up_at }: MyReservation) {
  if (status !== 'REQUESTED' && status !== 'CONFIRMED') return null
  if (picked_up_at) return 'Otkazivanje nije dostupno nakon preuzimanja.'
  return 'Počelo je ugovoreno razdoblje. Za otkaz se obratite tvrtki.'
}

function ReservationSummary({ reservation }: { reservation: MyReservation }) {
  const { vessel, services, status } = reservation
  const inactive = status === 'CANCELLED' || status === 'REJECTED'
  const days = (Date.parse(reservation.end_date) - Date.parse(reservation.start_date)) / 86_400_000
  return (
    <Card w="100%" miw={0}>
      <Stack gap="md">
        <Stack gap={4}>
          <Title order={2} size="h3">
            {vessel.name}
          </Title>
          {vessel.current_name && vessel.name !== vessel.current_name && (
            <Text size="sm" c="dimmed">
              Današnji naziv: {vessel.current_name}
            </Text>
          )}
          <Group gap="xs" wrap="nowrap" c="blue.9" fw={600} fz="sm">
            <IconCalendarEvent size={20} aria-hidden style={{ flexShrink: 0 }} />
            {formatDateRange(reservation.start_date, reservation.end_date)}
          </Group>
        </Stack>
        <dl className={styles.facts}>
          <div>
            <dt>Luka preuzimanja</dt>
            <dd>{reservation.pickup_port.name}</dd>
          </div>
          <div>
            <dt>Broj putnika</dt>
            <dd>{reservation.number_of_people}</dd>
          </div>
        </dl>
        <Divider />
        <Stack gap="xs">
          <Title order={2} size="h4">
            Troškovi najma
          </Title>
          <Group justify="space-between" align="baseline" gap="xs">
            <Text>Najam</Text>
            <Text fw={600}>
              {rentalDays(days)} ×{' '}
              <span className={styles.price}>{formatPrice(reservation.daily_price)}</span> ={' '}
              <span className={styles.price}>
                {formatPrice(rentalSubtotal(reservation.daily_price, days))}
              </span>
            </Text>
          </Group>
          <Text size="sm" c="dimmed">
            Odabrane usluge
          </Text>
          {services.length === 0 && <Text c="gray.7">Nema odabranih usluga.</Text>}
          {services.map((service) => (
            <Group key={service.id} justify="space-between" align="baseline" wrap="nowrap" gap="xs">
              <Text>{service.name}</Text>
              <Text fw={600} className={styles.price}>
                {formatPrice(service.price_at_booking)}
              </Text>
            </Group>
          ))}
        </Stack>
        <Paper bg={inactive ? 'gray.0' : 'blue.0'} p="sm">
          <Group
            justify="space-between"
            fw={inactive ? 500 : 700}
            fz={inactive ? 'md' : 'xl'}
            c={inactive ? 'gray.7' : 'blue.9'}
            gap="xs"
          >
            {inactive
              ? 'Iznos iz zahtjeva'
              : status === 'REQUESTED'
                ? 'Procjena cijene'
                : 'Ugovoreni iznos'}{' '}
            <span className={styles.price}>{formatPrice(reservation.total_price)}</span>
          </Group>
          <Text size="sm" c="gray.7">
            Cijena pri rezerviranju
          </Text>
        </Paper>
      </Stack>
    </Card>
  )
}

function CompanyContact({ company }: { company: MyReservation['company'] }) {
  return (
    <Card bg="blue.0">
      <Title order={2} size="h4" mb="xs">
        Kontakt tvrtke
      </Title>
      <Text fw={600}>{company.name}</Text>
      <Anchor className={styles.contact} href={`mailto:${company.email}`}>
        <IconMail size={18} aria-hidden />
        {company.email}
      </Anchor>
      <Anchor className={styles.contact} href={phoneHref(company.phone)}>
        <IconPhone size={18} aria-hidden />
        {company.phone}
      </Anchor>
    </Card>
  )
}

function isUnavailable(error: unknown) {
  return error instanceof ApiError && (error.status === 404 || error.status === 403)
}

// Zagreb midnight falls on a full UTC hour, including on daylight-saving weekends.
// Check the local date without polling the API and refresh once when pickup is due.
function usePickupRefresh(start: string | undefined, refetch: () => void) {
  useEffect(() => {
    if (!start) return
    const hour = 3_600_000
    let timer: number
    const schedule = () => {
      timer = window.setTimeout(
        () => {
          if (todayInZagreb() >= start) refetch()
          else schedule()
        },
        hour - (Date.now() % hour),
      )
    }
    schedule()
    return () => window.clearTimeout(timer)
  }, [start, refetch])
}

function Reservation({ id }: { id: number }) {
  const [openedFor, setOpenedFor] = useState<MyReservation['status'] | null>(null)
  const opened = openedFor !== null
  const feedback = useRef<HTMLDivElement>(null)
  const client = useQueryClient()
  const query = useQuery({
    queryKey: reservationKeys.myDetail(id),
    queryFn: ({ signal }) =>
      getMyReservation(id, signal).catch((error: unknown) => {
        // Clear cached details so a later network failure cannot reveal them again.
        if (isUnavailable(error)) return null
        throw error
      }),
    retry: false,
  })
  const mutationKey = reservationKeys.myCancel(id)
  // The POST may still be running after navigating away and reopening this page.
  const pending = useIsMutating({ mutationKey }) > 0
  usePickupRefresh(
    query.data?.can_cancel && !pending ? query.data.start_date : undefined,
    query.refetch,
  )
  const cancel = useMutation({
    mutationKey,
    gcTime: 0,
    mutationFn: (booking: MyReservation) => cancelMyReservation(booking.id, booking.status),
    retry: false,
    networkMode: 'always',
    onSettled: (updated, _error, booking) => {
      setOpenedFor(null)
      // A list opened during the POST can still be waiting for its first, outdated response.
      void client.cancelQueries({ queryKey: reservationKeys.my() })
      client.removeQueries({ queryKey: reservationKeys.my(), type: 'inactive' })
      if (updated) {
        client.setQueryData<MyReservation | null>(reservationKeys.myDetail(id), (current) =>
          current === booking ? updated : undefined,
        )
      }
      // A lost response does not imply that the reservation is unchanged.
      invalidateBooking(client, booking.vessel.id)
    },
  })
  const error = cancel.error
  useEffect(() => {
    if (cancel.isSuccess || error) {
      feedback.current?.focus({ preventScroll: true })
      feedback.current?.scrollIntoView({ block: 'start' })
    }
  }, [cancel.isSuccess, error])

  const canCancel = !query.isError && query.data?.can_cancel && !cancel.isSuccess
  if (opened && !pending && (!canCancel || openedFor !== query.data?.status)) setOpenedFor(null)

  if ((query.isSuccess && query.data === null) || isUnavailable(error)) {
    return (
      <Stack gap="md">
        <Title order={1}>Detalji rezervacije</Title>
        <Alert role="alert">Traženi podaci nisu dostupni.</Alert>
      </Stack>
    )
  }
  if (query.isPending) {
    return (
      <Stack gap="md">
        <Title order={1}>Detalji rezervacije</Title>
        <PageLoader />
      </Stack>
    )
  }

  // Keep the last known details on transient failures, never on a denied request.
  const unavailable =
    query.data === null || (query.error instanceof ApiError && query.error.status < 500)
  const reservation = unavailable
    ? undefined
    : query.isError
      ? (cancel.data ?? query.data)
      : query.data
  const conflict = error instanceof ApiError && error.code === 'invalid_status_transition'
  const withdraw = reservation?.status === 'REQUESTED'
  const cancelLabel = withdraw ? 'Povuci zahtjev' : 'Otkaži rezervaciju'
  const feedbackMessage =
    cancel.isSuccess || (error && !conflict && reservation?.status === 'CANCELLED') ? (
      <Alert color="teal" role="status">
        {(cancel.data ?? reservation)?.withdrawn
          ? 'Zahtjev je povučen.'
          : 'Rezervacija je otkazana.'}
      </Alert>
    ) : error ? (
      <Alert color="red" role="alert">
        {conflict
          ? error.message
          : 'Otkazivanje nije potvrđeno. Provjerite status rezervacije i pokušajte ponovno.'}
      </Alert>
    ) : null

  return (
    <Stack gap="md">
      {!reservation && <Title order={1}>Detalji rezervacije</Title>}
      {feedbackMessage && (
        <div ref={feedback} tabIndex={-1} className={styles.feedback}>
          {feedbackMessage}
        </div>
      )}
      {query.isError && (
        <LoadError
          retry={query.refetch}
          pending={query.isFetching}
          message={
            reservation
              ? 'Osvježavanje nije uspjelo. Prikazani su posljednji poznati podaci o rezervaciji.'
              : undefined
          }
        />
      )}
      {reservation && (
        <>
          <Group gap="sm">
            <Title order={1}>Rezervacija #{reservation.id}</Title>
            <Group gap="xs">
              <ReservationBadge status={reservation.status} />
              {reservation.status === 'CONFIRMED' && reservation.picked_up_at && (
                <Text size="sm" fw={600}>
                  Plovilo preuzeto
                </Text>
              )}
            </Group>
          </Group>
          {reservation.status === 'REQUESTED' && (
            <Text c="dimmed">Zahtjev čeka odluku tvrtke. Odluku ćete primiti e-poštom.</Text>
          )}
          {reservation.status_note &&
            (reservation.status === 'REJECTED' || reservation.status === 'CANCELLED') && (
              <Alert
                title={
                  reservation.status === 'REJECTED' ? 'Razlog odbijanja' : 'Razlog otkazivanja'
                }
              >
                {reservation.status_note}
              </Alert>
            )}
          <Flex gap="lg" direction={{ base: 'column', sm: 'row' }} align="start">
            <ReservationSummary reservation={reservation} />
            <Stack w={{ base: '100%', sm: 300, md: 340 }} style={{ flexShrink: 0 }}>
              <CompanyContact company={reservation.company} />
              {reservation.status === 'REJECTED' && (
                <Button
                  component={Link}
                  to={
                    '/' +
                    toQueryString(
                      searchPeriod(
                        new URLSearchParams({
                          start_date: reservation.start_date,
                          end_date: reservation.end_date,
                        }),
                        todayInZagreb(),
                      ),
                    )
                  }
                >
                  Pronađi drugo plovilo
                </Button>
              )}
              {query.isError && reservation.can_cancel ? (
                <Text c="gray.7" size="sm">
                  Za otkazivanje najprije osvježite podatke.
                </Text>
              ) : canCancel ? (
                <Button
                  color="red.9"
                  variant="subtle"
                  mih={44}
                  disabled={query.fetchStatus !== 'idle' || pending}
                  onClick={() => {
                    cancel.reset()
                    setOpenedFor(reservation.status)
                  }}
                >
                  {pending && !opened ? 'Slanje zahtjeva…' : cancelLabel}
                </Button>
              ) : (
                cancellationReason(cancel.data ?? reservation) && (
                  <Text c="gray.7" size="sm">
                    {cancellationReason(cancel.data ?? reservation)}
                  </Text>
                )
              )}
            </Stack>
          </Flex>
          <Modal
            opened={opened && (canCancel || pending)}
            onClose={() => setOpenedFor(null)}
            title={cancelLabel}
            styles={{ title: { fontWeight: 700, fontSize: 'var(--mantine-font-size-lg)' } }}
            centered
            withCloseButton={false}
            returnFocus={!cancel.isSuccess && !error}
            closeOnEscape={!pending}
            closeOnClickOutside={!pending}
          >
            <Stack style={{ overflowWrap: 'anywhere' }}>
              <Paper bg="blue.0" p="sm">
                <Text size="sm" c="dimmed">
                  Rezervacija #{reservation.id}
                </Text>
                <Text fw={600}>{reservation.vessel.name}</Text>
                <Text>{formatDateRange(reservation.start_date, reservation.end_date)}</Text>
              </Paper>
              <Text>Termin se oslobađa. Radnju nije moguće poništiti.</Text>
              <Flex gap="sm" direction={{ base: 'column', sm: 'row' }} justify="end">
                <Button
                  data-autofocus
                  variant="default"
                  disabled={pending}
                  mih={44}
                  onClick={() => setOpenedFor(null)}
                >
                  {withdraw ? 'Zadrži zahtjev' : 'Zadrži rezervaciju'}
                </Button>
                <Button
                  color="red.9"
                  mih={44}
                  disabled={pending || query.fetchStatus !== 'idle'}
                  leftSection={pending && <Loader size="sm" />}
                  onClick={() => {
                    if (
                      canCancel &&
                      openedFor === reservation.status &&
                      !client.isMutating({ mutationKey })
                    ) {
                      cancel.mutate(reservation)
                    }
                  }}
                >
                  {pending ? 'Slanje zahtjeva…' : withdraw ? 'Da, povuci' : 'Da, otkaži'}
                </Button>
              </Flex>
            </Stack>
          </Modal>
        </>
      )}
    </Stack>
  )
}

export default function MyReservationDetailsPage() {
  const { id } = useParams()
  const { user } = useAuth()
  const { search } = useLocation()
  const reservationId = Number(id)
  const valid = /^[1-9]\d*$/.test(id ?? '') && Number.isSafeInteger(reservationId)
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [id])
  return (
    <Container size="md" px={0} style={{ overflowWrap: 'anywhere' }}>
      <Button
        component={Link}
        to={'/moje-rezervacije' + search}
        state={{ focusReservation: reservationId }}
        variant="subtle"
        mih={44}
        mb="sm"
        leftSection={<IconChevronLeft size={16} aria-hidden />}
      >
        Moje rezervacije
      </Button>
      {valid ? (
        <Reservation key={`${user?.id}-${id}`} id={reservationId} />
      ) : (
        <Stack gap="md">
          <Title order={1}>Detalji rezervacije</Title>
          <Alert role="alert">Traženi podaci nisu dostupni.</Alert>
        </Stack>
      )}
    </Container>
  )
}
