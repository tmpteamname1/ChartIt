import {
  Alert,
  Button,
  Checkbox,
  Divider,
  Group,
  Skeleton,
  Stack,
  Text,
  Title,
} from '@mantine/core'
import { useNetwork } from '@mantine/hooks'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type Ref } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import {
  getBusyPeriods,
  getQuote,
  getVesselServices,
  reservationKeys,
  type Quote,
  type VesselService,
} from '../../api/reservations'
import { useAuth } from '../../auth/AuthContext'
import { ApiError } from '../../api/client'
import PageLoader from '../../components/PageLoader'
import { RentalPeriodPicker } from '../../components/RentalPeriodPicker'
import { WeatherForecast } from '../../components/WeatherForecast'
import { formatDateRange, formatPrice } from '../../utils/format'
import { conflict, searchPeriod, todayInZagreb } from '../../utils/rentalPeriod'
import {
  readHistoryReservationDraft,
  saveHistoryReservationDraft,
  saveReservationDraft,
} from '../../utils/reservationDraft'
import { LoadError } from '../../components/LoadError'
import styles from './VesselDetailsPage.module.css'

// API amounts have two decimal places. Keep comparisons and subtraction in integer cents.
function cents(price: string) {
  const [whole, fraction = ''] = price.split('.')
  return BigInt(whole + fraction.padEnd(2, '0'))
}

function PriceEstimate({ quote, services }: { quote: Quote; services: VesselService[] }) {
  const rent = cents(quote.total) - cents(quote.services_total)
  const rentalAmount = `${rent / 100n}.${String(rent % 100n).padStart(2, '0')}`
  return (
    <Stack gap="xs">
      <Group justify="space-between">
        <Text>
          Najam: {quote.days} {quote.days % 10 === 1 && quote.days % 100 !== 11 ? 'dan' : 'dana'} ×{' '}
          <span className={styles.price}>{formatPrice(quote.daily_price)}</span>
        </Text>
        <span className={styles.price}>{formatPrice(rentalAmount)}</span>
      </Group>
      {services.length > 0 && (
        <Group justify="space-between">
          <Text>{services.map((service) => service.name).join(', ')}</Text>
          <span className={styles.price}>{formatPrice(quote.services_total)}</span>
        </Group>
      )}
      <Divider />
      <Group justify="space-between" fw={700} fz="lg" c="blue.9" aria-live="polite">
        <span>Procjena ukupno</span>
        <span className={styles.price}>{formatPrice(quote.total)}</span>
      </Group>
      <Text c="dimmed" size="sm">
        Konačni iznos provjerit ćemo pri slanju zahtjeva.
      </Text>
    </Stack>
  )
}

