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
} from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { useDisclosure, useMediaQuery } from '@mantine/hooks'
import { IconCalendar, IconAdjustmentsHorizontal } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import dayjs from 'dayjs'
import 'dayjs/locale/hr'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router' //citanje i mijenjanje parametra u URL adresi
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
import { resultSummary, searchFilters } from '../../utils/vesselSearch'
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
      <Paper p="lg" radius="md" withBorder>
        {children}
      </Paper>
    )
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title="Filtri"
      fullScreen
      closeButtonProps={{ 'aria-label': 'Zatvori filtre', size: 44 }}
    >
      {children}
    </Modal>
  )
}

function HomePage() {
  //parametri url adrese, mijenjanje tih parametra
  const [urlParams, setSearchParams] = useSearchParams()
  const searchParams = searchFilters(urlParams)
  const mobile = useMediaQuery('(width < 48em)', undefined, { getInitialValueInEffect: false })
  const [opened, panel] = useDisclosure()
  const startField = useRef<HTMLButtonElement>(null)
  const endField = useRef<HTMLButtonElement>(null)
  const [dateError, setDateError] = useState<{ start?: string; end?: string }>({})
  const filters = readFilters(searchParams) //spremamo aktivne filtere u filters
  const [draftState, setDraftState] = useState<{ url: string; params: URLSearchParams } | null>(
    null,
  )
  const draftSearchParams =
    draftState?.url === searchParams.toString() ? draftState.params : searchParams
  const draftFilters = readFilters(draftSearchParams)
  const today = todayInZagreb()
  const start = draftFilters.start_date
  const end = draftFilters.end_date
  const earliestEnd = dayjs(start || today)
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
    popoverProps: { withinPortal: !mobile, classNames: { dropdown: styles.calendar } },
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

  //plovila
  const vesselsQuery = useQuery({
    queryKey: catalogKeys.vessels(filters),
    queryFn: ({ signal }) => getVessels(filters, signal),
    // Never label cards from a previous period as available for new dates.
    placeholderData: (data, previous) => {
      const period = previous?.queryKey[2]
      if (period?.start_date === filters.start_date && period?.end_date === filters.end_date)
        return data
    },
    retry: (count, error) =>
      !(error instanceof ApiError && error.code === 'not_found') && count < 3,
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

  //primamo key i vrijednost npr ('port', '3');
  //key naziv filtera koji zalimo mijenjati a value je nova vrijednost
  const updateFilter = (key: keyof VesselFilters, value: string | number | null) => {
    if (key === 'start_date' || key === 'end_date') setDateError({})
    setDraftState((current) => {
      const currentParams = current?.url === searchParams.toString() ? current.params : searchParams
      const next = new URLSearchParams(currentParams) //kopiramo postoji url kako ga ne bi izgubili
      if (value === null || value === '') {
        next.delete(key)
      } else {
        next.set(key, String(value))
      }
      if (key === 'start_date' && value && end && String(value) >= end) {
        next.delete('end_date')
      }
      return { url: searchParams.toString(), params: next }
    })
  }

  const closeFilters = () => {
    panel.close()
    setDateError({})
    setDraftState(null)
  }

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const currentDay = todayInZagreb()
    if ((start || end) && !searchPeriod(draftSearchParams, currentDay).start_date) {
      if (!start || start < currentDay) {
        setDateError({
          start: start ? 'Odaberite današnji ili kasniji datum.' : 'Odaberite početak termina.',
        })
        startField.current?.focus()
      } else {
        setDateError({ end: 'Odaberite kraj termina.' })
        endField.current?.focus()
      }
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
    setSearchParams(next)
  }

  //primjena stranice
  const updatePage = (page: number) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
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
  const results = vesselsQuery.data //sprema dohvacene podatke o plovlima u results
  const pageCount = results ? Math.ceil(results.count / PAGE_SIZE) : 0 //ukupan broj stranica
  const lookupsFailed = portsQuery.isError || categoriesQuery.isError || companiesQuery.isError

  return (
    //py razmak gore dolje
    <Container className={styles.homePage} size="xl" py="xl">
      <Stack gap="xl">
        <header className={styles.intro}>
          <Text c="blue.7" fw={700} size="sm" tt="uppercase">
            ChartIt · javna ponuda
          </Text>{' '}
          {/*naslov prve raznine*/}
          <Title order={1}>Pronađi plovilo</Title>
          <Text c="dimmed" maw={680}>
            Usporedi plovila različitih charter tvrtki i pronađi ono koje odgovara tvojem putovanju.
          </Text>
        </header>

        {mobile && (
          <Button
            variant="light"
            mih={44}
            leftSection={<IconAdjustmentsHorizontal size={20} aria-hidden />}
            onClick={panel.open}
          >
            Filtri
          </Button>
        )}
        <FilterPanel mobile={mobile} opened={opened} onClose={closeFilters}>
          <form onSubmit={applyFilters} className={styles.filters}>
            <Grid>
              <Grid.Col span={{ base: 12, sm: 6, lg: 4 }}>
                <DatePickerInput
                  {...dateProps}
                  ref={startField}
                  label="Termin od"
                  clearButtonProps={{ 'aria-label': 'Ukloni datum početka' }}
                  minDate={today}
                  value={start ?? null}
                  onChange={(value) => updateFilter('start_date', value)}
                  error={dateError.start}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, lg: 4 }}>
                <DatePickerInput
                  {...dateProps}
                  ref={endField}
                  label="Termin do"
                  clearButtonProps={{ 'aria-label': 'Ukloni datum završetka' }}
                  minDate={earliestEnd}
                  defaultDate={earliestEnd}
                  value={end ?? null}
                  onChange={(value) => updateFilter('end_date', value)}
                  error={dateError.end}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, lg: 4 }}>
                <TextInput
                  label="Pretraga po nazivu"
                  placeholder="npr. Adriana"
                  value={draftSearchParams.get('search') ?? ''}
                  onChange={(event) => updateFilter('search', event.currentTarget.value)}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, lg: 4 }}>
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
              <Grid.Col span={{ base: 12, sm: 6, lg: 4 }}>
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
              <Grid.Col span={{ base: 12, sm: 6, lg: 4 }}>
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
              <Grid.Col span={{ base: 12, sm: 6, lg: 2 }}>
                <NumberInput
                  label="Najmanje osoba"
                  min={1}
                  allowDecimal={false}
                  allowNegative={false}
                  value={draftFilters.people ?? ''}
                  onChange={(value) => updateFilter('people', value === '' ? null : String(value))}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6, lg: 3 }}>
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
              <Grid.Col span={{ base: 12, sm: 6, lg: 3 }}>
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
              <Grid.Col span={{ base: 12, sm: 6, lg: 4 }}>
                <Select //select sortiranje
                  label="Sortiranje"
                  data={orderingOptions}
                  value={draftFilters.ordering ?? 'name'}
                  onChange={(value) => updateFilter('ordering', value)}
                />
              </Grid.Col>
            </Grid>
            <Group justify="space-between" mt="md" className={styles.actions}>
              <Button type="button" variant="subtle" onClick={clearFilters}>
                Ukloni filtre
              </Button>
              <Button type="submit">{mobile ? 'Primijeni filtre' : 'Pretraži'}</Button>
            </Group>
          </form>
        </FilterPanel>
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
          <Group className={styles.resultsHeading} justify="space-between" align="end" mb="md">
            <div>
              <Text c="dimmed" size="sm">
                Plovila koja odgovaraju kriterijima
              </Text>
              <Title id="search-results-title" order={2}>
                Rezultati pretrage
              </Title>
            </div>{' '}
            {/*samo ako rezz postoji i daje odredeni broj  */}
            {results && (
              <Text c="dimmed" size="sm" aria-live="polite">
                {resultSummary(results.count, filters)}
              </Text>
            )}
          </Group>

          {vesselsQuery.isFetching && results && (
            <Text c="dimmed" size="sm" role="status" aria-live="polite">
              Učitavanje novih rezultata…
            </Text>
          )}

          {vesselsQuery.isPending && (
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

          {vesselsQuery.isError && !results && (
            <Alert color="red" title="Pretraga nije uspjela" role="alert">
              <Group justify="space-between" align="center">
                <Text size="sm">Podatke nije moguće učitati. Pokušajte ponovno kasnije.</Text>
                <Button size="xs" variant="light" onClick={() => void vesselsQuery.refetch()}>
                  Pokušaj ponovno
                </Button>
              </Group>
            </Alert>
          )}

          {results?.count === 0 && (
            <Paper className={styles.empty} p="xl" radius="md" withBorder>
              <Stack align="center" gap="xs">
                {' '}
                {/*aako su uvjeti zadovoljeni prikazi paper poruku */}
                <Title order={3}>Nema plovila za odabrane kriterije</Title>
                <Text c="dimmed">
                  {filters.start_date
                    ? 'Promijenite termin ili filtre.'
                    : 'Promijenite filtre ili ih uklonite pa pokušajte ponovno.'}
                </Text>
                <Button variant="light" onClick={clearFilters}>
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
