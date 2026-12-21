import {
  Alert,
  Button,
  Card,
  Checkbox,
  Divider,
  Container,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from '@mantine/core'
import { useMediaQuery, useNetwork } from '@mantine/hooks'
import {
  IconCalendarEvent,
  IconCircleCheck,
  IconChevronDown,
  IconChevronUp,
  IconMapPin,
  IconSailboat,
  IconUsers,
} from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type ComponentProps, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigationType, useParams } from 'react-router'
import { catalogKeys, getVessel, type VesselDetail } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  createReservationRequest,
  getBusyPeriods,
  getQuote,
  getVesselServices,
  invalidateBooking,
  reservationKeys,
  type VesselService,
} from '../../api/reservations'
import { useAuth } from '../../auth/AuthContext'
import PageLoader from '../../components/PageLoader'
import { RentalPeriodPicker } from '../../components/RentalPeriodPicker'
import { formatCapacity, formatDateRange, formatPrice } from '../../utils/format'
import { servicePricesMatch } from '../../utils/quote'
import { conflict, todayInZagreb } from '../../utils/rentalPeriod'
import {
  clearReservationDraft,
  parseReservationDraft,
  readReservationDraft,
} from '../../utils/reservationDraft'
import { LoadError } from '../../components/LoadError'
import { Confirmation, PriceBreakdown } from './ReservationSummary'
import styles from './ReservationRequestPage.module.css'

function RequestCalendar({
  collapsible,
  onChange,
  ...picker
}: ComponentProps<typeof RentalPeriodPicker> & { collapsible: boolean }) {
  const mobile = useMediaQuery('(width < 48em)', undefined, { getInitialValueInEffect: false })
  const [expanded, setExpanded] = useState(false)
  const panelId = useId()
  const toggle = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const showToggle = mobile && collapsible
  const collapsed = showToggle && !expanded

  // Selecting a date near the end of the long list removes the focused button.
  useLayoutEffect(() => {
    if (restoreFocus.current && collapsed) {
      toggle.current?.focus({ preventScroll: true })
      toggle.current?.scrollIntoView({ block: 'nearest' })
    }
    restoreFocus.current = false
  }, [collapsed, picker.value])

  return (
    <>
      {showToggle && (
        <UnstyledButton
          ref={toggle}
          className={styles.toggle}
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded(!expanded)}
        >
          <IconCalendarEvent className={styles.icon} aria-hidden />
          <span>
            <strong>{formatDateRange(picker.value.start_date, picker.value.end_date)}</strong>
            <Text component="span" size="sm" c="blue.8">
              {expanded ? 'Sakrij kalendar' : 'Promijeni termin'}
            </Text>
          </span>
          {expanded ? (
            <IconChevronUp size={18} aria-hidden />
          ) : (
            <IconChevronDown size={18} aria-hidden />
          )}
        </UnstyledButton>
      )}
      <div id={panelId} hidden={collapsed}>
        {!collapsed && (
          <RentalPeriodPicker
            {...picker}
            onChange={(next) => {
              restoreFocus.current = !!next.end_date
              setExpanded(false)
              onChange(next)
            }}
          />
        )}
      </div>
      {collapsed && (
        <Text size="sm" c="dimmed">
          Dan povrata može biti dan preuzimanja sljedećeg najma.
        </Text>
      )}
    </>
  )
}

function isMissing(error: unknown) {
  return error instanceof ApiError && error.status === 404
}

function isUnknownOutcome(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500
}

function focusFeedback(target: HTMLElement | null) {
  target?.focus({ preventScroll: true })
  target?.scrollIntoView({ block: 'center' })
}

function UnknownOutcomeAlert() {
  return (
    <Alert ref={focusFeedback} color="red" role="alert" tabIndex={-1}>
      <Stack gap="xs" align="start">
        Nije poznato je li zahtjev spremljen. Prije ponovnog slanja provjerite Moje rezervacije. Ako
        zahtjeva nema na popisu, otvorite novi obrazac na stranici plovila.
        <Button component={Link} to="/moje-rezervacije" variant="subtle" mih={44}>
          Moje rezervacije
        </Button>
      </Stack>
    </Alert>
  )
}

