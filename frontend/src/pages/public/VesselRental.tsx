import { Alert, Button, Divider, Group, Skeleton, Stack, Text, Title } from '@mantine/core'
import { useNetwork } from '@mantine/hooks'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type Ref } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import {
  getBusyPeriods,
  getQuote,
  getVesselServices,
  reservationKeys,
  type BusyPeriod,
  type Quote,
  type VesselService,
} from '../../api/reservations'
import type { VesselDetail } from '../../api/catalog'
import { reviewedOffer } from '../../components/useOfferReview'
import { useAuth } from '../../auth/AuthContext'
import { ApiError } from '../../api/client'
import PageLoader from '../../components/PageLoader'
import { ServiceChoices } from '../../components/ServiceChoices'
import { cents, rentalDays, rentalAmount, servicePricesMatch } from '../../utils/quote'
import { RentalPeriodPicker } from '../../components/RentalPeriodPicker'
import { WeatherForecast } from '../../components/WeatherForecast'
import { formatDateRange, formatPrice } from '../../utils/format'
import {
  conflict,
  extendedLimit,
  lastReturn,
  searchPeriod,
  todayInZagreb,
} from '../../utils/rentalPeriod'
import {
  type PriceSnapshot,
  readHistoryReservationDraft,
  readPublicSelection,
  registerActivePublicSelection,
  saveHistoryReservationDraft,
  savePublicSelection,
  saveReservationDraft,
  setSelectionStorageErrorListener,
} from '../../utils/reservationDraft'
import { LoadError } from '../../components/LoadError'
import styles from './VesselDetailsPage.module.css'

// Keep the last displayed quote through reconnects and background refreshes.
// A catalogue refresh can remove a mismatch before the user reads the notice.
function usePriceChange(
  selection: string,
  quote: Quote | undefined,
  mismatch: boolean,
  initial?: PriceSnapshot,
) {
  const price = quote && [quote.daily_price, quote.services_total, quote.total].map(cents).join('/')
  const [last, setLast] = useState({ selection, snapshot: initial })
  const previous = selection === last.selection ? last.snapshot : undefined
  if (price && (!previous || price !== previous.price || (mismatch && !previous.changed))) {
    const changed = mismatch || previous !== undefined
    setLast({ selection, snapshot: { price, changed } })
  } else if (selection !== last.selection) {
    setLast({ selection, snapshot: undefined })
  }
  return last.snapshot
}

function PriceEstimate({
  quote,
  services,
  itemize,
}: {
  quote: Quote
  services: VesselService[]
  itemize: boolean
}) {
  return (
    <Stack gap="xs">
      <Group justify="space-between" gap="xs">
        <Text>
          Najam: {rentalDays(quote.days)} ×{' '}
          <span className={styles.price}>{formatPrice(quote.daily_price)}</span>
        </Text>
        <span className={styles.price}>{formatPrice(rentalAmount(quote))}</span>
      </Group>
      {services.length > 0 &&
        (itemize ? (
          services.map((service) => (
            <Group key={service.id} justify="space-between" gap="xs">
              <Text>{service.name}</Text>
              <span className={styles.price}>{formatPrice(service.price)}</span>
            </Group>
          ))
        ) : (
          <Group justify="space-between" gap="xs">
            <Text>{services.map((service) => service.name).join(', ')}</Text>
            <span className={styles.price}>{formatPrice(quote.services_total)}</span>
          </Group>
        ))}
      <Divider />
      <Group justify="space-between" fw={700} fz="lg" c="blue.9" aria-live="polite">
        <span>Ukupno</span>
        <span className={styles.price}>{formatPrice(quote.total)}</span>
      </Group>
      <Text c="dimmed" size="sm">
        Konačni iznos provjerit ćemo pri slanju zahtjeva.
      </Text>
    </Stack>
  )
}

