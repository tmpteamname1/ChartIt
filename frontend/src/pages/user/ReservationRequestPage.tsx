import {
  Alert,
  Button,
  Card,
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
import {
  skipToken,
  useIsFetching,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { type ComponentProps, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigationType, useParams } from 'react-router'
import { authKeys } from '../../api/auth'
import { catalogKeys, getVessel, type VesselDetail } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  type MyReservation,
  type BusyPeriod,
  createReservationRequest,
  getBusyPeriods,
  getQuote,
  getVesselServices,
  invalidateBooking,
  reservationKeys,
} from '../../api/reservations'
import { useAuth } from '../../auth/AuthContext'
import { OfferReview } from '../../components/OfferReview'
import { offerConflict, reviewedOffer, useOfferReview } from '../../components/useOfferReview'
import PageLoader from '../../components/PageLoader'
import { ServiceChoices } from '../../components/ServiceChoices'
import { RentalPeriodPicker } from '../../components/RentalPeriodPicker'
import { formatCapacity, formatDateRange, formatPrice } from '../../utils/format'
import { servicePricesMatch } from '../../utils/quote'
import { conflict, extendedLimit, lastReturn, todayInZagreb } from '../../utils/rentalPeriod'
import {
  clearReservationDraft,
  requestDraftKey,
  loadRequestDraft,
  storeRequestDraft,
  updateLinkedDrafts,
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

function useSubmitReservation(id: number, userId: number, draftId: string, period: BusyPeriod) {
  const client = useQueryClient()
  // Back/Forward can unmount the submitting form while the request is in flight.
  const key = [
    ...reservationKeys.my(),
    'submission',
    userId,
    id,
    draftId,
    period.start_date,
    period.end_date,
  ]
  type Outcome =
    | 'pending'
    | 'uncertain'
    | 'editable'
    | { reservation: MyReservation }
    | { validation: ApiError; people: number; services: number[] }
  const { data: outcome } = useQuery<Outcome>({ queryKey: key, queryFn: skipToken })
  function publish(submitted: BusyPeriod, result: Outcome) {
    const state =
      result === 'pending' || result === 'uncertain'
        ? 'uncertain'
        : typeof result === 'object' && 'reservation' in result
          ? 'sent'
          : 'editable'
    updateLinkedDrafts(userId, id, draftId, submitted, state)
    client.setQueryData<Outcome>(key, result)
  }
  const submit = useMutation({
    mutationFn: createReservationRequest,
    onMutate: (submitted) => publish(submitted, 'pending'),
    retry: false,
    // An offline submission must fail visibly, never resume silently on reconnect.
    networkMode: 'always',
    onSuccess: (reservation, submitted) => {
      publish(submitted, { reservation })
      invalidateBooking(client, id)
    },
    onError: (error, submitted) => {
      if (error instanceof ApiError && error.status === 400) {
        publish(submitted, {
          validation: error,
          people: submitted.number_of_people,
          services: submitted.services ?? [],
        })
      } else {
        publish(submitted, isUnknownOutcome(error) ? 'uncertain' : 'editable')
      }
      if (error instanceof ApiError && (error.status === 403 || error.code === 'account_changed')) {
        void client.invalidateQueries({ queryKey: authKeys.me() })
      } else if (isUnknownOutcome(error)) {
        // The server may have saved the request before the response was lost.
        invalidateBooking(client, id)
      } else if (offerConflict(error) || (error instanceof ApiError && error.errors?.services)) {
        void client.invalidateQueries({ queryKey: catalogKeys.vessel(id) })
        void client.invalidateQueries({ queryKey: reservationKeys.vesselServices(id) })
        void client.invalidateQueries({ queryKey: reservationKeys.quotes(id) })
      } else if (error instanceof ApiError && error.code === 'period_unavailable') {
        void client.invalidateQueries({ queryKey: reservationKeys.quotes(id), refetchType: 'none' })
        void client.invalidateQueries({ queryKey: reservationKeys.busyPeriods(id) })
      }
    },
  })
  const rejected = typeof outcome === 'object' && 'validation' in outcome ? outcome : undefined
  const confirmed =
    typeof outcome === 'object' && 'reservation' in outcome ? outcome.reservation : submit.data
  function reset() {
    if (rejected) client.setQueryData<Outcome>(key, 'editable')
    submit.reset()
  }
  return { submit, outcome, rejected, confirmed, reset }
}

function ReservationForm({
  vessel,
  vesselError,
  userId,
  refreshing,
  retryVessel,
}: {
  retryVessel: () => void
  vessel: VesselDetail
  vesselError: unknown
  userId: number
  refreshing: boolean
}) {
  const { id, max_people } = vessel
  const { state, key } = useLocation()
  // React Router gives direct page loads the same "default" key. Keep a distinct
  // identifier on that history entry so reloads, Back and Forward find the same form.
  const [entry] = useState<string>(() =>
    key === 'default'
      ? (window.history.state?.requestEntry ?? String(performance.timeOrigin))
      : key,
  )
  const draftKey = requestDraftKey(userId, id, entry)
  const peopleId = useId()
  const navigationType = useNavigationType()
  const today = todayInZagreb()
  // Router state survives refresh. Use it only on a fresh transition from the details page.
  const [draft] = useState(() => {
    const incoming =
      navigationType === 'PUSH' && state?.ownerId === userId
        ? parseReservationDraft(state.draft, today)
        : null
    const selection = incoming ?? readReservationDraft(id, today)
    if (!selection) return loadRequestDraft(draftKey, today)
    // Only the explicit return from this form may resume its passenger count and offer.
    const saved =
      incoming && typeof state.resumeEntry === 'string'
        ? loadRequestDraft(requestDraftKey(userId, id, state.resumeEntry), today)
        : null
    const samePeriod =
      saved && selection.start_date === saved.start_date && selection.end_date === saved.end_date
    const previous = samePeriod ? saved.offer : undefined
    // Keep an earlier warning on return, including any services added on the details page.
    const offer =
      previous && selection.offer
        ? {
            ...previous,
            services: [
              ...previous.services,
              ...selection.offer.services.filter(
                (item) => !previous.services.some((old) => old.id === item.id),
              ),
            ],
          }
        : selection.offer
    return {
      ...selection,
      people: samePeriod ? saved.people : '',
      draftId: samePeriod ? saved.draftId : undefined,
      uncertain: !!(samePeriod && saved.uncertain),
      offer,
      reviewRequired: !offer || !!(samePeriod && saved.reviewRequired),
    }
  })
  const [period, setPeriod] = useState({
    start_date: draft?.start_date ?? '',
    end_date: draft?.end_date ?? '',
  })
  const [ids, setIds] = useState(draft?.services ?? [])
  const { online } = useNetwork()
  const serviceErrorId = useId()
  const [people, setPeople] = useState(draft?.people ?? '')
  const form = useRef<HTMLFormElement>(null)
  const summary = useRef<HTMLDivElement>(null)
  const [minSummaryHeight, setMinSummaryHeight] = useState(0)
  const sending = useRef(false)

  useLayoutEffect(() => {
    clearReservationDraft(id)
    if (key === 'default' && !window.history.state?.requestEntry) {
      window.history.replaceState({ ...window.history.state, requestEntry: entry }, '')
    }
  }, [id, key, entry])

  // Keep the incoming date range editable even while replacing the pickup date.
  const busyUntil = extendedLimit(today, draft ?? { start_date: '', end_date: '' })
  const untilParam = busyUntil > lastReturn(today) ? busyUntil : undefined

  const busy = useQuery({
    queryKey: reservationKeys.busyPeriods(id, untilParam),
    queryFn: ({ signal }) => getBusyPeriods(id, signal, untilParam),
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

  const checkingSession = useIsFetching({ queryKey: authKeys.me() }) > 0
  const [draftId] = useState(
    () => draft?.draftId ?? crypto.getRandomValues(new Uint32Array(4)).join('-'),
  )
  const { submit, outcome, rejected, confirmed, reset } = useSubmitReservation(
    id,
    userId,
    draftId,
    period,
  )
  const stalePrices =
    canQuote && quote.isSuccess && quote.data.available && !servicePricesMatch(quote.data, selected)
  const refreshServices = services.refetch
  useEffect(() => {
    if (stalePrices) void refreshServices()
  }, [stalePrices, quote.dataUpdatedAt, refreshServices])

  const offer =
    canQuote && quote.isSuccess && quote.data.available && !stalePrices
      ? reviewedOffer(vessel, quote.data, selected)
      : undefined
  // The port and checked services are visible even when the quote fails or is pending.
  // Remember those terms immediately, but only submit a successfully quoted offer.
  const visibleTerms = offer ?? reviewedOffer(vessel, undefined, selected)
  const { baseline, changed: offerUpdated } = useOfferReview(id, visibleTerms, draft?.offer)
  const reviewRequired = !!draft?.reviewRequired
  const uncertain =
    outcome === 'uncertain' ||
    (outcome === 'pending' && !submit.isPending) ||
    (outcome === undefined && !!draft?.uncertain)
  useEffect(() => {
    if (!confirmed)
      storeRequestDraft(draftKey, {
        ...period,
        services: ids,
        people,
        draftId,
        uncertain: uncertain || submit.isPending,
        offer: baseline,
        reviewRequired,
      })
  }, [
    draftKey,
    draftId,
    period,
    ids,
    people,
    uncertain,
    baseline,
    reviewRequired,
    submit.isPending,
    confirmed,
  ])

  useEffect(() => {
    if ((!submit.isError && !rejected) || uncertain || !form.current) return
    focusFeedback(
      form.current.querySelector<HTMLElement>(
        '[aria-invalid="true"]:not(:disabled), [data-feedback]',
      ),
    )
  }, [submit.isError, submit.error, rejected, uncertain])

  if (confirmed) return <Confirmation reservation={confirmed} />
  if (
    [vesselError, busy.error, services.error, canQuote && quote.error, submit.error].some(isMissing)
  ) {
    return (
      <Stack gap="md">
        <Title order={1}>Zahtjev za rezervaciju</Title>
        {uncertain && <UnknownOutcomeAlert />}
        <Alert role="alert">Traženi podaci nisu dostupni.</Alert>
        <Button component={Link} to="/">
          Pretraži plovila
        </Button>
      </Stack>
    )
  }

  const error = rejected?.validation ?? (submit.error instanceof ApiError ? submit.error : null)
  const overlap = error?.code === 'period_unavailable'
  const changed = offerConflict(error) || (!!offer && (offerUpdated || reviewRequired))
  const quoteError =
    canQuote && quote.error instanceof ApiError && quote.error.status === 400 ? quote.error : null
  const validation = error?.status === 400 ? error : quoteError
  // A linked history entry may already contain corrections when the response arrives.
  const fields = { ...validation?.errors }
  let staleFeedback = false
  if (rejected) {
    const peopleChanged = rejected.people !== Number(people)
    const servicesChanged =
      rejected.services.length !== ids.length || rejected.services.some((id) => !ids.includes(id))
    if (peopleChanged || servicesChanged) {
      staleFeedback = true
      if (peopleChanged) delete fields.number_of_people
      if (servicesChanged) delete fields.services
    }
  }
  const general = Object.entries(fields)
    .filter(([key]) => !['start_date', 'end_date', 'number_of_people', 'services'].includes(key))
    .flatMap(([, messages]) => messages)
    .join(' ')
  const validPeople = /^\d+$/.test(people) && Number(people) >= 1 && Number(people) <= max_people
  const peopleError = !people
    ? undefined
    : validPeople
      ? fields?.number_of_people?.join(' ')
      : `Unesite cijeli broj od 1 do ${max_people}.`
  // Changing a service can also change availability. Wait for all three checks.
  const ready =
    online &&
    !refreshing &&
    canQuote &&
    quote.isSuccess &&
    quote.fetchStatus === 'idle' &&
    busy.fetchStatus === 'idle' &&
    services.fetchStatus === 'idle'
  const available = ready && quote.data.available
  const checking = online && canQuote && !ready && !quote.isError
  const total = submit.isPending
    ? submit.variables.expected_total
    : available && !overlap && !uncertain
      ? quote.data.total
      : null
  const showBreakdown = !!total && quote.isSuccess && total === quote.data.total
  const canSubmit =
    available &&
    !!offer &&
    !!total &&
    validPeople &&
    !checkingSession &&
    !submit.isPending &&
    !vesselError

  function resetSubmissionError() {
    // Editing the form cannot resolve a request whose outcome is still unknown.
    if (!uncertain) reset()
  }

  function send() {
    if (!canSubmit || !offer || !total || sending.current) return
    sending.current = true
    submit.mutate(
      {
        ...request,
        expected_customer_id: userId,
        number_of_people: Number(people),
        expected_total: total,
        expected_offer: offer,
      },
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
            <Button
              component={Link}
              to={`/plovila/${id}`}
              state={{ reservationDraft: { ...request, ownerId: userId }, requestEntry: entry }}
              variant="subtle"
              px="xs"
            >
              ← Natrag na plovilo
            </Button>
            <Title order={1}>Zahtjev za rezervaciju</Title>
            <Group gap="xs" mt="xs" wrap="nowrap">
              <IconSailboat className={styles.icon} aria-hidden />
              <Text size="lg">
                <strong>{vessel.name}</strong> · {vessel.company.name}
              </Text>
            </Group>
          </div>
          <div className={styles.layout}>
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
                  {uncertain ? (
                    <Text>{formatDateRange(period.start_date, period.end_date)}</Text>
                  ) : busy.isPending ? (
                    online && <PageLoader />
                  ) : busy.isError ? (
                    <LoadError retry={busy.refetch} pending={busy.isFetching} />
                  ) : (
                    <RequestCalendar
                      key={overlap ? period.start_date : undefined}
                      collapsible={
                        !overlap &&
                        validPeriod &&
                        !fields?.start_date &&
                        !fields?.end_date &&
                        !(ready && !available)
                      }
                      today={today}
                      busy={busy.data}
                      value={period}
                      maxDate={busyUntil}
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
                      Veza je prekinuta. Kad se veza obnovi, ponovno ćemo provjeriti termin i
                      cijenu.
                    </Alert>
                  ) : checking ? (
                    <Group gap="xs" role="status" c="dimmed">
                      <Loader size="xs" />
                      <Text size="sm">Provjera termina…</Text>
                    </Group>
                  ) : (
                    available &&
                    !overlap &&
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
                  {ready && !available && !overlap && !uncertain && (
                    <Alert role="alert" color="red">
                      Termin nije dostupan. Odaberite drugi termin.
                    </Alert>
                  )}
                </Stack>
              </Card>
              <Card className={styles.extras}>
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
                    id={peopleId}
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
                      if (!overlap && !offerConflict(error)) resetSubmissionError()
                      setPeople(event.currentTarget.value)
                    }}
                  />
                  <Stack gap="xs">
                    <Divider />
                    <Title order={2} size="h3">
                      Dodatne usluge ({selected.length})
                    </Title>
                    {!!services.data?.length && !uncertain && (
                      <Text className={styles.mobileTotal} hiddenFrom="sm" aria-live="polite">
                        Procjena cijene · {total ? formatPrice(total) : checking ? 'Izračun…' : '—'}
                      </Text>
                    )}
                    {services.isPending ? (
                      online && <PageLoader />
                    ) : services.isError ? (
                      <LoadError retry={services.refetch} pending={services.isFetching} />
                    ) : services.data.length === 0 ? (
                      <Text>Nema dodatnih usluga.</Text>
                    ) : (
                      <Stack
                        gap="xs"
                        role="group"
                        aria-label="Odabir dodatnih usluga"
                        className={styles.serviceList}
                      >
                        <ServiceChoices
                          services={services.data}
                          ids={ids}
                          errorId={fields?.services ? serviceErrorId : undefined}
                          hideSelectedPrices={stalePrices || (submit.isPending && !showBreakdown)}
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
                      </Stack>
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
            <Stack gap="md" className={styles.review}>
              {!!vesselError && (
                <LoadError
                  message="Podatke plovila nije moguće osvježiti."
                  retry={retryVessel}
                  pending={refreshing}
                />
              )}
              {canQuote && quote.isError && !quoteError && (
                <LoadError retry={quote.refetch} pending={quote.isFetching} />
              )}
              {validation && (general || !Object.keys(fields).length) && (
                <Alert color="red" role="alert" tabIndex={-1} data-feedback>
                  {general ||
                    (staleFeedback
                      ? 'Zahtjev nije spremljen. Provjerite trenutačni unos i pokušajte ponovno.'
                      : validation.message)}
                </Alert>
              )}
              {uncertain ? (
                <UnknownOutcomeAlert />
              ) : (
                submit.isError &&
                !overlap &&
                !offerConflict(error) &&
                error?.status !== 400 && (
                  <Alert color="red" role="alert" tabIndex={-1} data-feedback>
                    {error?.message || 'Slanje nije uspjelo.'}
                  </Alert>
                )
              )}
              {stalePrices && !services.isFetching && (
                <LoadError
                  message="Cijene usluga nisu usklađene. Osvježite ponudu."
                  retry={() => {
                    void services.refetch()
                    void quote.refetch()
                  }}
                  pending={quote.isFetching}
                />
              )}
              <div
                ref={summary}
                style={{ minHeight: checking || showBreakdown ? minSummaryHeight : 0 }}
              >
                <Paper className={styles.summary} bg="blue.0" p="md" radius="md" withBorder>
                  <Stack gap="xs" aria-live="polite">
                    <Title order={2} size="h3">
                      Procjena cijene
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
                      !uncertain &&
                      !checking && (
                        <Text c="gray.7" size="sm">
                          Iznos se prikazuje za dostupan termin.
                        </Text>
                      )
                    )}
                  </Stack>
                  <Stack gap="xs">
                    {reviewRequired &&
                      !offerUpdated &&
                      !offerConflict(error) &&
                      offer &&
                      total &&
                      !submit.isPending && (
                        <Alert color="orange" role="alert">
                          Prethodnu ponudu nije moguće usporediti. Prije slanja provjerite luku,
                          usluge i cijenu.
                        </Alert>
                      )}
                    {(offerUpdated || offerConflict(error)) &&
                      offer &&
                      total &&
                      !submit.isPending && (
                        <OfferReview
                          previous={
                            (offerConflict(error) ? submit.variables?.expected_offer : undefined) ??
                            baseline ??
                            offer
                          }
                          focusOnMount={offerConflict(error)}
                          current={offer}
                        />
                      )}
                    {!validPeople && (
                      <Text
                        component="a"
                        href={'#' + peopleId}
                        onClick={(event) => {
                          event.preventDefault()
                          focusFeedback(document.getElementById(peopleId))
                        }}
                        c={people ? 'red.9' : 'blue.9'}
                        size="sm"
                        td="underline"
                      >
                        Unesite broj putnika od 1 do {max_people}.
                      </Text>
                    )}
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
                        : changed && total
                          ? 'Potvrdi ponudu i pošalji'
                          : 'Pošalji zahtjev'}
                    </Button>
                  </Stack>
                </Paper>
              </div>
            </Stack>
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
    <Container size="lg" px={0} style={{ overflowWrap: 'anywhere' }}>
      {!valid || (!vessel.data && isMissing(vessel.error)) ? (
        <Stack gap="md">
          <Title order={1}>Zahtjev za rezervaciju</Title>
          <Alert role="alert">Traženi podaci nisu dostupni.</Alert>
          <Button component={Link} to="/">
            Pretraži plovila
          </Button>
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
        user && (
          <ReservationForm
            userId={user.id}
            refreshing={vessel.isFetching}
            retryVessel={() => void vessel.refetch()}
            key={`${user.id}-${key}`}
            vessel={vessel.data}
            vesselError={vessel.error}
          />
        )
      )}
    </Container>
  )
}