function useSubmitReservation(id: number, clearPeriod: () => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: createReservationRequest,
    retry: false,
    // An offline submission must fail visibly, never resume silently on reconnect.
    networkMode: 'always',
    onSuccess: () => invalidateBooking(client, id),
    onError: (error) => {
      if (isUnknownOutcome(error)) {
        // The server may have saved the request before the response was lost.
        invalidateBooking(client, id)
      } else if (error instanceof ApiError && error.code === 'price_changed') {
        void client.invalidateQueries({ queryKey: reservationKeys.quotes(id) })
      } else if (error instanceof ApiError && error.code === 'period_unavailable') {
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
  errorId,
  hideSelectedPrices,
  onChange,
}: {
  services: VesselService[]
  ids: number[]
  errorId?: string
  hideSelectedPrices: boolean
  onChange: (ids: number[]) => void
}) {
  return services.map((service) => (
    <Checkbox
      key={service.id}
      checked={ids.includes(service.id)}
      className={styles.choice}
      classNames={{ inner: styles.control, label: styles.service }}
      styles={{ body: { alignItems: 'center' }, labelWrapper: { flex: 1 } }}
      aria-invalid={!!errorId}
      aria-describedby={errorId}
      label={
        <>
          <span>{service.name}</span>
          {!(hideSelectedPrices && ids.includes(service.id)) && (
            <span>{formatPrice(service.price)}</span>
          )}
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

function ReservationForm({ vessel, vesselError }: { vessel: VesselDetail; vesselError: unknown }) {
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
  const { online } = useNetwork()
  const serviceErrorId = useId()
  const [people, setPeople] = useState('1')
  const form = useRef<HTMLFormElement>(null)
  const summary = useRef<HTMLDivElement>(null)
  const [minSummaryHeight, setMinSummaryHeight] = useState(0)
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
  const selected = (services.data ?? []).filter((service) => ids.includes(service.id))
  const missingService = selected.length !== ids.length

  const request = { vessel: id, ...period, services: ids }
  const complete = period.start_date >= today && period.end_date > period.start_date
  const validPeriod = complete && busy.isSuccess && !conflict(period, busy.data)
  const canQuote = validPeriod && services.isSuccess && !missingService
  const quote = useQuery({
    queryKey: reservationKeys.quote(request),
    queryFn: ({ signal }) => getQuote(request, signal),
    enabled: canQuote,
    retry: false,
  })

  const submit = useSubmitReservation(id, () => setPeriod({ start_date: '', end_date: '' }))
  const stalePrices =
    canQuote && quote.isSuccess && quote.data.available && !servicePricesMatch(quote.data, selected)
  const refreshServices = services.refetch
  useEffect(() => {
    if (stalePrices) void refreshServices()
  }, [stalePrices, quote.dataUpdatedAt, refreshServices])

  const uncertain = submit.isError && isUnknownOutcome(submit.error)
  useEffect(() => {
    if (!submit.isError || uncertain || !form.current) return
    focusFeedback(
      form.current.querySelector<HTMLElement>(
        '[aria-invalid="true"]:not(:disabled), [data-feedback]',
      ),
    )
  }, [submit.isError, submit.error, uncertain])

  if (submit.isSuccess) return <Confirmation reservation={submit.data} />
  if (
    [vesselError, busy.error, services.error, canQuote && quote.error, submit.error].some(isMissing)
  ) {
    return (
      <Stack gap="md">
        <Title order={1}>Zahtjev za rezervaciju</Title>
        {uncertain && <UnknownOutcomeAlert />}
        <Alert role="alert">Traženi podaci nisu dostupni.</Alert>
      </Stack>
    )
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
  // Changing a service can also change availability. Wait for all three checks.
  const ready =
    online &&
    canQuote &&
    quote.isSuccess &&
    quote.fetchStatus === 'idle' &&
    busy.fetchStatus === 'idle' &&
    services.fetchStatus === 'idle'
  const available = ready && quote.data.available
  const checking = online && canQuote && !ready && !quote.isError
  const offeredTotal =
    changed && canQuote && quote.isSuccess && quote.data.available ? newTotal : null
  // A repeated submission clears the price_changed error before the response arrives.
  // Keep the accepted amount visible, even if the cached quote still has the old price.
  const total = submit.isPending
    ? submit.variables.expected_total
    : changed
      ? offeredTotal
      : available
        ? quote.data.total
        : null
  const showBreakdown = available && !changed && total === quote.data.total
  const canSubmit = available && !!total && validPeople && !submit.isPending && !uncertain

  function resetSubmissionError() {
    // Editing the form cannot resolve a request whose outcome is still unknown.
    if (!uncertain) submit.reset()
  }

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
        <Stack gap="md">
          <div>
            <Title order={1}>Zahtjev za rezervaciju</Title>
            <Group gap="xs" mt="xs" wrap="nowrap">
              <IconSailboat className={styles.icon} aria-hidden />
              <Text size="lg">
                <strong>{vessel.name}</strong> · {vessel.company.name}
              </Text>
            </Group>
          </div>
          <div className={styles.columns}>
            <Card padding="sm">
              <Stack gap="xs">
                <Title order={2} size="h3">
                  Termin
                </Title>
                {overlap && (
                  <Alert color="red" role="alert" data-feedback tabIndex={-1}>
                    Termin je u međuvremenu zauzet. Odaberite novi termin. Broj putnika i odabrane
                    usluge ostaju sačuvani.
                  </Alert>
                )}
                {busy.isPending ? (
                  <PageLoader />
                ) : busy.isError ? (
                  <LoadError retry={busy.refetch} pending={busy.isFetching} />
                ) : (
                  <RequestCalendar
                    collapsible={
                      validPeriod &&
                      !fields?.start_date &&
                      !fields?.end_date &&
                      !(ready && !available)
                    }
                    today={today}
                    busy={busy.data}
                    value={period}
                    startError={fields?.start_date?.join(' ')}
                    endError={fields?.end_date?.join(' ')}
                    onChange={(next) => {
                      resetSubmissionError()
                      setMinSummaryHeight(0)
                      setPeriod(next)
                    }}
                  />
                )}
                {!online ? (
                  <Alert color="orange" role="alert">
                    Veza je prekinuta. Kad se veza obnovi, ponovno ćemo provjeriti termin i cijenu.
                  </Alert>
                ) : checking ? (
                  <Group gap="xs" role="status" c="dimmed">
                    <Loader size="xs" />
                    <Text size="sm">Provjera termina…</Text>
                  </Group>
                ) : (
                  available &&
                  !uncertain &&
                  !fields?.start_date &&
                  !fields?.end_date && (
                    <Group gap="xs" role="status" className={styles.available}>
                      <IconCircleCheck size={18} aria-hidden />
                      <Text size="sm" fw={600}>
                        Termin je dostupan.
                      </Text>
                    </Group>
                  )
                )}
                {ready && !available && (
                  <Alert role="alert" color="red">
                    Termin nije dostupan. Odaberite drugi termin.
                  </Alert>
                )}
              </Stack>
            </Card>
            <Card>
              <Stack gap="md">
                <div>
                  <Title order={2} size="h3">
                    Luka preuzimanja
                  </Title>
                  <Group gap="xs" mt="xs" wrap="nowrap">
                    <IconMapPin className={styles.icon} aria-hidden />
                    <Text>
                      <strong>{vessel.home_port.name}</strong>
                    </Text>
                  </Group>
                </div>
                <TextInput
                  label="Broj putnika"
                  description={formatCapacity(max_people)}
                  className={styles.people}
                  leftSection={<IconUsers className={styles.icon} aria-hidden />}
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
                    // Passenger count does not affect the quote or the pending price confirmation.
                    if (!overlap && !changed) resetSubmissionError()
                    setPeople(event.currentTarget.value)
                  }}
                />
                <Stack gap="xs">
                  <Divider />
                  <Title order={2} size="h3">
                    Dodatne usluge
                  </Title>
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
                        errorId={fields?.services ? serviceErrorId : undefined}
                        hideSelectedPrices={
                          stalePrices || changed || (submit.isPending && !showBreakdown)
                        }
                        onChange={(next) => {
                          if (!overlap) resetSubmissionError()
                          // Keep the viewport anchored when removing rows at the bottom of the page.
                          const rect = summary.current?.getBoundingClientRect()
                          if (rect) {
                            setMinSummaryHeight(
                              Math.max(0, Math.min(rect.height, window.innerHeight - rect.top)),
                            )
                          }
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
                      <Stack gap="xs" align="start">
                        Odabrana usluga više nije dostupna.
                        <Button
                          variant="subtle"
                          px="xs"
                          className={styles.remove}
                          mih={44}
                          onClick={() => {
                            if (!overlap) resetSubmissionError()
                            setIds(
                              ids.filter((key) =>
                                services.data.some((service) => service.id === key),
                              ),
                            )
                          }}
                        >
                          Ukloni nedostupne usluge
                        </Button>
                      </Stack>
                    </Alert>
                  )}
                  {fields?.services && (
                    <Text id={serviceErrorId} role="alert" c="red.9" tabIndex={-1} data-feedback>
                      {fields.services.join(' ')}
                    </Text>
                  )}
                </Stack>
              </Stack>
            </Card>
          </div>
          {canQuote && quote.isError && !quoteError && (
            <LoadError retry={quote.refetch} pending={quote.isFetching} />
          )}
          {validation && (general || !Object.keys(fields ?? {}).length) && (
            <Alert color="red" role="alert" tabIndex={-1} data-feedback>
              {general || validation.message}
            </Alert>
          )}
          {uncertain ? (
            <UnknownOutcomeAlert />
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
          {submit.isError && offeredTotal && (
            <Alert color="orange" role="alert" tabIndex={-1} data-feedback>
              Cijena se promijenila s {formatPrice(submit.variables.expected_total)} na{' '}
              <strong>{formatPrice(offeredTotal)}</strong>. Za slanje zahtjeva potvrdite novi iznos.
            </Alert>
          )}
          <div
            ref={summary}
            style={{ minHeight: checking || showBreakdown ? minSummaryHeight : 0 }}
          >
            <Paper className={styles.summary} bg="blue.0" p="md" radius="md" withBorder>
              <Stack gap="xs" aria-live="polite">
                <Title order={2} size="h3">
                  Procjena troškova
                </Title>
                {(showBreakdown || (checking && !total)) && (
                  <PriceBreakdown
                    quote={showBreakdown ? quote.data : null}
                    services={selected}
                    itemize={!stalePrices}
                  />
                )}
                <Text className={styles.total} size="xl" fw={700} c="blue.9">
                  Ukupno{' '}
                  {checking && !total ? (
                    <Text component="span" c="gray.7" size="sm">
                      Izračun iznosa…
                    </Text>
                  ) : (
                    <span>{total ? formatPrice(total) : '—'}</span>
                  )}
                </Text>
                {!online && !submit.isPending ? (
                  <Text c="gray.8" size="sm">
                    Za slanje zahtjeva potrebna je internetska veza.
                  </Text>
                ) : (
                  !total &&
                  !checking && (
                    <Text c="gray.7" size="sm">
                      Iznos se prikazuje za dostupan termin.
                    </Text>
                  )
                )}
              </Stack>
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
                  : offeredTotal
                    ? 'Potvrdi iznos i pošalji'
                    : 'Pošalji zahtjev'}
              </Button>
            </Paper>
          </div>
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
      {!valid || (!vessel.data && isMissing(vessel.error)) ? (
        <Stack gap="md">
          <Title order={1}>Zahtjev za rezervaciju</Title>
          <Alert role="alert">Traženi podaci nisu dostupni.</Alert>
        </Stack>
      ) : vessel.isPending ? (
        <Stack gap="md">
          <Title order={1}>Zahtjev za rezervaciju</Title>
          <PageLoader />
        </Stack>
      ) : !vessel.data ? (
        <Stack gap="md">
          <Title order={1}>Zahtjev za rezervaciju</Title>
          <LoadError retry={vessel.refetch} pending={vessel.isFetching} />
        </Stack>
      ) : (
        <ReservationForm
          key={`${user?.id}-${key}`}
          vessel={vessel.data}
          vesselError={vessel.error}
        />
      )}
    </Container>
  )
}
