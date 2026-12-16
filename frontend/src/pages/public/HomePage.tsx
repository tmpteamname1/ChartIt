import {
  Alert,
  Button,
  Container, //sirina stranice
  Grid,
  Group,
  Modal,
  NumberInput,
  Paper,
  Pagination,
  Select,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  TextInput,
  Title,
  VisuallyHidden,
} from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { useDisclosure, useMediaQuery } from '@mantine/hooks'
import { IconCalendar, IconAdjustmentsHorizontal, IconSearch } from '@tabler/icons-react'
import { hashKey, useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import 'dayjs/locale/hr'
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { VesselCard } from '../../components/VesselCard' //react komponenta za prikaz pojedinog plovila
import {
  PAGE_SIZE,
  catalogKeys,
  getCategories,
  getCompanies,
  getPorts,
  getVessels,
  type VesselFilters,
  type VesselOrdering,
} from '../../api/catalog'
import { ApiError } from '../../api/client'
import { formatDate } from '../../utils/format'
import { searchPeriod, todayInZagreb } from '../../utils/rentalPeriod'
import { filterSummary, resultSummary, searchFilters } from '../../utils/vesselSearch'
import styles from './HomePage.module.css'

const ORDERING_VALUES: VesselOrdering[] = [
  //nacini sortiranja
  'name',
  '-name',
  'daily_price',
  '-daily_price',
  'length_m',
  '-length_m',
]
//opcije sorttiranja
const orderingOptions = [
  { value: 'name', label: 'Naziv: A–Ž' },
  { value: '-name', label: 'Naziv: Ž–A' },
  { value: 'daily_price', label: 'Cijena: najniža prvo' },
  { value: '-daily_price', label: 'Cijena: najviša prvo' },
  { value: 'length_m', label: 'Duljina: najkraća prvo' },
  { value: '-length_m', label: 'Duljina: najduža prvo' },
]

//>0 i samo cijele brojeve
function positiveInteger(value: string | null): number | undefined {
  if (value === null || value.trim() === '') {
    return undefined //ako je null ili prazan znak vracamo undefined
  }
  const number = Number(value) //tekst u broj

  return Number.isInteger(number) && number > 0 ? number : undefined
  //ako je intege i veccci od nule vrati 0 vrati ga inace ne
}

//prihvaca >= 0 i svi konacni brojevi
function NoNegativeNumber(value: string | null): number | undefined {
  if (value === null || value.trim() === '') {
    return undefined
  }

  const number = Number(value)

  return Number.isFinite(number) && number >= 0 ? number : undefined
} //zbog cijene moramo cijele i decimalne za provjeru min i max cijene

//da li je odabrani nacin sortiranja dopusten
//prima string ili null
function validOrdering(value: string | null): value is VesselOrdering {
  if (value === null) {
    return false
  }

  if (ORDERING_VALUES.includes(value as VesselOrdering)) {
    return true
  }

  return false
}
//vraca vesselFilters
//http://localhost:5173/?port=1&people=6&ordering=name
//searchParams sadrzi parametre iz URL adrese
function readFilters(searchParams: URLSearchParams): VesselFilters {
  const ordering = searchParams.get('ordering')
  //http://localhost:5173/?search=Adriana
  const search = searchParams.get('search')?.trim()
  //ako nije null trimaj
  return {
    start_date: searchParams.get('start_date') ?? undefined,
    end_date: searchParams.get('end_date') ?? undefined,
    port: positiveInteger(searchParams.get('port')),
    category: positiveInteger(searchParams.get('category')),
    company: positiveInteger(searchParams.get('company')),
    people: positiveInteger(searchParams.get('people')),
    min_price: NoNegativeNumber(searchParams.get('min_price')),
    max_price: NoNegativeNumber(searchParams.get('max_price')),
    search: search || undefined, //tekst pretrage
    ordering: validOrdering(ordering) ? ordering : undefined,
    page: positiveInteger(searchParams.get('page')),
  }
}

function FilterPanel({
  mobile,
  opened,
  onClose,
  children,
}: {
  mobile: boolean
  opened: boolean
  onClose: () => void
  children: ReactNode
}) {
  if (!mobile)
    return (
      <Paper p="md" radius="md" withBorder>
        {children}
      </Paper>
    )
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title="Filtri"
      fullScreen
      styles={{ header: { zIndex: 2 } }}
      classNames={{
        body: styles.filterBody,
        content: styles.filterPanel,
        title: styles.filterTitle,
      }}
      closeButtonProps={{ 'aria-label': 'Zatvori filtre', size: 44 }}
    >
      {children}
    </Modal>
  )
}