export function VesselRental({
  vesselId,
  portName,
  dailyPrice,
  headingRef,
}: {
  vesselId: number
  portName: string
  dailyPrice: string
  headingRef: Ref<HTMLHeadingElement>
}) {
  const { online } = useNetwork()
  const { status, user } = useAuth()
  const navigate = useNavigate()
  const { state, key } = useLocation()
  const servicesHeading = useRef<HTMLHeadingElement>(null)
  const [params] = useSearchParams()
  const today = todayInZagreb()
  const [initialDraft] = useState(() => {
    const draft = readHistoryReservationDraft(state, vesselId, today)
    if (draft) {
      return {
        period: { start_date: draft.start_date, end_date: draft.end_date },
        services: draft.services,
      }
    }
    return { period: searchPeriod(params, today), services: [] as number[] }
  })
  const [period, setPeriod] = useState(initialDraft.period)
  const [ids, setIds] = useState<number[]>(initialDraft.services)
  // Keep edits on this history entry only, even before the request form is opened.
  useEffect(() => {
    if (period === initialDraft.period && ids === initialDraft.services) return
    if ((window.history.state?.key ?? 'default') !== key) return
    saveHistoryReservationDraft({ vessel: vesselId, ...period, services: ids })
  }, [period, ids, initialDraft, vesselId, key])

  const [serviceWarning, setServiceWarning] = useState('')
  const [storageError, setStorageError] = useState(false)
  const lastServiceError = useRef('')
  const busy = useQuery({
    queryKey: reservationKeys.busyPeriods(vesselId),
    queryFn: ({ signal }) => getBusyPeriods(vesselId, signal),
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
  const stalePrices =
    available &&
    selected.reduce((sum, service) => sum + cents(service.price), 0n) !==
      cents(quote.data.services_total)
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
    setStorageError(false)
    const draft = {
      start_date: request.start_date,
      end_date: request.end_date,
      services: request.services,
    }
    try {
      saveReservationDraft(request)
    } catch {
      if (status !== 'authenticated') {
        setStorageError(true)
        return
      }
    }
    saveHistoryReservationDraft(request)
    void navigate(`/plovila/${vesselId}/rezervacija`, { state: { draft } })
  }

  return (
    <Stack gap="lg" miw={0}>
      <Stack gap="lg" className={styles.rental}>
        <Stack gap="xs">
          <Title ref={headingRef} order={2} tabIndex={-1} className={styles.rentalHeading}>
            Termin najma
          </Title>
          <Button
            hiddenFrom="md"
            variant="light"
            onClick={() => {
              servicesHeading.current?.focus({ preventScroll: true })
              servicesHeading.current?.scrollIntoView()
            }}
          >
            Na usluge i cijenu
          </Button>
          {offline && (
            <Alert role="status" color="yellow">
              Nema internetske veze. Nakon ponovnog spajanja provjerit ćemo termin i cijenu.
            </Alert>
          )}
          {busy.isPending ? (
            <PageLoader />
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
            <Text c="teal.8" role="status">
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
            <Text role="alert" c="red.8">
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
            <PageLoader />
          ) : unresolvedServices || !services.data ? null : services.data.length === 0 ? (
            <Text>Nema dodatnih usluga.</Text>
          ) : (
            <>
              {services.data.map((service) => (
                <Checkbox
                  key={service.id}
                  classNames={{ input: styles.serviceInput, label: styles.service }}
                  styles={{ body: { alignItems: 'center' }, labelWrapper: { flex: 1 } }}
                  checked={ids.includes(service.id)}
                  label={
                    <>
                      <span>{service.name}</span>
                      {!(stalePrices && ids.includes(service.id)) && (
                        <span className={styles.price}>{formatPrice(service.price)}</span>
                      )}
                    </>
                  }
                  onChange={() => {
                    lastServiceError.current = ''
                    setServiceWarning('')
                    setStorageError(false)
                    setIds((current) =>
                      current.includes(service.id)
                        ? current.filter((id) => id !== service.id)
                        : [...current, service.id],
                    )
                  }}
                />
              ))}
              <Text size="sm" c="dimmed">
                Cijena usluge vrijedi za cijeli najam.
              </Text>
            </>
          )}
        </Stack>
        {!complete && busy.isSuccess && (
          <Text size="sm" c="dimmed">
            Za procjenu cijene odaberite datum preuzimanja i povrata.
          </Text>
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
              <>
                {(stalePrices || cents(dailyPrice) !== cents(quote.data.daily_price)) && (
                  <Text role="status" fw={600}>
                    Cijena se promijenila. Provjerite novu procjenu prije nastavka.
                  </Text>
                )}
                <PriceEstimate quote={quote.data} services={selected} />
              </>
            )}
          </Stack>
        )}
        {(status === 'anonymous' || user?.role === 'KORISNIK') && (
          <>
            {storageError && (
              <Alert role="alert" color="red">
                Odabir nije moguće spremiti. Omogućite pohranu podataka u pregledniku i pokušajte
                ponovno.
              </Alert>
            )}
            <Button fullWidth size="md" mih={44} disabled={!available} onClick={proceed}>
              Nastavi na zahtjev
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
