import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Container,
  EmptyState,
  Group,
  Loader,
  Modal,
  NumberInput,
  Pagination,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { IconAlertTriangle, IconCalendar, IconListDetails } from '@tabler/icons-react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'
import { useAuth } from '../../auth/AuthContext'
import { PAGE_SIZE } from '../../api/catalog'
import { ApiError, toQueryString } from '../../api/client'
import {
  cancelCompanyReservation,
  createCompanyReservation,
  getCompanyReservationVessels,
  getCompanyReservations,
  getQuote,
  getVesselServices,
  invalidateBooking,
  lookupCustomer,
  reservationKeys,
  RESERVATION_STATUS_LABELS,
  type CompanyReservation,
  type CompanyReservationCreate,
  type CompanyReservationFilters,
  type CustomerLookup,
  type QuoteParams,
  type ReservationStatus,
} from '../../api/reservations'
import { LoadError } from '../../components/LoadError'
import { formatDateRange, formatPrice } from '../../utils/format'
import { todayInZagreb } from '../../utils/rentalPeriod'

const STATUS_OPTIONS = Object.entries(RESERVATION_STATUS_LABELS).map(([value, label]) => ({
  value,
  label,
}))

function isReservationStatus(value: string | null): value is ReservationStatus {
  return value !== null && Object.hasOwn(RESERVATION_STATUS_LABELS, value)
}

function positiveInteger(value: string | null): number | undefined {
  if (!value || !/^[1-9]\d*$/.test(value)) return undefined
  const number = Number(value)
  return Number.isSafeInteger(number) ? number : undefined
}

function isDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function isNetworkFailure(error: unknown) {
  return error instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine)
}

function reservationActionError(error: unknown, action: 'save' | 'cancel', startedOnline = false) {
  if (
    (error instanceof TypeError && startedOnline) ||
    (error instanceof ApiError && error.status >= 500)
  ) {
    return action === 'save'
      ? 'Odgovor poslužitelja nije stigao pa ne možemo potvrditi je li rezervacija spremljena. Provjerite popis rezervacija tvrtke prije ponovnog slanja; uneseni podaci su sačuvani.'
      : 'Odgovor poslužitelja nije stigao pa ne možemo potvrditi je li rezervacija otkazana. Provjerite popis rezervacija tvrtke prije ponovnog slanja; razlog je sačuvan.'
  }
  if (isNetworkFailure(error)) {
    return action === 'save'
      ? 'Mrežna veza je prekinuta. Zahtjev nije poslan. Podaci su sačuvani; vratite vezu i pokušajte ponovno.'
      : 'Mrežna veza je prekinuta. Zahtjev nije poslan. Razlog je sačuvan; vratite vezu i pokušajte ponovno.'
  }
  if (error instanceof Error) return error.message
  return action === 'save'
    ? 'Rezervaciju nije moguće spremiti. Pokušajte ponovno.'
    : 'Otkazivanje nije uspjelo. Pokušajte ponovno.'
}

function readFilters(params: URLSearchParams): CompanyReservationFilters {
  const statusValue = params.get('status')
  const fromValue = params.get('start_date_from')
  const toValue = params.get('start_date_to')
  const from = isDate(fromValue) ? fromValue : undefined
  const to = isDate(toValue) ? toValue : undefined
  const reversed = from && to && from > to

  return {
    status: isReservationStatus(statusValue) ? statusValue : undefined,
    vessel: positiveInteger(params.get('vessel')),
    start_date_from: reversed ? undefined : from,
    start_date_to: reversed ? undefined : to,
  }
}

function readPage(params: URLSearchParams): number {
  return positiveInteger(params.get('page')) ?? 1
}

function statusColor(status: ReservationStatus): string {
  if (status === 'CONFIRMED') return 'teal'
  if (status === 'REQUESTED') return 'blue'
  if (status === 'REJECTED' || status === 'CANCELLED') return 'gray'
  return 'violet'
}

function customerName(customer: CustomerLookup): string {
  return `${customer.first_name} ${customer.last_name}`
}

function feedbackFor(error: unknown, fields: string[]): string | undefined {
  if (!(error instanceof ApiError)) return undefined
  for (const field of fields) {
    const messages = error.errors?.[field]
    if (messages?.length) return messages.join(' ')
  }
  return undefined
}