// Zagreb midnight always falls on a full UTC hour. Also check on return from a sleeping tab.
function watchDayChange(check: () => void) {
  const hour = 3_600_000
  let timer: number
  function schedule() {
    timer = window.setTimeout(
      () => {
        check()
        schedule()
      },
      hour - (Date.now() % hour),
    )
  }
  schedule()
  document.addEventListener('visibilitychange', check)
  return () => {
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', check)
  }
}

interface FilterDraft {
  key: string
  params: URLSearchParams
  error?: { start?: string; end?: string }
}

function HomePage() {
  //parametri url adrese, mijenjanje tih parametra
  const { key } = useLocation()
  const [urlParams, setSearchParams] = useSearchParams()
  const today = useSyncExternalStore(watchDayChange, todayInZagreb)
  const searchParams = searchFilters(urlParams, today)
  const mobile = useMediaQuery('(width < 48em)', undefined, { getInitialValueInEffect: false })
  const [opened, panel] = useDisclosure()
  const startField = useRef<HTMLButtonElement>(null)
  const endField = useRef<HTMLButtonElement>(null)
  const filters = readFilters(searchParams) //spremamo aktivne filtere u filters
  const ignoredPeriod =
    !filters.start_date && (urlParams.has('start_date') || urlParams.has('end_date'))
  const [draftState, setDraftState] = useState<FilterDraft | null>(null)
  const draft = draftState?.key === key ? draftState : null
  const draftSearchParams = draft?.params ?? searchParams
  const draftFilters = readFilters(draftSearchParams)
  const start = draftFilters.start_date
  const end = draftFilters.end_date
  const earliestEnd = dayjs(start && start >= today ? start : today)
    .add(1, 'day')
    .format('YYYY-MM-DD')
  const dateProps = {
    locale: 'hr',
    valueFormat: 'D. M. YYYY.',
    placeholder: 'Odaberite datum',
    clearable: true,
    leftSection: <IconCalendar size={18} aria-hidden />,
    getDayAriaLabel: formatDate,
    ariaLabels: {
      previousMonth: 'Prethodni mjesec',
      nextMonth: 'Sljedeći mjesec',
      previousYear: 'Prethodna godina',
      nextYear: 'Sljedeća godina',
      previousDecade: 'Prethodno desetljeće',
      nextDecade: 'Sljedeće desetljeće',
    },
    withCellSpacing: !mobile,
    popoverProps: {
      withinPortal: !mobile,
      classNames: { dropdown: styles.calendar },
      transitionProps: { duration: 0 },
      middlewares: { shift: { crossAxis: true } },
    },
    classNames: { day: styles.day },
  }

  //dohvacanje sa backenda
  //pocetna luka sprem u portsQuery
  const portsQuery = useQuery({
    queryKey: catalogKeys.ports(),
    queryFn: ({ signal }) => getPorts(signal),
  })
  //dohvacanje kategorije
  const categoriesQuery = useQuery({
    queryKey: catalogKeys.categories(),
    queryFn: ({ signal }) => getCategories(signal),
  })

  //kompanija

  const companiesQuery = useQuery({
    queryKey: catalogKeys.companies(),
    queryFn: ({ signal }) => getCompanies(signal),
  })

  const vesselsKey = catalogKeys.vessels(filters)
  const vesselsQuery = useQuery({
    queryKey: vesselsKey,
    queryFn: ({ signal }) => getVessels(filters, signal),
    // Only keep the previous catalogue when neither search checks availability.
    placeholderData: (data, previous) => {
      if (!filters.start_date && !previous?.queryKey[2].start_date) return data
    },
    retry: (count, error) =>
      !(error instanceof ApiError && (error.status === 400 || error.code === 'not_found')) &&
      count < 3,
  })

  useEffect(() => {
    if (
      vesselsQuery.error instanceof ApiError &&
      vesselsQuery.error.code === 'not_found' &&
      filters.page !== undefined
    ) {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current)
          next.delete('page')
          return next
        },
        { replace: true },
      )
    }
  }, [filters.page, setSearchParams, vesselsQuery.error])

  const updateFilter = (field: keyof VesselFilters, value: string | number | null) => {
    setDraftState((current) => {
      const active = current?.key === key ? current : null
      const next = new URLSearchParams(active?.params ?? searchParams)
      if (value === null || value === '') {
        next.delete(field)
      } else {
        next.set(field, String(value))
      }
      const previousEnd = next.get('end_date')
      if (field === 'start_date' && value && previousEnd && String(value) >= previousEnd) {
        next.delete('end_date')
      }
      const error = field === 'start_date' || field === 'end_date' ? undefined : active?.error
      return { key, params: next, error }
    })
  }

  const closeFilters = () => {
    panel.close()
    setDraftState(null)
  }

  function selectStart(value: string | null) {
    updateFilter('start_date', value)
    if (value && (!end || end <= value)) {
      endField.current?.focus()
      endField.current?.click()
    } else {
      startField.current?.focus()
    }
  }

  function selectEnd(value: string | null) {
    updateFilter('end_date', value)
    endField.current?.focus()
  }

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const currentDay = todayInZagreb()
    if ((start || end) && !searchPeriod(draftSearchParams, currentDay).start_date) {
      const needsStart = !start || start < currentDay
      const error = needsStart
        ? { start: start ? 'Odaberite današnji ili kasniji datum.' : 'Odaberite početak termina.' }
        : { end: 'Odaberite kraj termina.' }
      setDraftState({ key, params: draftSearchParams, error })
      const field = needsStart ? startField : endField
      field.current?.focus()
      return
    }
    const next = new URLSearchParams(draftSearchParams)
    next.delete('page') //krecemo od prve stranice
    const search = next.get('search')?.trim()
    if (search) {
      next.set('search', search)
    } else {
      next.delete('search')
    }
    closeFilters()
    // Reordering URL parameters does not change the query key, so React Query
    // will not fetch again on its own. Replace equivalent URLs without adding history.
    const sameSearch = hashKey(catalogKeys.vessels(readFilters(next))) === hashKey(vesselsKey)
    if (sameSearch) {
      void vesselsQuery.refetch({ cancelRefetch: false })
    }
    if (next.toString() !== urlParams.toString()) {
      setSearchParams(next, { replace: sameSearch })
    }
  }

  //primjena stranice
  const updatePage = (page: number) => {
    closeFilters()
    setSearchParams((current) => {
      const next = searchFilters(current)
      if (page === 1) {
        next.delete('page')
      } else {
        next.set('page', String(page)) //stavi broj stranice u URL
      }
      return next
    })
  }

  const clearFilters = () => {
    closeFilters()
    setSearchParams({})
  } //brise sve parametre
  // Cached availability (including an empty list) can change between visits.
  const availabilityPaused = Boolean(filters.start_date) && vesselsQuery.isPaused
  const results =
    filters.start_date && (vesselsQuery.fetchStatus !== 'idle' || vesselsQuery.isError)
      ? undefined
      : vesselsQuery.data
  // The two dates are a single filter. Ordering and pagination don't narrow the result set.
  const filterCount = Object.entries(filters).filter(
    ([name, value]) => value !== undefined && !['end_date', 'ordering', 'page'].includes(name),
  ).length
  const summary =
    mobile &&
    filterSummary(filters, portsQuery.data, categoriesQuery.data, companiesQuery.data?.results)
  const pageCount = results ? Math.ceil(results.count / PAGE_SIZE) : 0 //ukupan broj stranica
  const lookupsFailed = portsQuery.isError || categoriesQuery.isError || companiesQuery.isError

  return (
    <Container className={styles.homePage} size="xl" py={{ base: 0, sm: 'sm' }} px={0}>
      <Stack gap={mobile ? 'md' : 'lg'}>
        <header className={styles.intro}>
          <Title order={1} fz={{ base: 'clamp(1.25rem, 6vw, 1.65rem)', sm: 'h1' }}>
            Pronađi plovilo
          </Title>
          {mobile ? (
            <Button
              variant="light"
              mih={44}
              px="sm"
              leftSection={<IconAdjustmentsHorizontal size={18} aria-hidden />}
              onClick={panel.open}
            >
              {filterCount ? `Filtri (${filterCount})` : 'Filtri'}
            </Button>
          ) : (
            <Text c="dimmed">
              Usporedi plovila različitih charter tvrtki i pronađi ono koje odgovara tvojem
              putovanju.
            </Text>
          )}
        </header>
        <FilterPanel mobile={mobile} opened={opened} onClose={closeFilters}>
          <form onSubmit={applyFilters} className={styles.filters}>
            <Grid rowGap={{ base: 'md', sm: 'sm' }}>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <DatePickerInput
                  {...dateProps}
                  ref={startField}
                  label="Termin od"
                  clearButtonProps={{ 'aria-label': 'Ukloni datum početka' }}
                  minDate={today}
                  defaultDate={today}
                  getDayProps={(date) => ({
                    'data-autofocus': date === (start ?? today) || undefined,
                  })}
                  value={start ?? null}
                  onChange={selectStart}
                  error={draft?.error?.start}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <DatePickerInput
                  {...dateProps}
                  ref={endField}
                  label="Termin do"
                  clearButtonProps={{ 'aria-label': 'Ukloni datum završetka' }}
                  minDate={earliestEnd}
                  defaultDate={earliestEnd}
                  getDayProps={(date) => ({
                    'data-autofocus': date === (end ?? earliestEnd) || undefined,
                  })}
                  value={end ?? null}
                  onChange={selectEnd}
                  error={draft?.error?.end}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <TextInput
                  label="Pretraga po nazivu"
                  placeholder="npr. Adriana"
                  value={draftSearchParams.get('search') ?? ''}
                  onChange={(event) => updateFilter('search', event.currentTarget.value)}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <Select
                  clearable
                  label="Polazna luka"
                  placeholder={portsQuery.isPending ? 'Učitavanje luka…' : 'Sve luke'}
                  data={(portsQuery.data ?? []).map((port) => ({
                    value: String(port.id),
                    label: port.name,
                  }))} //ako je undefined onda null inace dodijeli string
                  value={draftFilters.port === undefined ? null : String(draftFilters.port)}
                  onChange={(value) => updateFilter('port', value)}
                  disabled={portsQuery.isPending || portsQuery.isError}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <Select
                  clearable
                  label="Kategorija plovila"
                  placeholder={
                    categoriesQuery.isPending ? 'Učitavanje kategorija…' : 'Sve kategorije'
                  } //ako psotoje podaci o lukama koristi ih a ako ne postoje koristi prazan niz
                  data={(categoriesQuery.data ?? []).map((category) => ({
                    value: String(category.id),
                    label: category.name,
                  }))}
                  value={draftFilters.category === undefined ? null : String(draftFilters.category)}
                  onChange={(value) => updateFilter('category', value)}
                  disabled={categoriesQuery.isPending || categoriesQuery.isError}
                />
              </Grid.Col>{' '}
              {/*bas na mobu  cijeli na manjim ekranima pola a na velikima 1/3 */}
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <Select
                  clearable
                  label="Tvrtka"
                  placeholder={companiesQuery.isPending ? 'Učitavanje tvrtki…' : 'Sve tvrtke'}
                  data={(companiesQuery.data?.results ?? []).map((company) => ({
                    value: String(company.id),
                    label: company.name,
                  }))} //ako ne postoji ta firma daj null a ako postoji id u string
                  value={draftFilters.company === undefined ? null : String(draftFilters.company)}
                  onChange={(value) => updateFilter('company', value)}
                  disabled={companiesQuery.isPending || companiesQuery.isError}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 2 }}>
                <NumberInput
                  label="Najmanje osoba"
                  min={1}
                  allowDecimal={false}
                  allowNegative={false}
                  value={draftFilters.people ?? ''}
                  onChange={(value) => updateFilter('people', value === '' ? null : String(value))}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                <NumberInput
                  label="Najniža cijena (€ / dan)"
                  min={0} //min cijena
                  decimalScale={2}
                  allowNegative={false}
                  value={draftFilters.min_price ?? ''}
                  onChange={(value) =>
                    updateFilter('min_price', value === '' ? null : String(value))
                  }
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                <NumberInput
                  label="Najviša cijena (€ / dan)"
                  min={0}
                  decimalScale={2}
                  allowNegative={false}
                  value={draftFilters.max_price ?? ''}
                  onChange={(value) =>
                    updateFilter('max_price', value === '' ? null : String(value))
                  }
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                <Select //select sortiranje
                  label="Sortiranje"
                  data={orderingOptions}
                  value={draftFilters.ordering ?? 'name'}
                  onChange={(value) => updateFilter('ordering', value)}
                />
              </Grid.Col>
            </Grid>
            <Group justify="space-between" gap="xs" mt="md" className={styles.actions}>
              <Button type="button" variant="subtle" px="sm" onClick={clearFilters}>
                Ukloni filtre
              </Button>
              <Button
                type="submit"
                leftSection={mobile ? undefined : <IconSearch size={17} aria-hidden />}
              >
                {mobile ? 'Primijeni filtre' : 'Pretraži'}
              </Button>
            </Group>
          </form>
        </FilterPanel>
        {ignoredPeriod && (
          <Alert color="yellow" title="Termin nije primijenjen" role="status">
            Prikazujemo rezultate bez provjere dostupnosti. Odaberite novi početak i kraj termina.
          </Alert>
        )}
        {lookupsFailed && (
          <Alert color="red" mt="md" title="Filtre nije moguće učitati" role="alert">
            <Group justify="space-between" align="center">
              <Text size="sm">Podatke nije moguće učitati. Pokušajte ponovno.</Text>
              <Button
                size="xs"
                variant="light"
                onClick={() => {
                  void portsQuery.refetch()
                  void categoriesQuery.refetch()
                  void companiesQuery.refetch()
                }}
              >
                Pokušaj ponovno
              </Button>
            </Group>
          </Alert>
        )}

        <section aria-labelledby="search-results-title">
          <Stack gap={6} mb="sm">
            <Group justify="space-between" gap="xs">
              {mobile ? (
                <VisuallyHidden component="h2" id="search-results-title">
                  Rezultati pretrage
                </VisuallyHidden>
              ) : (
                <Title id="search-results-title" order={2} size="h3">
                  Rezultati pretrage
                </Title>
              )}
              {results && (
                <Group
                  gap="xs"
                  wrap="nowrap"
                  c={filters.start_date ? 'blue.9' : 'dimmed'}
                  aria-live="polite"
                >
                  {filters.start_date && (
                    <IconCalendar size={20} style={{ flexShrink: 0 }} aria-hidden />
                  )}
                  <Text fw={600}>{resultSummary(results.count, filters, mobile)}</Text>
                </Group>
              )}
            </Group>
            {summary && (
              <Text size="sm" c="gray.7" className={styles.summary}>
                {summary}
              </Text>
            )}
          </Stack>

          {vesselsQuery.isFetching && results && (
            <Text c="dimmed" size="sm" role="status" aria-live="polite">
              Učitavanje novih rezultata…
            </Text>
          )}

          {availabilityPaused && (
            <Alert color="yellow" role="status">
              Nema veze s poslužiteljem. Dostupnost ćemo provjeriti kad se veza obnovi.
            </Alert>
          )}

          {!availabilityPaused &&
            (vesselsQuery.isPending || (vesselsQuery.isFetching && !results)) && (
              <div className={styles.loading} role="status" aria-live="polite">
                <Text c="dimmed">Učitavanje rezultata…</Text>
                <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} aria-hidden="true">
                  {Array.from({ length: 6 }, (_, index) => (
                    <Paper key={index} p="sm" withBorder>
                      <Skeleton height={150} />
                      <Skeleton height={18} mt="md" width="65%" />
                      <Skeleton height={14} mt="sm" />
                      <Skeleton height={14} mt="xs" width="45%" />
                    </Paper>
                  ))}
                </SimpleGrid>
              </div>
            )}

          {vesselsQuery.isError && !vesselsQuery.isFetching && !availabilityPaused && !results && (
            <Alert color="red" title="Pretraga nije uspjela" role="alert">
              <Group justify="space-between" align="center">
                <Text size="sm">
                  {vesselsQuery.error instanceof ApiError && vesselsQuery.error.status === 400
                    ? 'Provjerite odabrane filtre pa ponovno pokrenite pretragu.'
                    : 'Podatke nije moguće učitati. Pokušajte ponovno kasnije.'}
                </Text>
                <Button size="xs" variant="light" onClick={() => void vesselsQuery.refetch()}>
                  Pokušaj ponovno
                </Button>
              </Group>
            </Alert>
          )}

          {results?.count === 0 && (
            <Paper className={styles.empty} p="xl" radius="md" withBorder ta="center">
              <Stack align="center" gap="xs">
                {' '}
                {/*aako su uvjeti zadovoljeni prikazi paper poruku */}
                <Title order={3}>Nema plovila za odabrane kriterije</Title>
                <Text c="dimmed">
                  {filters.start_date
                    ? 'Promijenite termin ili filtre.'
                    : 'Promijenite filtre ili ih uklonite pa pokušajte ponovno.'}
                </Text>
                <Button variant="light" mih={mobile ? 44 : undefined} onClick={clearFilters}>
                  Ukloni filtre
                </Button>
              </Stack>
            </Paper>
          )}

          {results && results.count > 0 && (
            <>
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
                {results.results.map((vessel) => (
                  //za svako plovilo zovemo VesselCard
                  <VesselCard key={vessel.id} vessel={vessel} />
                ))}
              </SimpleGrid>
              {pageCount > 1 && (
                <Group justify="center" mt="xl">
                  <Pagination
                    total={pageCount}
                    value={filters.page ?? 1}
                    onChange={updatePage}
                    aria-label="Stranice rezultata"
                  />
                </Group>
              )}
            </>
          )}
        </section>
      </Stack>
    </Container>
  )
}

export default HomePage
