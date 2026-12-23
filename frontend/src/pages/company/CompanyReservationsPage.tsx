import {
  Alert,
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
  VisuallyHidden,
} from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { useMediaQuery } from '@mantine/hooks'
import { IconListDetails } from '@tabler/icons-react'
import {
  keepPreviousData,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from 'react'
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
import { ReservationBadge } from '../../components/ReservationBadge'
import { ServiceChoices } from '../../components/ServiceChoices'
import { calendarProps } from '../../components/calendarProps'
import { useClearableField } from '../../components/useClearableField'
import { PausedLoad } from '../../components/PageLoader'
import { LoadError } from '../../components/LoadError'
import { formatDateRange, formatPrice } from '../../utils/format'
import { rentalDays, servicePricesMatch } from '../../utils/quote'
import { todayInZagreb } from '../../utils/rentalPeriod'
import ForbiddenPage from '../errors/ForbiddenPage'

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

class OfflineError extends Error {}

function isUnknownOutcome(error: unknown) {
  // A dropped connection or an unreadable success response can follow a committed change.
  return error instanceof ApiError ? error.status >= 500 : !(error instanceof OfflineError)
}

function reservationActionError(error: unknown, action: 'save' | 'cancel') {
  if (error instanceof OfflineError) {
    return action === 'save'
      ? 'Mrežna veza je prekinuta. Zahtjev nije poslan. Podaci su sačuvani. Pokušajte ponovno kad se veza vrati.'
      : 'Mrežna veza je prekinuta. Zahtjev nije poslan. Razlog je sačuvan. Pokušajte ponovno kad se veza vrati.'
  }
  if (isUnknownOutcome(error)) {
    return action === 'save'
      ? 'Odgovor poslužitelja nije stigao u cijelosti pa ne možemo potvrditi je li rezervacija spremljena. Provjerite popis rezervacija tvrtke prije ponovnog slanja.'
      : 'Odgovor poslužitelja nije stigao u cijelosti pa ne možemo potvrditi je li rezervacija otkazana. Provjerite popis rezervacija tvrtke prije ponovnog slanja.'
  }
  if (error instanceof ApiError && error.code !== 'error') return error.message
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

function customerName(customer: CustomerLookup): string {
  return `${customer.first_name} ${customer.last_name}`.trim() || customer.email
}

function feedbackFor(error: unknown, fields: string[]): string | undefined {
  if (!(error instanceof ApiError)) return undefined
  for (const field of fields) {
    const messages = error.errors?.[field]
    if (messages?.length) return messages.join(' ')
  }
  return undefined
}

function cancellationUnavailable({ status, picked_up_at }: CompanyReservation) {
  if (status === 'COMPLETED') return 'Najam je završen i više se ne može otkazati.'
  if (status === 'CANCELLED') return 'Rezervacija je već otkazana.'
  if (status === 'REJECTED') return 'Odbijeni zahtjev nije moguće otkazati.'
  if (picked_up_at) return 'Otkazivanje nije dostupno nakon preuzimanja.'
  return 'Otkazivanje nije dostupno.'
}

type ReservationListProps = {
  reservations: CompanyReservation[]
  selectedId: number | null
  onSelect: (id: number) => void
  cancelAction: ReactNode
  reservationSearch: string
}

function ReservationRows({
  reservations,
  selectedId,
  onSelect,
  cancelAction,
  reservationSearch,
}: ReservationListProps) {
  return (
    <Table highlightOnHover aria-label="Rezervacije tvrtke">
      <Table.Thead>
        <Table.Tr>
          <Table.Th>
            <VisuallyHidden>Odabir</VisuallyHidden>
          </Table.Th>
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
          <Fragment key={reservation.id}>
            <Table.Tr bg={selectedId === reservation.id ? 'blue.0' : undefined}>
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
                <ReservationBadge status={reservation.status} />
              </Table.Td>
              <Table.Td ta="right">
                <Button
                  component={Link}
                  to={`/tvrtka/rezervacije/${reservation.id}`}
                  state={{ from: 'reservations', reservationSearch }}
                  variant="subtle"
                  mih={44}
                  aria-label={`Otvori rezervaciju #${reservation.id}`}
                >
                  Otvori →
                </Button>
              </Table.Td>
            </Table.Tr>
            {selectedId === reservation.id && cancelAction && (
              <Table.Tr bg="blue.0">
                <Table.Td colSpan={7}>{cancelAction}</Table.Td>
              </Table.Tr>
            )}
          </Fragment>
        ))}
      </Table.Tbody>
    </Table>
  )
}