function ReservationStatusBadge({ status }: { status: ReservationStatus }) {
  return (
    <Badge color={statusColor(status)} variant="light" tt="none" fw={500} miw="max-content">
      {RESERVATION_STATUS_LABELS[status]}
    </Badge>
  )
}

function ReservationSummary({ reservation }: { reservation: CompanyReservation }) {
  return (
    <Paper withBorder p="md">
      <Group justify="space-between" align="center" gap="md" wrap="wrap">
        <div>
          <Text fw={700}>
            Odabrano #{reservation.id} · {reservation.vessel.name}
          </Text>
          <Text size="sm" c="dimmed">
            {customerName(reservation.customer)} ·{' '}
            {formatDateRange(reservation.start_date, reservation.end_date)} ·{' '}
            {RESERVATION_STATUS_LABELS[reservation.status]}
          </Text>
        </div>
        <Button
          component={Link}
          to={`/tvrtka/rezervacije/${reservation.id}`}
          variant="light"
          mih={44}
        >
          Otvori rezervaciju
        </Button>
      </Group>
    </Paper>
  )
}

function ReservationRows({
  reservations,
  selectedId,
  onSelect,
}: {
  reservations: CompanyReservation[]
  selectedId: number | null
  onSelect: (id: number) => void
}) {
  return (
    <Table visibleFrom="md" highlightOnHover aria-label="Rezervacije tvrtke">
      <Table.Thead>
        <Table.Tr>
          <Table.Th aria-label="Odabir" />
          <Table.Th>Rezervacija</Table.Th>
          <Table.Th>Plovilo</Table.Th>
          <Table.Th>Korisnik</Table.Th>
          <Table.Th>Termin najma</Table.Th>
          <Table.Th>Status</Table.Th>
          <Table.Th ta="right">Detalji</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {reservations.map((reservation) => (
          <Table.Tr key={reservation.id} bg={selectedId === reservation.id ? 'blue.0' : undefined}>
            <Table.Td>
              <Checkbox
                checked={selectedId === reservation.id}
                aria-label={`Odaberi rezervaciju #${reservation.id}`}
                onChange={() => onSelect(reservation.id)}
              />
            </Table.Td>
            <Table.Th scope="row">#{reservation.id}</Table.Th>
            <Table.Td>{reservation.vessel.name}</Table.Td>
            <Table.Td>{customerName(reservation.customer)}</Table.Td>
            <Table.Td style={{ whiteSpace: 'nowrap' }}>
              {formatDateRange(reservation.start_date, reservation.end_date)}
            </Table.Td>
            <Table.Td>
              <ReservationStatusBadge status={reservation.status} />
            </Table.Td>
            <Table.Td ta="right">
              <Button
                component={Link}
                to={`/tvrtka/rezervacije/${reservation.id}`}
                variant="subtle"
                mih={44}
                aria-label={`Otvori rezervaciju #${reservation.id}`}
              >
                Otvori →
              </Button>
            </Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  )
}

function ReservationCards({
  reservations,
  selectedId,
  onSelect,
}: {
  reservations: CompanyReservation[]
  selectedId: number | null
  onSelect: (id: number) => void
}) {
  return (
    <SimpleGrid hiddenFrom="md" cols={{ base: 1, sm: 2 }}>
      {reservations.map((reservation) => (
        <Card
          key={reservation.id}
          withBorder
          bg={selectedId === reservation.id ? 'blue.0' : undefined}
        >
          <Stack gap="sm">
            <Group justify="space-between" align="flex-start" wrap="nowrap">
              <Text fw={700}>Rezervacija #{reservation.id}</Text>
              <ReservationStatusBadge status={reservation.status} />
            </Group>
            <div>
              <Text>{reservation.vessel.name}</Text>
              <Text size="sm" c="dimmed">
                {customerName(reservation.customer)}
              </Text>
              <Text size="sm" c="dimmed">
                {formatDateRange(reservation.start_date, reservation.end_date)}
              </Text>
            </div>
            <Group grow>
              <Button
                variant={selectedId === reservation.id ? 'filled' : 'light'}
                onClick={() => onSelect(reservation.id)}
                mih={44}
              >
                {selectedId === reservation.id ? 'Odabrano' : 'Odaberi'}
              </Button>
              <Button
                component={Link}
                to={`/tvrtka/rezervacije/${reservation.id}`}
                variant="subtle"
                mih={44}
              >
                Otvori →
              </Button>
            </Group>
          </Stack>
        </Card>
      ))}
    </SimpleGrid>
  )
}

export default function CompanyReservationsPage() {
  const { user } = useAuth()
  return <CompanyReservationsContent key={user?.id ?? 'anonymous'} />
}

function CompanyReservationsContent() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [addOpened, setAddOpened] = useState(false)
  const [cancelForId, setCancelForId] = useState<number | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [customer, setCustomer] = useState<CustomerLookup | null>(null)
  const [vesselValue, setVesselValue] = useState<string | null>(null)
  const [people, setPeople] = useState<string | number>(1)
  const [rentalPeriod, setRentalPeriod] = useState<[string | null, string | null]>([null, null])
  const [serviceIds, setServiceIds] = useState<number[]>([])
  const [feedback, setFeedback] = useState<string | null>(null)
  const [cancelFeedback, setCancelFeedback] = useState<string | null>(null)
  const lookupSequence = useRef(0)
  const lookupAbort = useRef<AbortController | null>(null)
  const queryClient = useQueryClient()

  const filters = readFilters(searchParams)
  const page = readPage(searchParams)
  const listQuery = useQuery({
    queryKey: reservationKeys.companyList(filters, page),
    queryFn: ({ signal }) => getCompanyReservations(filters, page, signal),
    placeholderData: keepPreviousData,
    retry: false,
  })
  const vesselsQuery = useQuery({
    queryKey: reservationKeys.companyVessels(),
    queryFn: ({ signal }) => getCompanyReservationVessels(signal),
    retry: false,
  })

  const vesselId = vesselValue ? Number(vesselValue) : undefined
  const selectedVessel = vesselsQuery.data?.find((vessel) => vessel.id === vesselId)
  const servicesQuery = useQuery({
    queryKey: vesselId
      ? reservationKeys.vesselServices(vesselId)
      : [...reservationKeys.all, 'vessel-services', null],
    queryFn: ({ signal }) => getVesselServices(vesselId!, signal),
    enabled: addOpened && vesselId !== undefined,
    retry: false,
  })
  const [startDate, endDate] = rentalPeriod
  const validRentalPeriod =
    !!startDate && !!endDate && startDate >= todayInZagreb() && endDate > startDate
  const quoteParams: QuoteParams | undefined =
    vesselId !== undefined && validRentalPeriod && servicesQuery.isSuccess
      ? { vessel: vesselId, start_date: startDate!, end_date: endDate!, services: serviceIds }
      : undefined
  const quoteQuery = useQuery({
    queryKey: quoteParams
      ? reservationKeys.quote(quoteParams)
      : [...reservationKeys.all, 'quote', vesselId ?? null, startDate, endDate, serviceIds],
    queryFn: ({ signal }) => getQuote(quoteParams!, signal),
    enabled: addOpened && quoteParams !== undefined,
    retry: false,
  })

  const lookup = useMutation({
    mutationFn: ({ email, signal }: { email: string; signal: AbortSignal }) =>
      lookupCustomer(email, signal),
    retry: false,
  })
  const create = useMutation({
    mutationFn: ({
      startedOnline: _startedOnline,
      ...reservation
    }: CompanyReservationCreate & { startedOnline: boolean }) =>
      createCompanyReservation(reservation),
    networkMode: 'always',
    retry: false,
    onSuccess: (reservation) => {
      invalidateBooking(queryClient, reservation.vessel.id)
    },
    onError: (error, variables) => {
      if (
        (error instanceof TypeError && variables.startedOnline) ||
        (error instanceof ApiError && error.status >= 500)
      ) {
        invalidateBooking(queryClient, variables.vessel)
      }
      if (
        error instanceof ApiError &&
        error.code === 'period_unavailable' &&
        vesselId !== undefined
      ) {
        void queryClient.invalidateQueries({ queryKey: reservationKeys.quotes(vesselId) })
      }
    },
  })
  const cancel = useMutation({
    mutationFn: ({
      id,
      reason,
    }: {
      id: number
      reason: string
      vesselId: number
      startedOnline: boolean
    }) => cancelCompanyReservation(id, reason),
    networkMode: 'always',
    retry: false,
    onSuccess: (reservation) => {
      invalidateBooking(queryClient, reservation.vessel.id)
    },
    onError: (error, variables) => {
      setCancelFeedback(reservationActionError(error, 'cancel', variables.startedOnline))
      if (error instanceof ApiError || (error instanceof TypeError && variables.startedOnline)) {
        invalidateBooking(queryClient, variables.vesselId)
      }
    },
  })

  const selectedReservation = listQuery.data?.results.find((item) => item.id === selectedId)
  const cancellationTarget = listQuery.data?.results.find((item) => item.id === cancelForId)
  useEffect(() => {
    if (cancelForId === null || cancellationTarget?.can_cancel) return
    // The refreshed API data invalidated this target, so discard its local cancellation draft.
    // oxlint-disable-next-line react/set-state-in-effect -- server refresh must close this stale dialog
    setCancelForId(null)
    setCancelReason('')
    cancel.reset()
  }, [cancelForId, cancellationTarget?.can_cancel, cancel])

  useEffect(
    () => () => {
      lookupSequence.current += 1
      lookupAbort.current?.abort()
    },
    [],
  )

  const pageCount = Math.ceil((listQuery.data?.count ?? 0) / PAGE_SIZE)
  const quote = quoteQuery.data
  const peopleNumber = typeof people === 'number' ? people : Number(people)
  const validPeople =
    selectedVessel !== undefined &&
    Number.isInteger(peopleNumber) &&
    peopleNumber >= 1 &&
    peopleNumber <= selectedVessel.max_people
  const canSave =
    customer !== null &&
    quote?.available === true &&
    quoteQuery.isSuccess &&
    !quoteQuery.isFetching &&
    validPeople &&
    !create.isPending

  function updateFilters(next: CompanyReservationFilters) {
    setSelectedId(null)
    setSearchParams(toQueryString(next))
  }

  function updatePeriodFilter(value: [string | null, string | null]) {
    updateFilters({
      ...filters,
      start_date_from: value[0] ?? undefined,
      start_date_to: value[1] ?? undefined,
    })
  }

  function chooseReservation(id: number) {
    setSelectedId((current) => (current === id ? null : id))
  }

  function clearAddForm() {
    stopCustomerLookup()
    setCustomerEmail('')
    setCustomer(null)
    setVesselValue(null)
    setPeople(1)
    setRentalPeriod([null, null])
    setServiceIds([])
    create.reset()
  }

  function openAddDialog() {
    clearAddForm()
    setFeedback(null)
    setAddOpened(true)
  }

  function closeAddDialog() {
    if (create.isPending) return
    stopCustomerLookup()
    setAddOpened(false)
  }

  function closeCancelDialog() {
    if (cancel.isPending) return
    setCancelForId(null)
    setCancelReason('')
    cancel.reset()
  }

  function openCancelDialog() {
    if (!selectedReservation?.can_cancel) return
    setCancelReason('')
    cancel.reset()
    setCancelForId(selectedReservation.id)
  }

  function stopCustomerLookup() {
    lookupSequence.current += 1
    lookupAbort.current?.abort()
    lookupAbort.current = null
    lookup.reset()
  }

  function searchCustomer() {
    const email = customerEmail.trim()
    lookupAbort.current?.abort()
    const controller = new AbortController()
    const requestId = ++lookupSequence.current
    lookupAbort.current = controller
    setCustomer(null)
    lookup.reset()
    create.reset()
    lookup.mutate(
      { email, signal: controller.signal },
      {
        onSuccess: (result) => {
          if (lookupSequence.current === requestId && !controller.signal.aborted)
            setCustomer(result)
        },
      },
    )
  }

  function saveReservation() {
    if (!canSave || !customer || vesselId === undefined || !quote) return
    create.mutate(
      {
        customer_email: customer.email,
        vessel: vesselId,
        number_of_people: peopleNumber,
        start_date: startDate!,
        end_date: endDate!,
        services: serviceIds,
        startedOnline: navigator.onLine,
      },
      {
        onSuccess: (reservation) => {
          setFeedback(
            `Rezervacija #${reservation.id} je spremljena. Korisnik će primiti obavijest e-poštom.`,
          )
          setAddOpened(false)
          clearAddForm()
        },
      },
    )
  }

  function cancelReservation() {
    if (
      !cancellationTarget?.can_cancel ||
      cancel.isPending ||
      listQuery.isFetching ||
      listQuery.isError
    ) {
      return
    }
    cancel.mutate(
      {
        id: cancellationTarget.id,
        reason: cancelReason.trim(),
        vesselId: cancellationTarget.vessel.id,
        startedOnline: navigator.onLine,
      },
      {
        onSuccess: (reservation) => {
          setFeedback(
            `Rezervacija #${reservation.id} je otkazana. Korisnik će primiti obavijest e-poštom.`,
          )
          setCancelFeedback(null)
          if (selectedId === reservation.id) setSelectedId(null)
          setCancelForId(null)
          setCancelReason('')
        },
      },
    )
  }

  if (
    page > 1 &&
    listQuery.error instanceof ApiError &&
    listQuery.error.status === 404 &&
    !listQuery.isFetching
  ) {
    return <Navigate replace to={'/tvrtka/rezervacije' + toQueryString(filters)} />
  }

  const data = listQuery.data
  const lookupOffline =
    lookup.isPaused || (typeof navigator !== 'undefined' && !navigator.onLine && lookup.isError)
  const customerLookupError =
    feedbackFor(lookup.error, ['email', 'customer_email']) ??
    (!lookupOffline && lookup.error instanceof Error ? lookup.error.message : undefined)
  const createError = create.error instanceof ApiError ? create.error : null
  const customerFieldError = feedbackFor(createError, ['customer_email']) ?? customerLookupError
  const startFieldError = feedbackFor(createError, ['start_date'])
  const endFieldError = feedbackFor(createError, ['end_date'])
  const peopleFieldError = feedbackFor(createError, ['number_of_people'])
  const vesselFieldError = feedbackFor(createError, ['vessel'])
  const servicesFieldError = feedbackFor(createError, ['services'])
  const otherCreateErrors = createError?.errors
    ? Object.entries(createError.errors)
        .filter(
          ([field]) =>
            ![
              'customer_email',
              'vessel',
              'start_date',
              'end_date',
              'number_of_people',
              'services',
            ].includes(field),
        )
        .flatMap(([, messages]) => messages)
        .join(' ')
    : ''
  const quoteFieldError = feedbackFor(quoteQuery.error, ['start_date', 'end_date', 'services'])
  const periodConflict = createError?.code === 'period_unavailable'
  const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())
  return (
    <Container size="xl" px={0}>
      <Stack gap="lg">
        <Group justify="space-between" align="center" gap="sm" wrap="wrap">
          <Title order={1}>Rezervacije tvrtke</Title>
          <Button onClick={openAddDialog} mih={44}>
            Dodaj rezervaciju
          </Button>
        </Group>

        {feedback && (
          <Alert color="teal" role="status" withCloseButton onClose={() => setFeedback(null)}>
            {feedback}
          </Alert>
        )}
        {cancelFeedback && (
          <Alert color="red" role="alert" withCloseButton onClose={() => setCancelFeedback(null)}>
            {cancelFeedback}
          </Alert>
        )}

        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }}>
          <Select
            label="Status"
            data={[{ value: '', label: 'Svi statusi' }, ...STATUS_OPTIONS]}
            value={filters.status ?? ''}
            allowDeselect={false}
            onChange={(value) =>
              updateFilters({ ...filters, status: isReservationStatus(value) ? value : undefined })
            }
          />
          <Select
            label="Plovilo"
            data={[
              { value: '', label: 'Sva plovila' },
              ...(vesselsQuery.data ?? []).map((vessel) => ({
                value: String(vessel.id),
                label: `${vessel.name} · ${vessel.home_port.name}`,
              })),
            ]}
            value={filters.vessel === undefined ? '' : String(filters.vessel)}
            allowDeselect={false}
            disabled={vesselsQuery.isPending || vesselsQuery.isError}
            onChange={(value) => updateFilters({ ...filters, vessel: positiveInteger(value) })}
          />
          <DatePickerInput
            type="range"
            label="Razdoblje početka najma"
            placeholder="Odaberite datume"
            locale="hr"
            valueFormat="D. M. YYYY."
            leftSection={<IconCalendar size={18} aria-hidden />}
            clearable
            value={[filters.start_date_from ?? null, filters.start_date_to ?? null]}
            onChange={updatePeriodFilter}
            aria-label="Filtriraj prema razdoblju početka najma"
          />
        </SimpleGrid>

        {vesselsQuery.isError && (
          <LoadError retry={vesselsQuery.refetch} pending={vesselsQuery.isFetching} />
        )}

        {listQuery.isPending ? (
          <Group gap="sm" role="status">
            <Loader size="sm" />
            <Text c="dimmed">Učitavanje rezervacija...</Text>
          </Group>
        ) : !data && listQuery.isError ? (
          <LoadError retry={listQuery.refetch} pending={listQuery.isFetching} />
        ) : data?.count === 0 && !listQuery.isPlaceholderData ? (
          <Stack gap="md">
            {listQuery.isError && (
              <Alert color="red" role="alert" icon={<IconAlertTriangle aria-hidden="true" />}>
                Osvježavanje rezervacija nije uspjelo. Pokušajte ponovno.
                <Button
                  variant="subtle"
                  onClick={() => void listQuery.refetch()}
                  loading={listQuery.isFetching}
                >
                  Pokušaj ponovno
                </Button>
              </Alert>
            )}
            <EmptyState icon={<IconListDetails aria-hidden="true" />}>
              <EmptyState.Title>Nema rezervacija za odabrane filtre</EmptyState.Title>
              <EmptyState.Description>
                Promijenite filtre ili prikažite sve rezervacije tvrtke.
              </EmptyState.Description>
              <Button
                mih={44}
                onClick={() => {
                  setSelectedId(null)
                  setSearchParams({})
                }}
              >
                Ukloni filtre
              </Button>
            </EmptyState>
          </Stack>
        ) : data ? (
          <Stack gap="md" aria-busy={listQuery.isPlaceholderData}>
            {listQuery.isError && (
              <Alert color="red" role="alert" icon={<IconAlertTriangle aria-hidden="true" />}>
                Osvježavanje rezervacija nije uspjelo. Prikazani su posljednji učitani podaci.
                <Button
                  variant="subtle"
                  onClick={() => void listQuery.refetch()}
                  loading={listQuery.isFetching}
                >
                  Pokušaj ponovno
                </Button>
              </Alert>
            )}
            <Paper
              withBorder
              style={{ overflow: 'auto', opacity: listQuery.isPlaceholderData ? 0.6 : 1 }}
            >
              <ReservationRows
                reservations={data.results}
                selectedId={selectedId}
                onSelect={chooseReservation}
              />
              <ReservationCards
                reservations={data.results}
                selectedId={selectedId}
                onSelect={chooseReservation}
              />
            </Paper>
            {selectedReservation && <ReservationSummary reservation={selectedReservation} />}
            {selectedReservation?.can_cancel && (
              <Group justify="flex-end">
                <Button color="red" variant="light" onClick={openCancelDialog}>
                  Otkaži rezervaciju
                </Button>
              </Group>
            )}
            {pageCount > 1 && (
              <Pagination
                role="navigation"
                aria-label="Stranice rezervacija tvrtke"
                total={pageCount}
                value={page}
                onChange={(nextPage) => {
                  setSelectedId(null)
                  setSearchParams(
                    toQueryString({ ...filters, page: nextPage > 1 ? nextPage : undefined }),
                  )
                  window.scrollTo({ top: 0 })
                }}
                getControlProps={(control) => ({
                  'aria-label': control === 'previous' ? 'Prethodna stranica' : 'Sljedeća stranica',
                })}
                hideWithOnePage
              />
            )}
          </Stack>
        ) : null}

        <Modal
          opened={cancellationTarget?.can_cancel === true}
          onClose={closeCancelDialog}
          title="Otkazati rezervaciju?"
          centered
          size="lg"
          closeOnEscape={!cancel.isPending}
          closeOnClickOutside={!cancel.isPending}
          withCloseButton={!cancel.isPending}
        >
          {cancellationTarget && (
            <Stack gap="md">
              <div>
                <Text fw={600}>
                  #{cancellationTarget.id} · {cancellationTarget.vessel.name} ·{' '}
                  {customerName(cancellationTarget.customer)}
                </Text>
                <Text>
                  {formatDateRange(cancellationTarget.start_date, cancellationTarget.end_date)}
                </Text>
              </div>
              <Text>Termin će se osloboditi. Korisnik će primiti obavijest.</Text>
              <Textarea
                label="Razlog otkazivanja"
                placeholder="Upišite razlog"
                value={cancelReason}
                onChange={(event) => setCancelReason(event.currentTarget.value)}
                disabled={cancel.isPending}
              />
              {cancel.isError && (
                <Alert color="red" role="alert">
                  {reservationActionError(cancel.error, 'cancel', cancel.variables?.startedOnline)}
                </Alert>
              )}
              <Group justify="flex-end" gap="sm" wrap="wrap">
                <Button
                  data-autofocus
                  variant="default"
                  mih={44}
                  disabled={cancel.isPending}
                  onClick={closeCancelDialog}
                >
                  Zadrži rezervaciju
                </Button>
                <Button
                  color="red"
                  mih={44}
                  loading={cancel.isPending}
                  disabled={listQuery.isFetching || listQuery.isError}
                  onClick={cancelReservation}
                >
                  Da, otkaži
                </Button>
              </Group>
            </Stack>
          )}
        </Modal>

        <Modal
          opened={addOpened}
          onClose={closeAddDialog}
          title="Dodaj rezervaciju"
          centered
          size="lg"
          closeOnEscape={!create.isPending}
          closeOnClickOutside={!create.isPending}
          withCloseButton={!create.isPending}
        >
          <Stack gap="md">
            <Text size="sm" c="dimmed">
              Za spremanje rezervacije mora biti odabran registrirani korisnik.
            </Text>
            <Group align="flex-end" gap="sm" wrap="wrap">
              <TextInput
                label="Adresa e-pošte korisnika"
                placeholder="ime@primjer.hr"
                type="email"
                required
                value={customerEmail}
                error={customerFieldError}
                style={{ flex: '1 1 16rem' }}
                disabled={create.isPending || lookup.isPending}
                onChange={(event) => {
                  setCustomerEmail(event.currentTarget.value)
                  setCustomer(null)
                  stopCustomerLookup()
                  create.reset()
                }}
              />
              <Button
                variant="light"
                mih={44}
                loading={lookup.isPending}
                disabled={!emailLooksValid || create.isPending}
                onClick={searchCustomer}
              >
                Pronađi korisnika
              </Button>
            </Group>
            {customer && (
              <Alert color="teal" role="status">
                Odabrani korisnik: {customerName(customer)} ({customer.email})
              </Alert>
            )}
            {lookupOffline && (
              <Alert color="red" role="alert">
                Mrežna veza je prekinuta. Pretraga korisnika je pauzirana; možete odustati ili
                pokušati ponovno kada se veza vrati.
              </Alert>
            )}

            <Select
              label="Plovilo"
              placeholder="Odaberite plovilo"
              data={(vesselsQuery.data ?? []).map((vessel) => ({
                value: String(vessel.id),
                label: `${vessel.name} · ${vessel.home_port.name}`,
              }))}
              value={vesselValue}
              error={vesselFieldError}
              disabled={vesselsQuery.isPending || vesselsQuery.isError || create.isPending}
              onChange={(value) => {
                setVesselValue(value)
                setPeople(1)
                setServiceIds([])
                create.reset()
              }}
            />
            {vesselsQuery.isPending && (
              <Text size="sm" c="dimmed">
                Učitavanje plovila...
              </Text>
            )}
            {selectedVessel && (
              <Text size="sm" c="dimmed">
                Matična luka: {selectedVessel.home_port.name}
              </Text>
            )}
            <NumberInput
              label="Broj putnika"
              min={1}
              max={selectedVessel?.max_people}
              value={people}
              error={
                peopleFieldError ??
                (selectedVessel && !validPeople
                  ? `Unesite broj od 1 do ${selectedVessel.max_people}.`
                  : undefined)
              }
              disabled={!selectedVessel || create.isPending}
              onChange={(value) => {
                setPeople(value)
                create.reset()
              }}
            />
            <DatePickerInput
              type="range"
              label="Razdoblje najma"
              placeholder="Odaberite datum preuzimanja i povrata"
              locale="hr"
              valueFormat="D. M. YYYY."
              closeOnChange
              leftSection={<IconCalendar size={18} aria-hidden />}
              clearable
              value={rentalPeriod}
              error={startFieldError || endFieldError || quoteFieldError}
              disabled={create.isPending}
              onChange={(value) => {
                setRentalPeriod(value)
                create.reset()
              }}
            />
            <Text size="sm" c="dimmed">
              Dan povrata može biti dan preuzimanja sljedećeg najma.
            </Text>

            <Stack gap="xs">
              <Text fw={600}>Dodatne usluge</Text>
              {!selectedVessel ? (
                <Text size="sm" c="dimmed">
                  Najprije odaberite plovilo.
                </Text>
              ) : servicesQuery.isPending ? (
                <Group gap="xs">
                  <Loader size="xs" />
                  <Text size="sm">Učitavanje usluga...</Text>
                </Group>
              ) : servicesQuery.isError ? (
                <LoadError retry={servicesQuery.refetch} pending={servicesQuery.isFetching} />
              ) : servicesQuery.data.length === 0 ? (
                <Text size="sm" c="dimmed">
                  Nema dodatnih usluga.
                </Text>
              ) : (
                servicesQuery.data.map((service) => (
                  <Checkbox
                    key={service.id}
                    checked={serviceIds.includes(service.id)}
                    disabled={create.isPending}
                    label={`${service.name} · ${formatPrice(service.price)} po najmu`}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked
                      setServiceIds((current) =>
                        checked
                          ? [...current, service.id]
                          : current.filter((id) => id !== service.id),
                      )
                      create.reset()
                    }}
                  />
                ))
              )}
              {servicesFieldError && (
                <Text c="red.8" size="sm" role="alert">
                  {servicesFieldError}
                </Text>
              )}
            </Stack>

            {periodConflict && (
              <Alert color="red" role="alert">
                Novi termin se preklapa s drugom rezervacijom. Odaberite drugi termin; ostali
                uneseni podaci su sačuvani.
              </Alert>
            )}
            {quoteQuery.isError && !quoteFieldError && (
              <LoadError retry={quoteQuery.refetch} pending={quoteQuery.isFetching} />
            )}
            {create.isError && !periodConflict && createError?.status !== 400 && (
              <Alert color="red" role="alert">
                {reservationActionError(create.error, 'save', create.variables?.startedOnline)}
              </Alert>
            )}
            {(otherCreateErrors || (createError?.status === 400 && !createError.errors)) && (
              <Alert color="red" role="alert">
                {otherCreateErrors || createError?.message}
              </Alert>
            )}

            <Paper withBorder p="md" bg="gray.0">
              <Stack gap="xs">
                {quote?.available && quoteQuery.isSuccess && !quoteQuery.isFetching ? (
                  <>
                    <Text>
                      Najam: {quote.days} dana × {formatPrice(quote.daily_price)} / dan
                    </Text>
                    <Text>Dodatne usluge: {formatPrice(quote.services_total)}</Text>
                    <Text size="sm" c="dimmed">
                      Ukupno prema izračunu poslužitelja
                    </Text>
                    <Group justify="space-between">
                      <Text fw={700}>Ukupno</Text>
                      <Text fw={700} size="lg">
                        {formatPrice(quote.total)}
                      </Text>
                    </Group>
                  </>
                ) : (
                  <>
                    <Group justify="space-between">
                      <Text fw={700}>Ukupno</Text>
                      <Text fw={700} size="lg">
                        —
                      </Text>
                    </Group>
                    {quote && !quote.available ? (
                      <Text size="sm" c="orange.9" role="status">
                        Poslužitelj računa iznos nakon odabira slobodnog termina.
                      </Text>
                    ) : quoteQuery.isFetching ? (
                      <Text size="sm" c="dimmed" role="status">
                        Izračun iznosa...
                      </Text>
                    ) : (
                      <Text size="sm" c="dimmed">
                        Poslužitelj računa iznos nakon odabira slobodnog termina.
                      </Text>
                    )}
                  </>
                )}
              </Stack>
            </Paper>
            <Group justify="flex-end" gap="sm" wrap="wrap">
              <Button
                variant="default"
                mih={44}
                disabled={create.isPending}
                onClick={closeAddDialog}
              >
                Odustani
              </Button>
              <Button
                mih={44}
                loading={create.isPending}
                disabled={!canSave}
                onClick={saveReservation}
              >
                Spremi rezervaciju
              </Button>
            </Group>
          </Stack>
        </Modal>
      </Stack>
    </Container>
  )
}