export function VesselRental({
  vessel,
  originSearch,
  headingRef,
  onPeriodChange,
  onServicesChange,
}: {
  vessel: VesselDetail
  originSearch?: string
  headingRef: Ref<HTMLHeadingElement>
  onPeriodChange?: (period: BusyPeriod) => void
  onServicesChange?: (ids: number[]) => void
}) {
  const {
    id: vesselId,
    name: vesselName,
    home_port: { name: portName },
    daily_price: dailyPrice,
  } = vessel
  const { online } = useNetwork()
  const { status, user } = useAuth()
  const navigate = useNavigate()
  const { pathname, search, state, key } = useLocation()
  const serviceErrorId = useId()
  const servicesHeading = useRef<HTMLHeadingElement>(null)
  const storageAlertRef = useRef<HTMLDivElement>(null)
  const [params] = useSearchParams()
  const today = todayInZagreb()
  const [initialDraft] = useState(() => {
    const draft = readHistoryReservationDraft(state, vesselId, today, user?.id)
    if (draft) {
      return {
        period: { start_date: draft.start_date, end_date: draft.end_date },
        services: draft.services,
        snapshot: draft.snapshot,
      }
    }
    const urlPeriod = searchPeriod(params, today)
    const saved =
      params.get('resume') === '1' || (!params.has('from') && !urlPeriod.start_date)
        ? readPublicSelection(vesselId, today)
        : null
    if (saved) {
      return {
        period: { start_date: saved.start_date, end_date: saved.end_date },
        services: saved.services,
      }
    }
    return { period: urlPeriod, services: [] as number[] }
  })
  const [period, setPeriod] = useState(initialDraft.period)
  const [ids, setIds] = useState<number[]>(initialDraft.services)
  const [serviceWarning, setServiceWarning] = useState('')
  const [storageError, setStorageError] = useState(false)
  const lastServiceError = useRef('')

  useEffect(() => {
    onPeriodChange?.(period)
  }, [onPeriodChange, period])

  useEffect(() => {
    onServicesChange?.(ids)
  }, [onServicesChange, ids])

  // Keep the incoming date range editable even while replacing the pickup date.
  const busyUntil = extendedLimit(today, initialDraft.period)
  const untilParam = busyUntil > lastReturn(today) ? busyUntil : undefined

  const busy = useQuery({
    queryKey: reservationKeys.busyPeriods(vesselId, untilParam),
    queryFn: ({ signal }) => getBusyPeriods(vesselId, signal, untilParam),
    retry: false,
  })
  const services = useQuery({
    queryKey: reservationKeys.vesselServices(vesselId),
    queryFn: ({ signal }) => getVesselServices(vesselId, signal),
    retry: false,
  })
  const selected = (services.data ?? []).filter((service) => ids.includes(service.id))
  const unresolvedServices = selected.length !== ids.length
  const request = { vessel: vesselId, ...period, services: ids }
  const complete = period.start_date >= today && period.end_date > period.start_date
  const canQuote = complete && busy.isSuccess && !conflict(period, busy.data) && !unresolvedServices
  const quote = useQuery({
    queryKey: reservationKeys.quote(request),
    queryFn: ({ signal }) => getQuote(request, signal),
    enabled: canQuote,
    retry: false,
  })
  const offline = !online || busy.isPaused || (canQuote && quote.isPaused)
  const ready =
    canQuote &&
    !offline &&
    busy.fetchStatus === 'idle' &&
    quote.isSuccess &&
    quote.fetchStatus === 'idle'
  const available = ready && quote.data.available
  const checking = canQuote && !offline && !ready && !quote.isError
  const invalid =
    canQuote && quote.error instanceof ApiError && quote.error.status === 400 ? quote.error : null
  const serviceError = invalid?.errors?.services?.join(' ')
  const otherErrors = Object.entries(invalid?.errors ?? {})
    .filter(([field]) => field !== 'services')
    .flatMap(([, messages]) => messages)
    .join(' ')
  const periodError =
    otherErrors || (invalid && !serviceError ? 'Provjerite odabrane datume i usluge.' : '')
  const stalePrices = available && !servicePricesMatch(quote.data, selected)
  const snapshot = usePriceChange(
    JSON.stringify(reservationKeys.quote(request)),
    available ? quote.data : undefined,
    stalePrices || (available && cents(dailyPrice) !== cents(quote.data.daily_price)),
    initialDraft.snapshot,
  )
  // Keep the header login bridge in sync with the current in-memory selection (#268).
  useEffect(() => {
    registerActivePublicSelection({
      vessel: vesselId,
      vesselName,
      start_date: period.start_date,
      end_date: period.end_date,
      services: ids,
      ...(originSearch ? { originSearch } : {}),
    })
    return () => registerActivePublicSelection(null)
  }, [vesselId, vesselName, period, ids, originSearch])

  useEffect(() => {
    setSelectionStorageErrorListener((targetVesselId) => {
      if (targetVesselId === vesselId) setStorageError(true)
    })
    return () => setSelectionStorageErrorListener(null)
  }, [vesselId])

  useEffect(() => {
    if (!storageError) return
    storageAlertRef.current?.focus({ preventScroll: true })
    storageAlertRef.current?.scrollIntoView({ block: 'center' })
  }, [storageError])

  // The header login can be used before the first quote arrives.
  useEffect(() => {
    if ((window.history.state?.key ?? 'default') !== key) return
    saveHistoryReservationDraft({ vessel: vesselId, ...period, services: ids }, snapshot, user?.id)
    savePublicSelection({
      vessel: vesselId,
      vesselName,
      start_date: period.start_date,
      end_date: period.end_date,
      services: ids,
      ...(originSearch ? { originSearch } : {}),
    })
  }, [period, ids, vesselId, vesselName, originSearch, key, snapshot, user?.id])

  const refreshServices = services.refetch

  // Refresh once per conflicting response. The quote remains authoritative even if the
  // catalogue still lags behind.
  useEffect(() => {
    if (serviceError) lastServiceError.current = serviceError
    if (!stalePrices && !serviceError) return
    void refreshServices()
  }, [stalePrices, serviceError, refreshServices, quote.dataUpdatedAt, quote.errorUpdatedAt])

  // A cached catalogue can be missing a restored service. Wait for a successful refresh.
  useEffect(() => {
    if (!unresolvedServices || !services.isSuccess || services.fetchStatus !== 'idle') return
    setServiceWarning(lastServiceError.current || 'Odabrana dodatna usluga više nije dostupna.')
    lastServiceError.current = ''
    setIds(ids.filter((id) => services.data.some((service) => service.id === id)))
  }, [ids, unresolvedServices, services.data, services.isSuccess, services.fetchStatus])

  function proceed() {
    if (!available) return
    setStorageError(false)
    // Keep the terms displayed before login. Inconsistent item prices need explicit review.
    const offer = stalePrices ? undefined : reviewedOffer(vessel, quote.data, selected)
    const draft = {
      start_date: request.start_date,
      end_date: request.end_date,
      services: request.services,
      offer,
    }
    const selectionSaved = savePublicSelection({
      vessel: vesselId,
      vesselName,
      start_date: request.start_date,
      end_date: request.end_date,
      services: request.services,
      ...(originSearch ? { originSearch } : {}),
    })
    if (!user) {
      try {
        saveReservationDraft(request, offer)
      } catch {
        setStorageError(true)
        return
      }
    }
    if (status !== 'authenticated' && !selectionSaved) {
      setStorageError(true)
      return
    }
    saveHistoryReservationDraft(request, undefined, user?.id)
    void navigate(`/plovila/${vesselId}/rezervacija`, {
      state: {
        ...(user ? { draft, ownerId: user.id, resumeEntry: state?.requestEntry } : {}),
        backTo: `${pathname}${search}`,
        ...(originSearch ? { originSearch } : {}),
      },
    })
  }

  const hasServices = Boolean(services.data && services.data.length > 0)

  return (
    <Stack gap="lg" miw={0}>
      <Stack gap="lg" className={styles.rental}>
        <Stack gap="xs">
          <Title ref={headingRef} order={2} tabIndex={-1} className={styles.rentalHeading}>
            Termin najma
          </Title>
          {hasServices && (
            <Button
              hiddenFrom="md"
              variant="light"
              onClick={() => {
                servicesHeading.current?.focus({ preventScroll: true })
                servicesHeading.current?.scrollIntoView()
              }}
            >
              Vidi dodatne usluge
            </Button>
          )}
          {offline && (
            <Alert role="status" color="yellow">
              Nema internetske veze. Nakon ponovnog spajanja provjerit ćemo termin i cijenu.
            </Alert>
          )}
          {busy.isPending ? (
            !offline && <PageLoader />
          ) : busy.isError ? (
            <>
              <LoadError retry={busy.refetch} pending={busy.isFetching} />
              {complete && (
                <Text>Odabrani termin: {formatDateRange(period.start_date, period.end_date)}</Text>
              )}
            </>
          ) : (
            <RentalPeriodPicker
              today={today}
              busy={busy.data}
              value={period}
              maxDate={busyUntil}
              onChange={(next) => {
                lastServiceError.current = ''
                setServiceWarning('')
                setStorageError(false)
                setPeriod(next)
              }}
            />
          )}
          {periodError && (
            <Text role="alert" c="red.8">
              {periodError}
            </Text>
          )}
          {available && (
            <Text c="teal.9" role="status">
              Termin je dostupan.
            </Text>
          )}
          {checking && (
            <Text role="status" c="dimmed">
              Provjeravamo termin i cijenu…
            </Text>
          )}
          {ready && !quote.data.available && (
            <Alert role="alert" color="red">
              Termin nije dostupan. Odaberite drugi termin.
            </Alert>
          )}
        </Stack>
        <Divider />
        <Stack gap="xs">
          <Title ref={servicesHeading} tabIndex={-1} className={styles.rentalHeading} order={2}>
            Dodatne usluge
          </Title>
          {(serviceError || serviceWarning) && (
            <Text role="alert" id={serviceErrorId} c="red.8">
              {serviceError || serviceWarning}
            </Text>
          )}
          {services.isError && <LoadError retry={services.refetch} pending={services.isFetching} />}
          {unresolvedServices && services.isError && (
            <Stack gap="xs" align="start">
              <Text size="sm" c="dimmed">
                Odabrane dodatne usluge ne mogu se provjeriti dok se popis ne učita.
              </Text>
              <Button
                size="sm"
                mih={44}
                variant="subtle"
                onClick={() => {
                  lastServiceError.current = ''
                  setServiceWarning('')
                  setStorageError(false)
                  setIds([])
                }}
              >
                Nastavi bez dodatnih usluga
              </Button>
            </Stack>
          )}
          {services.isPending || (unresolvedServices && services.isFetching) ? (
            !offline && <PageLoader />
          ) : unresolvedServices || !services.data ? null : services.data.length === 0 ? (
            <Text>Nema dodatnih usluga.</Text>
          ) : (
            <ServiceChoices
              services={services.data}
              ids={ids}
              errorId={serviceError ? serviceErrorId : undefined}
              hideSelectedPrices={stalePrices}
              onChange={(next) => {
                lastServiceError.current = ''
                setServiceWarning('')
                setStorageError(false)
                setIds(next)
              }}
            />
          )}
        </Stack>
        {!complete && busy.isSuccess && (
          <Text size="sm" c="dimmed">
            Za procjenu cijene odaberite datum preuzimanja i povrata.
          </Text>
        )}
        {snapshot?.changed && (
          <Alert role="status" color="yellow">
            Cijena se promijenila. Provjerite novu procjenu prije nastavka.
          </Alert>
        )}
        {checking && <Skeleton height={190} radius="sm" aria-hidden />}
        {canQuote && !offline && !invalid && (available || quote.isError) && (
          <Stack gap="xs" bg="blue.0" p="sm" bdrs="sm">
            <Title order={2} size="h3">
              Procjena cijene
            </Title>
            <Text size="sm">{formatDateRange(period.start_date, period.end_date)}</Text>
            {quote.isError ? (
              <LoadError retry={quote.refetch} pending={quote.isFetching} />
            ) : (
              <PriceEstimate quote={quote.data} services={selected} itemize={!stalePrices} />
            )}
          </Stack>
        )}
        {(status === 'anonymous' || user?.role === 'KORISNIK') && (
          <>
            {storageError && (
              <Alert ref={storageAlertRef} tabIndex={-1} role="alert" color="red">
                Odabir nije moguće spremiti. Omogućite pohranu podataka u pregledniku i pokušajte
                ponovno.
              </Alert>
            )}
            <Button fullWidth size="md" mih={44} disabled={!available} onClick={proceed}>
              {status === 'anonymous' ? 'Prijavi se i nastavi' : 'Nastavi na zahtjev'}
            </Button>
            {status === 'anonymous' && (
              <Text size="sm" c="dimmed">
                Prijavite se za nastavak. Odabrani termin i usluge ostat će spremljeni.
              </Text>
            )}
          </>
        )}
      </Stack>
      <WeatherForecast vesselId={vesselId} portName={portName} period={complete ? period : null} />
    </Stack>
  )
}