function ReservationCards({
  reservations,
  selectedId,
  onSelect,
  cancelAction,
  reservationSearch,
}: ReservationListProps) {
  return (
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      {reservations.map((reservation) => (
        <Card
          key={reservation.id}
          withBorder
          bg={selectedId === reservation.id ? 'blue.0' : undefined}
        >
          <Stack gap="sm">
            <Group justify="space-between" align="flex-start" wrap="wrap">
              <Text fw={700}>
                {selectedId === reservation.id ? 'Odabrano' : 'Rezervacija'} #{reservation.id}
              </Text>
              <ReservationBadge status={reservation.status} />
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
            <Group grow role="group" aria-label={`Rezervacija #${reservation.id}`}>
              <Button
                variant={selectedId === reservation.id ? 'filled' : 'light'}
                aria-pressed={selectedId === reservation.id}
                onClick={() => onSelect(reservation.id)}
                mih={44}
              >
                {selectedId === reservation.id ? 'Odabrano' : 'Odaberi'}
              </Button>
              <Button
                component={Link}
                to={`/tvrtka/rezervacije/${reservation.id}`}
                state={{ from: 'reservations', reservationSearch }}
                variant="subtle"
                mih={44}
                aria-label={`Otvori rezervaciju #${reservation.id}`}
              >
                Otvori →
              </Button>
            </Group>
            {selectedId === reservation.id && cancelAction}
          </Stack>
        </Card>
      ))}
    </SimpleGrid>
  )
}

export default function CompanyReservationsPage() {
  const { user } = useAuth()
  return user && <CompanyReservationsContent key={user.id} userId={user.id} />
}

