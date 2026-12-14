import {
  Alert,
  Button,
  Checkbox,
  Container,
  Divider,
  Group,
  Loader,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigationType, useParams } from 'react-router'
import { catalogKeys, getVessel, type VesselDetail } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  createReservationRequest,
  getBusyPeriods,
  getQuote,
  getVesselServices,
  RESERVATION_STATUS_LABELS,
  reservationKeys,
  type MyReservation,
  type VesselService,
} from '../../api/reservations'
import { useAuth } from '../../auth/AuthContext'
import PageLoader from '../../components/PageLoader'
import { RentalPeriodPicker } from '../../components/RentalPeriodPicker'
import { formatCapacity, formatDateRange, formatPrice } from '../../utils/format'
import { conflict, todayInZagreb } from '../../utils/rentalPeriod'
import {
  clearReservationDraft,
  parseReservationDraft,
  readReservationDraft,
} from '../../utils/reservationDraft'
import { LoadError } from '../public/LoadError'
import styles from './ReservationRequestPage.module.css'

function Confirmation({ reservation }: { reservation: MyReservation }) {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    title.current?.focus()
    window.scrollTo({ top: 0 })
  }, [])
  return (
    <Stack align="start">
      <Title ref={title} tabIndex={-1}>
        Zahtjev poslan
      </Title>
      <Text fw={600}>
        {reservation.vessel.name} · {formatDateRange(reservation.start_date, reservation.end_date)}
      </Text>
      <Text>Status: {RESERVATION_STATUS_LABELS[reservation.status]}</Text>
      <Text>Tvrtka treba potvrditi rezervaciju. O odluci ćemo vas obavijestiti e-poštom.</Text>
      <Text size="xl" fw={700}>
        Ukupno {formatPrice(reservation.total_price)}
      </Text>
      <Button component={Link} to="/moje-rezervacije" size="md" mih={44}>
        Moje rezervacije
      </Button>
    </Stack>
  )
}

function isMissing(error: unknown) {
  return error instanceof ApiError && error.status === 404
}

function useSubmitReservation(id: number, clearPeriod: () => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: createReservationRequest,
    retry: false,
    // An offline submission must fail visibly, never resume silently on reconnect.
    networkMode: 'always',
    onSuccess: () => {
      for (const queryKey of [
        reservationKeys.my(),
        reservationKeys.company(),
        reservationKeys.schedule(),
        reservationKeys.busyPeriods(id),
        reservationKeys.quotes(id),
      ]) {
        void client.invalidateQueries({ queryKey })
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === 'period_unavailable') {
        clearPeriod()
        void client.invalidateQueries({ queryKey: reservationKeys.quotes(id), refetchType: 'none' })
        void client.invalidateQueries({ queryKey: reservationKeys.busyPeriods(id) })
      }
    },
  })
}

function ServiceChoices({
  services,
  ids,
  invalid,
  onChange,
}: {
  services: VesselService[]
  ids: number[]
  invalid: boolean
  onChange: (ids: number[]) => void
}) {
  return services.map((service) => (
    <Checkbox
      key={service.id}
      checked={ids.includes(service.id)}
      classNames={{ label: styles.service }}
      styles={{ body: { alignItems: 'center' }, labelWrapper: { flex: 1 } }}
      aria-invalid={invalid}
      label={
        <>
          <span>{service.name}</span>
          <span>{formatPrice(service.price)}</span>
        </>
      }
      onChange={(event) =>
        onChange(
          event.currentTarget.checked
            ? [...ids, service.id]
            : ids.filter((key) => key !== service.id),
        )
      }
    />
  ))
}