function CompanyReservationsContent({ userId }: { userId: number }) {
  const mobile = useMediaQuery('(width < 48em)', undefined, { getInitialValueInEffect: false })
  const cards = useMediaQuery('(width < 62em)', undefined, { getInitialValueInEffect: false })
  const [searchParams, setSearchParams] = useSearchParams()
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [addOpened, setAddOpened] = useState(false)
  const [checkingList, setCheckingList] = useState(false)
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
  const addFormRef = useRef<HTMLDivElement>(null)
  const periodFilterField = useClearableField<HTMLButtonElement>('Ukloni filtar razdoblja')
  const rentalPeriodField = useClearableField<HTMLButtonElement>('Ukloni termin najma')
  const servicesLabelId = useId()
  const servicesErrorId = useId()
  const cancelReasonRef = useRef<HTMLTextAreaElement>(null)
  const queryClient = useQueryClient()
  const feedbackRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!feedback) return
    feedbackRef.current?.focus({ preventScroll: true })
    window.scrollTo({ top: 0 })
  }, [feedback])

  function handleAccessError(error: unknown) {
    if (!(error instanceof ApiError && error.status === 403)) throw error
    queryClient.removeQueries({ queryKey: reservationKeys.company(), type: 'inactive' })
    return null
  }

  const filters = readFilters(searchParams)
  const page = readPage(searchParams)
  const listQuery = useQuery({
    queryKey: reservationKeys.companyList(filters, page),
    queryFn: ({ signal }) => getCompanyReservations(filters, page, signal).catch(handleAccessError),
    placeholderData: keepPreviousData,
    retry: false,
  })
  const vesselsQuery = useQuery({
    queryKey: reservationKeys.companyVessels(),
    queryFn: ({ signal }) => getCompanyReservationVessels(signal).catch(handleAccessError),
    retry: false,
  })

  const vesselId = vesselValue ? Number(vesselValue) : undefined
  const selectedVessel = vesselsQuery.data?.find((vessel) => vessel.id === vesselId)
  const missingVessel = vesselsQuery.isSuccess && vesselId !== undefined && !selectedVessel
  const hasVessels = (vesselsQuery.data?.length ?? 0) > 0
  const servicesQuery = useQuery({
    queryKey: vesselId
      ? reservationKeys.vesselServices(vesselId)
      : [...reservationKeys.all, 'vessel-services', null],
    queryFn: ({ signal }) => getVesselServices(vesselId!, signal),
    enabled: addOpened && selectedVessel !== undefined,
    retry: false,
  })
  const selectedServices =
    servicesQuery.data?.filter((service) => serviceIds.includes(service.id)) ?? []
  const missingService = servicesQuery.isSuccess && selectedServices.length !== serviceIds.length
  const [startDate, endDate] = rentalPeriod
  const validRentalPeriod =
    !!startDate && !!endDate && startDate >= todayInZagreb() && endDate > startDate
  const periodValidationError =
    !!startDate && !!endDate && !validRentalPeriod
      ? startDate < todayInZagreb()
        ? 'Početak najma ne može biti u prošlosti.'
        : 'Povrat mora biti nakon preuzimanja.'
      : undefined
  const quoteParams: QuoteParams | undefined =
    selectedVessel !== undefined && validRentalPeriod && servicesQuery.isSuccess && !missingService
      ? {
          vessel: selectedVessel.id,
          start_date: startDate!,
          end_date: endDate!,
          services: serviceIds,
        }
      : undefined
  const quoteQuery = useQuery({
    queryKey: quoteParams
      ? reservationKeys.quote(quoteParams)
      : [...reservationKeys.all, 'quote', vesselId ?? null, startDate, endDate, serviceIds],
    queryFn: ({ signal }) => getQuote(quoteParams!, signal),
    enabled: addOpened && quoteParams !== undefined,
    retry: false,
  })

  function recheckAccess(error: unknown) {
    if (!(error instanceof ApiError && error.status === 403)) return false
    // Invalidation alone preserves the previous data if either access check fails.
    const queryKey = reservationKeys.company()
    void queryClient.cancelQueries({ queryKey })
    queryClient.removeQueries({ queryKey, type: 'inactive' })
    queryClient.setQueriesData({ queryKey, type: 'active' }, () => null)
    void queryClient.invalidateQueries({ queryKey })
    return true
  }

  const lookup = useMutation({
    mutationFn: async ({ email, signal }: { email: string; signal: AbortSignal }) => {
      if (!navigator.onLine) throw new OfflineError()
      return lookupCustomer(email, signal)
    },
    networkMode: 'always',
    retry: false,
    onError: (error) => {
      recheckAccess(error)
    },
  })
  // Keep the lock across Back/Forward navigation while the original POST is still in flight.
  const mutationKey = [...reservationKeys.company(), 'booking', userId]
  const bookingPending = useIsMutating({ mutationKey }) > 0
  const create = useMutation({
    mutationKey,
    mutationFn: async (reservation: CompanyReservationCreate) => {
      if (!navigator.onLine) throw new OfflineError()
      return createCompanyReservation(reservation)
    },
    networkMode: 'always',
    retry: false,
    onSuccess: (reservation) => {
      invalidateBooking(queryClient, reservation.vessel.id)
    },
    onError: (error, variables) => {
      if (recheckAccess(error)) return
      if (
        isUnknownOutcome(error) ||
        (error instanceof ApiError && error.code === 'period_unavailable')
      ) {
        invalidateBooking(queryClient, variables.vessel)
      }
    },
  })
  const cancel = useMutation({
    mutationKey,
    mutationFn: async ({ id, reason }: { id: number; reason: string; vesselId: number }) => {
      if (!navigator.onLine) throw new OfflineError()
      return cancelCompanyReservation(id, reason)
    },
    networkMode: 'always',
    retry: false,
    onSuccess: (reservation) => {
      invalidateBooking(queryClient, reservation.vessel.id)
    },
    onError: (error, variables) => {
      if (recheckAccess(error)) return
      if (error instanceof OfflineError || (error instanceof ApiError && error.status === 400)) {
        return
      }
      invalidateBooking(queryClient, variables.vesselId)
    },
  })

  const selectedReservation = listQuery.data?.results.find((item) => item.id === selectedId)
  const accessDenied =
    listQuery.data === null ||
    vesselsQuery.data === null ||
    [lookup.error, create.error, cancel.error].some(
      (error) => error instanceof ApiError && error.status === 403,
    )
  const resetLookup = lookup.reset
  const resetCreate = create.reset
  const resetCancel = cancel.reset
  useEffect(() => {
    if (!accessDenied) return
    lookupSequence.current += 1
    lookupAbort.current?.abort()
    lookupAbort.current = null
    resetLookup()
    resetCreate()
    resetCancel()
    // oxlint-disable-next-line react/set-state-in-effect -- losing company access must discard all cached UI state and drafts
    setAddOpened(false)
    setCheckingList(false)
    setSelectedId(null)
    setCancelForId(null)
    setCancelReason('')
    setCustomerEmail('')
    setCustomer(null)
    setVesselValue(null)
    setPeople(1)
    setRentalPeriod([null, null])
    setServiceIds([])
    setFeedback(null)
    setCancelFeedback(null)
  }, [accessDenied, resetLookup, resetCreate, resetCancel])

  const cancellationTarget = accessDenied
    ? undefined
    : listQuery.data?.results.find((item) => item.id === cancelForId)
  useEffect(() => {
    if (cancelForId === null || cancellationTarget?.can_cancel) return
    // The refreshed API data invalidated this target, so discard its local cancellation draft.
    // oxlint-disable-next-line react/set-state-in-effect -- server refresh must close this stale dialog
    setCancelForId(null)
    setCancelReason('')
    resetCancel()
  }, [cancelForId, cancellationTarget?.can_cancel, resetCancel])

  useEffect(() => {
    if (!create.isError) return
    const invalid = addFormRef.current?.querySelector<HTMLElement>(
      '[aria-invalid="true"]:not(:disabled)',
    )
    const target =
      invalid?.getAttribute('role') === 'group'
        ? invalid.querySelector<HTMLElement>(
            'input[type="checkbox"]:enabled, [role="alert"][tabindex="-1"]',
          )
        : invalid
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'center' })
  }, [create.isError, create.error])

  const cancelError = cancel.error instanceof ApiError ? cancel.error : null
  const cancelReasonError =
    cancelError?.status === 400 ? feedbackFor(cancelError, ['reason']) : undefined
  useEffect(() => {
    if (!cancelReasonError) return
    cancelReasonRef.current?.focus({ preventScroll: true })
    cancelReasonRef.current?.scrollIntoView({ block: 'center' })
  }, [cancelReasonError])

  useEffect(
    () => () => {
      lookupSequence.current += 1
      lookupAbort.current?.abort()
    },
    [],
  )

  // Keep the way back to page 1 if a refresh fails or returns a smaller count until 404 redirects.
  const pageCount = Math.max(page, Math.ceil((listQuery.data?.count ?? 0) / PAGE_SIZE))
  const listReady =
    listQuery.isSuccess && !listQuery.isPlaceholderData && listQuery.fetchStatus === 'idle'
  const createError = create.error instanceof ApiError ? create.error : null
  const periodConflict = createError?.code === 'period_unavailable'
  const uncertainCreate = create.isError && isUnknownOutcome(create.error)
  const quote = quoteQuery.data
  const stalePrices =
    !!quoteParams &&
    quoteQuery.isSuccess &&
    quoteQuery.data.available &&
    !servicePricesMatch(quoteQuery.data, selectedServices)
  const quoteReady =
    servicesQuery.fetchStatus === 'idle' &&
    quoteQuery.isSuccess &&
    quoteQuery.fetchStatus === 'idle' &&
    !!quoteParams &&
    !stalePrices &&
    !periodConflict
  const peopleNumber = typeof people === 'number' ? people : Number(people)
  const validPeople =
    selectedVessel !== undefined &&
    Number.isInteger(peopleNumber) &&
    peopleNumber >= 1 &&
    peopleNumber <= selectedVessel.max_people
  const canSave =
    customer !== null &&
    quote?.available === true &&
    quoteReady &&
    vesselsQuery.isSuccess &&
    vesselsQuery.fetchStatus === 'idle' &&
    validPeople &&
    listReady &&
    !uncertainCreate &&
    !bookingPending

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
    if (!checkingList) clearAddForm()
    setCheckingList(false)
    setFeedback(null)
    setAddOpened(true)
  }

  function checkReservationList() {
    stopCustomerLookup()
    setCheckingList(true)
    setAddOpened(false)
    create.reset()
  }

  function resetCreateError(resolvesPeriod = false) {
    // Editing a field cannot resolve a POST whose outcome is still unknown.
    if (uncertainCreate) return
    // A 409 period conflict stays visible until the vessel or rental period changes.
    if (periodConflict && !resolvesPeriod) return
    create.reset()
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
    if (!selectedReservation?.can_cancel || !listReady || bookingPending) return
    setCancelReason('')
    setFeedback(null)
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
    resetCreateError()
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
    if (
      !canSave ||
      !customer ||
      vesselId === undefined ||
      !quote ||
      queryClient.isMutating({ mutationKey })
    )
      return
    create.mutate(
      {
        customer_email: customer.email,
        vessel: vesselId,
        number_of_people: peopleNumber,
        start_date: startDate!,
        end_date: endDate!,
        services: serviceIds,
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
      !listReady ||
      queryClient.isMutating({ mutationKey }) > 0
    ) {
      return
    }
    cancel.mutate(
      {
        id: cancellationTarget.id,
        reason: cancelReason.trim(),
        vesselId: cancellationTarget.vessel.id,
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
        onError: (error) => {
          if (
            !(error instanceof OfflineError) &&
            !(error instanceof ApiError && error.status === 400)
          ) {
            setCancelFeedback(reservationActionError(error, 'cancel'))
          }
        },
      },
    )
  }

  if (accessDenied) {
    return <ForbiddenPage />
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
  const hasFilters = Boolean(
    filters.status ||
    filters.vessel !== undefined ||
    filters.start_date_from ||
    filters.start_date_to,
  )
  const lookupOffline =
    lookup.error instanceof OfflineError || lookup.isPaused || (lookup.isError && !navigator.onLine)
  const customerLookupError =
    feedbackFor(lookup.error, ['email', 'customer_email']) ??
    (lookup.isError && !lookupOffline
      ? lookup.error instanceof ApiError &&
        lookup.error.status < 500 &&
        lookup.error.code !== 'error'
        ? lookup.error.message
        : 'Pretraga korisnika nije uspjela. Pokušajte ponovno.'
      : undefined)
  const createCustomerError = feedbackFor(createError, ['customer_email'])
  const customerFieldError = createCustomerError ?? customerLookupError
  const startFieldError = feedbackFor(createError, ['start_date'])
  const endFieldError = feedbackFor(createError, ['end_date'])
  const peopleFieldError = feedbackFor(createError, ['number_of_people'])
  const vesselFieldError = feedbackFor(createError, ['vessel'])
  const servicesFieldError = feedbackFor(createError, ['services'])
  const hasCreateFieldError = Boolean(
    createCustomerError ||
    startFieldError ||
    endFieldError ||
    peopleFieldError ||
    vesselFieldError ||
    servicesFieldError,
  )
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
  const quotePeriodError = feedbackFor(quoteQuery.error, ['start_date', 'end_date'])
  const quoteServicesError = feedbackFor(quoteQuery.error, ['services'])
  const servicesError = servicesFieldError ?? quoteServicesError
  const quoteVesselError = feedbackFor(quoteQuery.error, ['vessel'])
  const cancelNonFieldError =
    cancelError?.status === 400 ? feedbackFor(cancelError, ['non_field_errors']) : undefined
  const listRecovery = listQuery.isPaused ? (
    <PausedLoad previousResults={listQuery.isPlaceholderData && !!data?.results.length} />
  ) : listQuery.isError ? (
    <LoadError
      message={
        data
          ? 'Osvježavanje rezervacija nije uspjelo. Pokušajte ponovno.'
          : 'Rezervacije nije moguće učitati. Pokušajte ponovno.'
      }
      retry={listQuery.refetch}
      pending={listQuery.isFetching}
    />
  ) : null
  const cancelAction =
    selectedReservation &&
    (selectedReservation.can_cancel ? (
      <Group justify="flex-end">
        <Button
          color="red.9"
          variant="outline"
          onClick={openCancelDialog}
          disabled={!listReady || bookingPending}
        >
          Otkaži rezervaciju
        </Button>
      </Group>
    ) : (
      <Text role="status" size="sm" c="gray.8">
        {cancellationUnavailable(selectedReservation)}
      </Text>
    ))
  const listProps = {
    selectedId,
    onSelect: chooseReservation,
    cancelAction,
    reservationSearch: searchParams.toString(),
  }
  const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())
  return (
    <Container size="xl" px={0} style={{ overflowWrap: 'anywhere' }}>
      <Stack gap="lg">
        <Group justify="space-between" align="center" gap="sm" wrap="wrap">
          <Title order={1}>Rezervacije tvrtke</Title>
          <Button onClick={openAddDialog} disabled={bookingPending} mih={44}>
            Dodaj rezervaciju
          </Button>
        </Group>

        {checkingList && (
          <Alert
            color="blue"
            role="status"
            withCloseButton
            closeButtonLabel="Zatvori poruku"
            onClose={() => {
              setCheckingList(false)
              clearAddForm()
            }}
          >
            Provjerite je li rezervacija već na popisu. Po potrebi uklonite filtre. Za povratak na
            ispunjeni obrazac odaberite „Dodaj rezervaciju”.
          </Alert>
        )}
        {feedback && (
          <Alert
            ref={feedbackRef}
            tabIndex={-1}
            color="teal"
            role="status"
            closeButtonLabel="Zatvori poruku"
            withCloseButton
            onClose={() => setFeedback(null)}
          >
            {feedback}
          </Alert>
        )}
        {cancelFeedback && (
          <Alert
            color="red"
            role="alert"
            closeButtonLabel="Zatvori poruku"
            withCloseButton
            onClose={() => setCancelFeedback(null)}
          >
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
            {...calendarProps('Razdoblje početka najma', mobile)}
            {...periodFilterField}
            placeholder="Odaberite datume"
            allowSingleDateInRange
            value={[filters.start_date_from ?? null, filters.start_date_to ?? null]}
            onChange={updatePeriodFilter}
          />
        </SimpleGrid>

        {vesselsQuery.isError && (
          <LoadError retry={vesselsQuery.refetch} pending={vesselsQuery.isFetching} />
        )}

        {listRecovery}
        {listQuery.isPending && !listQuery.isPaused ? (
          <Group gap="sm" role="status">
            <Loader size="sm" />
            <Text c="dimmed">Učitavanje rezervacija…</Text>
          </Group>
        ) : data?.count === 0 && !listQuery.isPlaceholderData && !listQuery.isPaused ? (
          <Stack gap="md">
            <EmptyState icon={<IconListDetails aria-hidden="true" />}>
              <EmptyState.Title>
                {hasFilters
                  ? 'Nema rezervacija za odabrane filtre'
                  : 'Tvrtka trenutačno nema rezervacija'}
              </EmptyState.Title>
              <EmptyState.Description>
                {hasFilters
                  ? 'Promijenite filtre ili prikažite sve rezervacije tvrtke.'
                  : 'Dodajte novu rezervaciju ili pričekajte korisničke zahtjeve.'}
              </EmptyState.Description>
              {hasFilters && (
                <Button
                  mih={44}
                  onClick={() => {
                    setSelectedId(null)
                    setSearchParams({})
                  }}
                >
                  Ukloni filtre
                </Button>
              )}
            </EmptyState>
          </Stack>
        ) : data && data.count > 0 ? (
          <Stack gap="md" aria-busy={listQuery.isPlaceholderData}>
            {listQuery.isPlaceholderData && !listQuery.isPaused && (
              <Text role="status">Aktualizacija popisa rezervacija…</Text>
            )}
            <div style={{ opacity: listQuery.isPlaceholderData ? 0.6 : 1 }}>
              {cards ? (
                <ReservationCards reservations={data.results} {...listProps} />
              ) : (
                <Paper withBorder style={{ overflow: 'auto' }}>
                  <ReservationRows reservations={data.results} {...listProps} />
                </Paper>
              )}
            </div>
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
                hideWithOnePage
              />
            )}
          </Stack>
        ) : null}

        <Modal
          opened={cancellationTarget?.can_cancel === true}
          returnFocus={!feedback}
          onClose={closeCancelDialog}
          title="Otkazati rezervaciju?"
          closeButtonProps={{ 'aria-label': 'Zatvori', mih: 44, miw: 44 }}
          centered
          size="lg"
          styles={{ body: { overflowWrap: 'anywhere' } }}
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
                ref={cancelReasonRef}
                label="Razlog otkazivanja"
                placeholder="Upišite razlog"
                value={cancelReason}
                error={cancelReasonError}
                onChange={(event) => {
                  setCancelReason(event.currentTarget.value)
                  if (cancelError?.status === 400) cancel.reset()
                }}
                disabled={cancel.isPending}
              />
              {listRecovery}
              {cancel.isError && !cancelReasonError && (
                <Alert color="red" role="alert">
                  {cancelNonFieldError ?? reservationActionError(cancel.error, 'cancel')}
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
                  color="red.9"
                  mih={44}
                  loading={cancel.isPending}
                  disabled={!listReady || bookingPending}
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
          returnFocus={!feedback}
          onClose={closeAddDialog}
          title="Dodaj rezervaciju"
          fullScreen={mobile}
          closeButtonProps={{ 'aria-label': 'Zatvori', mih: 44, miw: 44 }}
          centered
          size="lg"
          styles={{ body: { overflowWrap: 'anywhere' } }}
          closeOnEscape={!create.isPending}
          closeOnClickOutside={!create.isPending}
          withCloseButton={!create.isPending}
        >
          <Stack ref={addFormRef} gap="md">
            <Text size="sm" c="dimmed">
              Za spremanje rezervacije mora biti odabran registrirani korisnik.
            </Text>
            <Group align="flex-end" gap="sm" wrap="wrap">
              <TextInput
                data-autofocus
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
                  resetCreateError()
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
                Odabrani korisnik: {customerName(customer)}
                {customerName(customer) !== customer.email ? ` (${customer.email})` : ''}
              </Alert>
            )}
            {lookupOffline && (
              <Alert color="red" role="alert">
                Mrežna veza je prekinuta. Možete odustati ili pokušati ponovno kad se veza vrati.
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
              error={vesselFieldError ?? quoteVesselError}
              disabled={
                vesselsQuery.isPending ||
                vesselsQuery.isError ||
                (vesselsQuery.isSuccess && !hasVessels) ||
                create.isPending
              }
              onChange={(value) => {
                setVesselValue(value)
                setPeople(1)
                setServiceIds([])
                resetCreateError(true)
              }}
            />
            {vesselsQuery.isSuccess && !hasVessels && (
              <Text size="sm" c="dimmed">
                Tvrtka trenutačno nema aktivnih plovila.
              </Text>
            )}
            {missingVessel && (
              <Alert color="orange" role="alert">
                Odabrano plovilo više nije dostupno. Odaberite drugo plovilo.
              </Alert>
            )}
            {vesselsQuery.isError && (
              <LoadError
                message="Plovila nije moguće učitati."
                retry={vesselsQuery.refetch}
                pending={vesselsQuery.isFetching}
              />
            )}
            {vesselsQuery.isPending && (
              <Text size="sm" c="dimmed">
                Učitavanje plovila…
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
              allowDecimal={false}
              allowNegative={false}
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
                resetCreateError()
              }}
            />
            <DatePickerInput
              type="range"
              {...calendarProps('Razdoblje najma', mobile)}
              {...rentalPeriodField}
              placeholder="Odaberite datume"
              minDate={todayInZagreb()}
              closeOnChange
              value={rentalPeriod}
              error={startFieldError || endFieldError || quotePeriodError || periodValidationError}
              disabled={create.isPending}
              onChange={(value) => {
                setRentalPeriod(value)
                resetCreateError(true)
              }}
            />
            <Text size="sm" c="dimmed">
              Dan povrata može biti dan preuzimanja sljedećeg najma.
            </Text>

            <Stack
              gap="xs"
              role="group"
              aria-labelledby={servicesLabelId}
              aria-invalid={servicesError ? true : undefined}
              aria-describedby={servicesError ? servicesErrorId : undefined}
            >
              <Text id={servicesLabelId} fw={600}>
                Dodatne usluge
              </Text>
              {!selectedVessel ? (
                <Text size="sm" c="dimmed">
                  Najprije odaberite plovilo.
                </Text>
              ) : servicesQuery.isPending ? (
                <Group gap="xs">
                  <Loader size="xs" />
                  <Text size="sm">Učitavanje usluga…</Text>
                </Group>
              ) : servicesQuery.isError ? (
                <LoadError retry={servicesQuery.refetch} pending={servicesQuery.isFetching} />
              ) : servicesQuery.data.length === 0 ? (
                <Text size="sm" c="dimmed">
                  Nema dodatnih usluga.
                </Text>
              ) : (
                <ServiceChoices
                  services={servicesQuery.data}
                  ids={serviceIds}
                  disabled={create.isPending}
                  errorId={servicesError ? servicesErrorId : undefined}
                  hideSelectedPrices={stalePrices}
                  onChange={(ids) => {
                    setServiceIds(ids.sort((a, b) => a - b))
                    resetCreateError()
                  }}
                />
              )}
              {missingService && (
                <Alert color="orange" role="alert">
                  Odabrana usluga više nije dostupna.
                  <Button
                    variant="subtle"
                    disabled={create.isPending}
                    onClick={() => {
                      setServiceIds(selectedServices.map((service) => service.id))
                      resetCreateError()
                    }}
                  >
                    Ukloni nedostupne
                  </Button>
                </Alert>
              )}
              {stalePrices && (
                <LoadError
                  message="Cijene usluga promijenile su se. Osvježite popis usluga i provjerite iznos."
                  retry={() => {
                    void servicesQuery.refetch()
                    void quoteQuery.refetch()
                  }}
                  pending={servicesQuery.isFetching || quoteQuery.isFetching}
                />
              )}
              {servicesError && (
                <Text id={servicesErrorId} tabIndex={-1} c="red.8" size="sm" role="alert">
                  {servicesError}
                </Text>
              )}
            </Stack>

            {periodConflict && (
              <Alert color="red" role="alert">
                Novi termin se preklapa s drugom rezervacijom. Odaberite drugi termin. Ostali
                uneseni podaci su sačuvani.
              </Alert>
            )}
            {quoteQuery.isError &&
              !quotePeriodError &&
              !quoteServicesError &&
              !quoteVesselError && (
                <LoadError retry={quoteQuery.refetch} pending={quoteQuery.isFetching} />
              )}
            {listRecovery}
            {create.isError && !periodConflict && createError?.status !== 400 && (
              <Alert color="red" role="alert">
                {reservationActionError(create.error, 'save')}
              </Alert>
            )}
            {(otherCreateErrors || (createError?.status === 400 && !hasCreateFieldError)) && (
              <Alert color="red" role="alert">
                {otherCreateErrors ||
                  (createError?.code !== 'error'
                    ? createError?.message
                    : 'Rezervaciju nije moguće spremiti. Pokušajte ponovno.')}
              </Alert>
            )}

            <Paper withBorder p="md" bg="gray.0">
              <Stack gap="xs">
                {quote?.available && quoteReady ? (
                  <>
                    <Text>
                      Najam: {rentalDays(quote.days)} × {formatPrice(quote.daily_price)} / dan
                    </Text>
                    <Text>Dodatne usluge: {formatPrice(quote.services_total)}</Text>
                    <Text size="sm" c="dimmed">
                      Iznosi su za cijeli najam.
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
                    {quoteQuery.isPaused || servicesQuery.isPaused ? (
                      <Text size="sm" role="status">
                        Provjera iznosa nastavit će se kad se veza vrati.
                      </Text>
                    ) : (quoteReady && !quote?.available) || periodConflict ? (
                      <Text size="sm" c="red.9" role="status">
                        {uncertainCreate
                          ? 'Termin je zauzet. Provjerite je li rezervacija spremljena na popisu.'
                          : 'Termin nije slobodan. Odaberite drugi termin.'}
                      </Text>
                    ) : quoteQuery.isFetching || servicesQuery.isFetching ? (
                      <Text size="sm" c="dimmed" role="status">
                        Izračun iznosa…
                      </Text>
                    ) : (
                      <Text size="sm" c="dimmed">
                        {stalePrices || quoteQuery.isError || servicesQuery.isError
                          ? 'Iznos trenutačno nije moguće potvrditi.'
                          : 'Za izračun iznosa odaberite plovilo i slobodan termin.'}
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
              {uncertainCreate && (
                <Button variant="light" onClick={checkReservationList}>
                  Provjeri popis
                </Button>
              )}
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