function ReservationForm({ vessel }: { vessel: VesselDetail }) {
  const { id, max_people } = vessel
  const { state } = useLocation()
  const navigationType = useNavigationType()
  const today = todayInZagreb()
  // Router state survives refresh. Use it only on a fresh transition from the details page.
  const [draft] = useState(() => {
    const incoming = navigationType === 'PUSH' ? parseReservationDraft(state?.draft, today) : null
    return incoming ?? readReservationDraft(id, today)
  })
  const [period, setPeriod] = useState({
    start_date: draft?.start_date ?? '',
    end_date: draft?.end_date ?? '',
  })
  const [ids, setIds] = useState(draft?.services ?? [])
  const [people, setPeople] = useState('1')
  const form = useRef<HTMLFormElement>(null)
  const sending = useRef(false)

  useEffect(() => {
    clearReservationDraft(id)
  }, [id])

  const busy = useQuery({
    queryKey: reservationKeys.busyPeriods(id),
    queryFn: ({ signal }) => getBusyPeriods(id, signal),
    retry: false,
  })
  const services = useQuery({
    queryKey: reservationKeys.vesselServices(id),
    queryFn: ({ signal }) => getVesselServices(id, signal),
    retry: false,
  })
  // Never silently drop a saved choice because of a failed or still refreshing catalogue.
  const missingService = ids.some((key) => !services.data?.some((service) => service.id === key))

  const request = { vessel: id, ...period, services: ids }
  const complete = period.start_date >= today && period.end_date > period.start_date
  const canQuote =
    complete &&
    busy.isSuccess &&
    !conflict(period, busy.data) &&
    services.isSuccess &&
    !missingService
  const quote = useQuery({
    queryKey: reservationKeys.quote(request),
    queryFn: ({ signal }) => getQuote(request, signal),
    enabled: canQuote,
    retry: false,
  })

  const submit = useSubmitReservation(id, () => setPeriod({ start_date: '', end_date: '' }))

  useEffect(() => {
    if (!submit.isError) return
    const target = form.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]:not(:disabled), [data-feedback]',
    )
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'center' })
  }, [submit.isError, submit.error])

  if (submit.isSuccess) return <Confirmation reservation={submit.data} />
  if ([busy.error, services.error, canQuote && quote.error, submit.error].some(isMissing)) {
    return <Alert role="alert">Traženi podaci nisu dostupni.</Alert>
  }

  const error = submit.error instanceof ApiError ? submit.error : null
  const overlap = error?.code === 'period_unavailable'
  const changed = error?.code === 'price_changed'
  const newTotal =
    changed &&
    typeof error.data.new_total === 'string' &&
    /^\d+(\.\d{1,2})?$/.test(error.data.new_total)
      ? error.data.new_total
      : null
  const quoteError =
    canQuote && quote.error instanceof ApiError && quote.error.status === 400 ? quote.error : null
  const validation = error?.status === 400 ? error : quoteError
  const fields = validation?.errors
  const general = Object.entries(fields ?? {})
    .filter(([key]) => !['start_date', 'end_date', 'number_of_people', 'services'].includes(key))
    .flatMap(([, messages]) => messages)
    .join(' ')
  const validPeople = /^\d+$/.test(people) && Number(people) >= 1 && Number(people) <= max_people
  const peopleError = validPeople
    ? fields?.number_of_people?.join(' ')
    : `Unesite cijeli broj od 1 do ${max_people}.`
  const ready =
    canQuote &&
    quote.isSuccess &&
    quote.fetchStatus === 'idle' &&
    busy.fetchStatus === 'idle' &&
    services.fetchStatus === 'idle'
  const available = ready && quote.data.available
  const total = available ? (changed ? newTotal : quote.data.total) : null
  const canSubmit = !!total && validPeople && !submit.isPending
  const uncertain = submit.isError && (!error || error.status >= 500)

  function send() {
    if (!canSubmit || !total || sending.current) return
    sending.current = true
    submit.mutate(
      { ...request, number_of_people: Number(people), expected_total: total },
      {
        onSettled: () => {
          sending.current = false
        },
      },
    )
  }

  return (
    <form
      ref={form}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!changed) send()
      }}
    >
      <fieldset className={styles.form} disabled={submit.isPending}>
        <Stack gap="lg">
          <div>
            <Title>Zahtjev za rezervaciju</Title>
            <Text size="lg" fw={600} mt={4}>
              {vessel.name} · {vessel.company.name}
            </Text>
          </div>
          <div className={styles.columns}>
            <Stack gap="xs">
              <Title order={2}>Termin</Title>
              {overlap && (
                <Alert color="red" role="alert" data-feedback tabIndex={-1}>
                  Termin je u međuvremenu zauzet. Odaberi novi termin. Broj putnika i odabir usluga
                  su sačuvani.
                </Alert>
              )}
              {busy.isPending ? (
                <PageLoader />
              ) : busy.isError ? (
                <LoadError retry={busy.refetch} pending={busy.isFetching} />
              ) : (
                <RentalPeriodPicker
                  today={today}
                  busy={busy.data}
                  value={period}
                  startError={fields?.start_date?.join(' ')}
                  endError={fields?.end_date?.join(' ')}
                  onChange={(next) => {
                    submit.reset()
                    setPeriod(next)
                  }}
                />
              )}
              {ready &&
                (available ? (
                  <Text role="status" c="teal.8" fw={600}>
                    Termin je dostupan.
                  </Text>
                ) : (
                  <Alert role="alert" color="red">
                    Termin nije dostupan. Odaberite drugi termin.
                  </Alert>
                ))}
            </Stack>
            <Stack gap="lg">
              <div>
                <Title order={2}>Luka preuzimanja</Title>
                <Text>{vessel.home_port.name} · matična luka plovila</Text>
              </div>
              <TextInput
                label="Broj putnika"
                description={formatCapacity(max_people)}
                size="md"
                type="number"
                inputMode="numeric"
                name="number_of_people"
                min={1}
                max={max_people}
                required
                value={people}
                error={peopleError}
                aria-invalid={!!peopleError}
                onChange={(event) => {
                  if (!overlap) submit.reset()
                  setPeople(event.currentTarget.value)
                }}
              />
              <Stack gap="xs">
                <Title order={2}>Dodatne usluge</Title>
                {services.isPending ? (
                  <PageLoader />
                ) : services.isError ? (
                  <LoadError retry={services.refetch} pending={services.isFetching} />
                ) : services.data.length === 0 ? (
                  <Text>Nema dodatnih usluga.</Text>
                ) : (
                  <>
                    <ServiceChoices
                      services={services.data}
                      ids={ids}
                      invalid={!!fields?.services}
                      onChange={(next) => {
                        if (!overlap) submit.reset()
                        setIds(next)
                      }}
                    />
                    <Text c="dimmed" size="sm">
                      Cijena usluge vrijedi za cijeli najam.
                    </Text>
                  </>
                )}
                {missingService && services.isSuccess && services.fetchStatus === 'idle' && (
                  <Alert color="orange" role="alert">
                    Odabrana usluga više nije dostupna.
                    <Button
                      variant="subtle"
                      mih={44}
                      onClick={() => {
                        if (!overlap) submit.reset()
                        setIds(
                          ids.filter((key) => services.data.some((service) => service.id === key)),
                        )
                      }}
                    >
                      Ukloni nedostupne usluge
                    </Button>
                  </Alert>
                )}
                {fields?.services && (
                  <Text role="alert" c="red.8" tabIndex={-1} data-feedback>
                    {fields.services.join(' ')}
                  </Text>
                )}
              </Stack>
            </Stack>
          </div>
          <Divider />
          {canQuote && quote.isError && !quoteError && (
            <LoadError retry={quote.refetch} pending={quote.isFetching} />
          )}
          {validation && (general || !Object.keys(fields ?? {}).length) && (
            <Alert color="red" role="alert" tabIndex={-1} data-feedback>
              {general || validation.message}
            </Alert>
          )}
          {uncertain ? (
            <Alert color="red" role="alert" tabIndex={-1} data-feedback>
              Nije poznato je li zahtjev spremljen. Prije ponovnog slanja provjerite
              <Button component={Link} to="/moje-rezervacije" variant="subtle" mih={44}>
                Moje rezervacije
              </Button>
            </Alert>
          ) : (
            submit.isError &&
            !overlap &&
            !newTotal &&
            error?.status !== 400 && (
              <Alert color="red" role="alert" tabIndex={-1} data-feedback>
                {error?.message || 'Slanje nije uspjelo.'}
              </Alert>
            )
          )}
          {newTotal && available && (
            <Alert color="orange" role="alert" tabIndex={-1} data-feedback>
              Cijena se promijenila. Potvrdite novi iznos od {formatPrice(newTotal)} za ponovno
              slanje zahtjeva.
            </Alert>
          )}
          <Group justify="space-between">
            <div aria-live="polite">
              <Text size="xl" fw={700}>
                Ukupno {total ? formatPrice(total) : '—'}
              </Text>
              <Text c="dimmed" size="sm">
                {total
                  ? '(izračun poslužitelja)'
                  : canQuote && !ready && !quote.isError
                    ? 'Izračun iznosa…'
                    : 'Iznos se prikazuje za dostupan termin.'}
              </Text>
            </div>
            <Button
              type={changed ? 'button' : 'submit'}
              onClick={changed ? send : undefined}
              disabled={!canSubmit}
              size="md"
              mih={44}
              className={styles.submit}
              leftSection={submit.isPending && <Loader size="sm" />}
            >
              {submit.isPending
                ? 'Slanje zahtjeva…'
                : changed
                  ? 'Potvrdi iznos i pošalji'
                  : 'Pošalji zahtjev'}
            </Button>
          </Group>
        </Stack>
      </fieldset>
    </form>
  )
}

export default function ReservationRequestPage() {
  const { id } = useParams()
  const { key } = useLocation()
  const { user } = useAuth()
  const vesselId = Number(id)
  const valid = /^[1-9]\d*$/.test(id ?? '') && Number.isSafeInteger(vesselId)
  const vessel = useQuery({
    queryKey: catalogKeys.vessel(vesselId),
    queryFn: ({ signal }) => getVessel(vesselId, signal),
    enabled: valid,
    retry: false,
  })
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [key])

  return (
    <Container size="md" px={0} style={{ overflowWrap: 'anywhere' }}>
      {!valid || isMissing(vessel.error) ? (
        <Alert role="alert">Traženi podaci nisu dostupni.</Alert>
      ) : vessel.isPending ? (
        <PageLoader />
      ) : !vessel.data ? (
        <LoadError retry={vessel.refetch} pending={vessel.isFetching} />
      ) : (
        <ReservationForm key={`${user?.id}-${key}`} vessel={vessel.data} />
      )}
    </Container>
  )
}
