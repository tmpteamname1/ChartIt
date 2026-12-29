import {
  Alert,
  Button,
  Collapse,
  Container,
  Grid,
  Group,
  Modal,
  NumberInput,
  Pagination,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
  VisuallyHidden,
} from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { useDisclosure, useMediaQuery } from '@mantine/hooks'
import {
  IconAdjustmentsHorizontal,
  IconChevronDown,
  IconChevronUp,
  IconSearch,
  IconX,
} from '@tabler/icons-react'
import { hashKey, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
import { useLocation, useSearchParams } from 'react-router'
import { calendarProps } from '../../components/calendarProps'
import { useClearableField } from '../../components/useClearableField'
import { LoadError } from '../../components/LoadError'
import { VesselListSkeleton } from '../../components/VesselListSkeleton'
import { VesselCard } from '../../components/VesselCard'
import {
  type VesselListParams,
  catalogKeys,
  getCategories,
  getCompanies,
  getCompany,
  getPorts,
  getVessels,
  type VesselFilters,
  type VesselOrdering,
} from '../../api/catalog'
import { ApiError } from '../../api/client'
import { formatDate, formatPrice } from '../../utils/format'
import { latestReturn, searchPeriod, todayInZagreb } from '../../utils/rentalPeriod'
import {
  type AppliedFilter,
  appliedFilters,
  parsePriceParam,
  restoreVesselPosition,
  resultRangeSummary,
  searchFilters,
} from '../../utils/vesselSearch'
import styles from './HomePage.module.css'

// Full rows in the three-column desktop and two-column tablet grids.
const SEARCH_PAGE_SIZE = 24
const SLOW_LOADING_MS = 4_000

const orderingOptions: { value: VesselOrdering; label: string }[] = [
  { value: 'name', label: 'Naziv: A–Ž' },
  { value: '-name', label: 'Naziv: Ž–A' },
  { value: 'daily_price', label: 'Cijena: najniža prvo' },
  { value: '-daily_price', label: 'Cijena: najviša prvo' },
  { value: 'length_m', label: 'Duljina: najkraća prvo' },
  { value: '-length_m', label: 'Duljina: najduža prvo' },
]

function positiveInteger(value: string | null): number | undefined {
  if (value === null || value.trim() === '') {
    return undefined
  }
  const number = Number(value)

  return Number.isSafeInteger(number) && number > 0 ? number : undefined
}

function validOrdering(value: string | null): value is VesselOrdering {
  return orderingOptions.some((option) => option.value === value)
}

function readFilters(searchParams: URLSearchParams): VesselListParams {
  const ordering = searchParams.get('ordering')
  const search = searchParams.get('search')?.trim()
  const minParsed = parsePriceParam(searchParams.get('min_price'))
  const maxParsed = parsePriceParam(searchParams.get('max_price'))

  return {
    page_size: SEARCH_PAGE_SIZE,
    start_date: searchParams.get('start_date') ?? undefined,
    end_date: searchParams.get('end_date') ?? undefined,
    port: positiveInteger(searchParams.get('port')),
    category: positiveInteger(searchParams.get('category')),
    company: positiveInteger(searchParams.get('company')),
    people: positiveInteger(searchParams.get('people')),
    min_price: minParsed.value,
    max_price: maxParsed.value,
    search: search || undefined,
    ordering: validOrdering(ordering) ? ordering : undefined,
    page: positiveInteger(searchParams.get('page')),
  }
}

function normalizedFilterSignature(searchParams: URLSearchParams): string {
  const parsed = readFilters(searchParams)
  const minRaw = searchParams.get('min_price')?.trim() ?? ''
  const maxRaw = searchParams.get('max_price')?.trim() ?? ''
  return JSON.stringify({
    start_date: parsed.start_date ?? '',
    end_date: parsed.end_date ?? '',
    port: parsed.port ?? '',
    category: parsed.category ?? '',
    company: parsed.company ?? '',
    people: parsed.people ?? '',
    min_price: parsed.min_price ?? minRaw,
    max_price: parsed.max_price ?? maxRaw,
    search: parsed.search ?? '',
  })
}

function countSecondaryFilters(filters: VesselListParams, searchParams: URLSearchParams): number {
  let count = 0
  if (filters.search) count += 1
  if (filters.category !== undefined) count += 1
  if (filters.company !== undefined) count += 1
  if (searchParams.get('min_price')?.trim() || searchParams.get('max_price')?.trim()) count += 1
  return count
}

function hasSecondaryFilter(filters: VesselListParams, searchParams: URLSearchParams): boolean {
  return countSecondaryFilters(filters, searchParams) > 0
}

function filterPlaceholder(
  query: { isPending: boolean; isPaused: boolean },
  loading: string,
  ready: string,
) {
  if (!query.isPending) return ready
  return query.isPaused ? 'Čeka se veza…' : loading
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
      <Paper p="md" className={styles.formPanel} withBorder>
        {children}
      </Paper>
    )
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      closeOnEscape={false}
      title="Filtri"
      fullScreen
      transitionProps={{ duration: 0 }}
      styles={{ header: { zIndex: 2 } }}
      classNames={{
        body: styles.filterBody,
        content: styles.filterPanel,
        title: styles.filterTitle,
      }}
      closeButtonProps={{ 'aria-label': 'Zatvori filtre', size: 44 }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        const target = event.target as HTMLElement | null
        // When a popover/dropdown is open inside the modal, let it handle Escape first.
        if (
          target?.closest('[data-dates-dropdown], [data-combobox-dropdown], [role="listbox"]') ||
          target?.getAttribute('aria-expanded') === 'true'
        ) {
          return
        }
        onClose()
      }}
    >
      <Stack gap="md">{children}</Stack>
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

interface FilterError {
  start?: string
  end?: string
  minPrice?: string
  maxPrice?: string
}

type DraftEdits = Partial<Record<keyof VesselFilters, string | null>>

interface FilterDraft {
  key: string
  edits: DraftEdits
  error?: FilterError
}

function applyDraftEdits(base: URLSearchParams, edits?: DraftEdits): URLSearchParams {
  const next = new URLSearchParams(base)
  if (!edits) return next
  for (const [key, value] of Object.entries(edits)) {
    if (value === null || value === '') next.delete(key)
    else if (value !== undefined) next.set(key, value)
  }
  return next
}

function firstErrorFieldKey(error: FilterError): 'start' | 'end' | 'minPrice' | 'maxPrice' | null {
  if (error.start) return 'start'
  if (error.end) return 'end'
  if (error.minPrice) return 'minPrice'
  if (error.maxPrice) return 'maxPrice'
  return null
}

// Mantine can run autofocus again after the first arrow key. Keep it on the active day.
function rememberFocusedDay(event: FocusEvent<HTMLButtonElement>) {
  const day = event.currentTarget
  const calendar = day.closest('[data-dates-dropdown]')
  if (!calendar) return
  calendar.querySelector('[data-autofocus]')?.removeAttribute('data-autofocus')
  day.setAttribute('data-autofocus', 'true')
}

function HomePage() {
  const { key: locationKey, state } = useLocation()
  const [urlParams, setSearchParams] = useSearchParams()
  const queryClient = useQueryClient()
  const today = useSyncExternalStore(watchDayChange, todayInZagreb)
  const searchParams = searchFilters(urlParams, today)
  const latestEnd = latestReturn(today)
  const mobile = useMediaQuery('(width < 48em)', undefined, { getInitialValueInEffect: false })
  const [opened, panel] = useDisclosure()
  const filterForm = useRef<HTMLFormElement>(null)
  // Read-only Select inputs match :focus-visible even after a pointer selection.
  const [pointerSelection, setPointerSelection] = useState(false)
  const startField = useClearableField<HTMLButtonElement>('Ukloni datum početka')
  const endField = useClearableField<HTMLButtonElement>('Ukloni datum završetka')
  const portField = useClearableField<HTMLInputElement>('Poništi luku')
  const categoryField = useClearableField<HTMLInputElement>('Poništi kategoriju')
  const companyField = useClearableField<HTMLInputElement>('Poništi tvrtku')
  const minPriceField = useRef<HTMLInputElement>(null)
  const maxPriceField = useRef<HTMLInputElement>(null)
  const filters = readFilters(searchParams)
  const urlMinPrice = parsePriceParam(searchParams.get('min_price'))
  const urlMaxPrice = parsePriceParam(searchParams.get('max_price'))
  const urlPricesInverted =
    urlMinPrice.value !== undefined &&
    urlMaxPrice.value !== undefined &&
    urlMinPrice.value > urlMaxPrice.value
  const urlHasPriceError = Boolean(urlMinPrice.error || urlMaxPrice.error || urlPricesInverted)

  const ignoredPeriod =
    !filters.start_date && (urlParams.has('start_date') || urlParams.has('end_date'))
  const [draftState, setDraftState] = useState<FilterDraft | null>(null)
  const [slowLoadingKey, setSlowLoadingKey] = useState<string | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)

  // Recovering a missing page replaces the history entry, but it is still the same search.
  const searchKey: string = state?.searchKey ?? locationKey
  const draft = draftState?.key === searchKey ? draftState : null
  const draftSearchParams = applyDraftEdits(searchParams, draft?.edits)
  const draftFilters = readFilters(draftSearchParams)

  const [prevSearchKey, setPrevSearchKey] = useState(searchKey)
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(() =>
    hasSecondaryFilter(filters, searchParams),
  )
  if (prevSearchKey !== searchKey) {
    setPrevSearchKey(searchKey)
    setMoreFiltersOpen(hasSecondaryFilter(filters, searchParams))
  }
  const secondaryCount = countSecondaryFilters(draftFilters, draftSearchParams)
  const showMoreFilters = mobile || moreFiltersOpen

  const draftDirty =
    normalizedFilterSignature(draftSearchParams) !== normalizedFilterSignature(searchParams)

  // Preserve partial/invalid text input verbatim until the search is applied (#259).
  const priceValue = (field: 'min_price' | 'max_price') => draftSearchParams.get(field) ?? ''
  const priceEdited = Boolean(draft && ('min_price' in draft.edits || 'max_price' in draft.edits))
  const start = draftFilters.start_date
  const end = draftFilters.end_date
  const earliestEnd = dayjs(start && start >= today ? start : today)
    .add(1, 'day')
    .format('YYYY-MM-DD')

  const displayedMinPriceError =
    draft?.error?.minPrice ??
    (priceEdited ? undefined : urlMinPrice.error) ??
    (!priceEdited && urlPricesInverted ? 'Najniža cijena je veća od najviše.' : undefined)
  const displayedMaxPriceError =
    draft?.error?.maxPrice ??
    (priceEdited ? undefined : urlMaxPrice.error) ??
    (!priceEdited && urlPricesInverted && urlMinPrice.value !== undefined
      ? `Najviša cijena mora biti barem ${formatPrice(String(urlMinPrice.value))}.`
      : undefined)

  const portsQuery = useQuery({
    queryKey: catalogKeys.ports(),
    queryFn: ({ signal }) => getPorts(signal),
  })

  const categoriesQuery = useQuery({
    queryKey: catalogKeys.categories(),
    queryFn: ({ signal }) => getCategories(signal),
  })

  const companiesQuery = useQuery({
    queryKey: catalogKeys.companies(),
    queryFn: ({ signal }) => getCompanies(signal),
  })

  const missingCompanyInList =
    filters.company !== undefined &&
    companiesQuery.isSuccess &&
    !companiesQuery.data.results.some((company) => company.id === filters.company)

  const companyFallbackQuery = useQuery({
    queryKey: catalogKeys.company(filters.company ?? 0),
    queryFn: ({ signal }) => getCompany(filters.company!, signal),
    enabled: missingCompanyInList,
    retry: false,
  })

  const companyOptions = (() => {
    const list = companiesQuery.data?.results ?? []
    if (
      companyFallbackQuery.data &&
      !list.some((company) => company.id === companyFallbackQuery.data.id)
    ) {
      return [...list, companyFallbackQuery.data]
    }
    return list
  })()

  const unavailableCompany =
    missingCompanyInList &&
    companyFallbackQuery.error instanceof ApiError &&
    companyFallbackQuery.error.status === 404
  const unavailablePort =
    filters.port !== undefined &&
    portsQuery.isSuccess &&
    !portsQuery.data.some((port) => port.id === filters.port)
  const unavailableCategory =
    filters.category !== undefined &&
    categoriesQuery.isSuccess &&
    !categoriesQuery.data.some((category) => category.id === filters.category)

  const vesselsKey = catalogKeys.vessels(filters)
  const vesselsQuery = useQuery({
    queryKey: vesselsKey,
    queryFn: ({ signal }) => getVessels(filters, signal),
    enabled: !urlHasPriceError,
    retry: (count, error) =>
      !(error instanceof ApiError && (error.status === 400 || error.code === 'not_found')) &&
      count < 3,
  })

  const fetchToken = `${hashKey(vesselsKey)}:${vesselsQuery.dataUpdatedAt}:${vesselsQuery.errorUpdatedAt}:${retryNonce}`
  const isFetchingVessels = !urlHasPriceError && vesselsQuery.isFetching && !vesselsQuery.isPaused
  const slowLoading = isFetchingVessels && slowLoadingKey === fetchToken
  useEffect(() => {
    if (!isFetchingVessels) return
    const timer = window.setTimeout(() => setSlowLoadingKey(fetchToken), SLOW_LOADING_MS)
    return () => window.clearTimeout(timer)
  }, [isFetchingVessels, fetchToken])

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
        { replace: true, state: { searchKey, showResults: true } },
      )
    }
  }, [searchKey, filters.page, setSearchParams, vesselsQuery.error])

  const updateFilter = (field: keyof VesselFilters, value: string | number | null) => {
    setDraftState((current) => {
      const active = current?.key === searchKey ? current : null
      const nextEdits: DraftEdits = { ...active?.edits }
      if (value === null || value === '') {
        nextEdits[field] = null
      } else {
        nextEdits[field] = String(value)
      }
      const previousEnd =
        'end_date' in nextEdits ? nextEdits.end_date : searchParams.get('end_date')
      if (field === 'start_date' && value && previousEnd && String(value) >= previousEnd) {
        nextEdits.end_date = null
      }
      let error = active?.error
      if (error) {
        const nextError: FilterError = { ...error }
        if (field === 'start_date' || field === 'end_date') {
          delete nextError.start
          delete nextError.end
        }
        if (field === 'min_price' || field === 'max_price') {
          delete nextError.minPrice
          delete nextError.maxPrice
        }
        error = Object.keys(nextError).length > 0 ? nextError : undefined
      }
      return { key: searchKey, edits: nextEdits, error }
    })
  }

  const closeFilters = () => {
    panel.close()
    setDraftState(null)
  }

  function focusInvalidField(error: FilterError) {
    const fieldKey = firstErrorFieldKey(error)
    const refMap = {
      start: startField.ref,
      end: endField.ref,
      minPrice: minPriceField,
      maxPrice: maxPriceField,
    }
    requestAnimationFrame(() => {
      const target = fieldKey ? refMap[fieldKey].current : null
      if (!target) return
      target.focus({ preventScroll: true })
      const wrapper = target.closest('.mantine-InputWrapper-root') ?? target
      wrapper.scrollIntoView({ block: 'center' })
    })
  }

  function selectStart(value: string | null) {
    updateFilter('start_date', value)
    if (value && (!end || end <= value)) {
      endField.ref.current?.focus()
      endField.ref.current?.click()
    } else {
      startField.ref.current?.focus()
    }
  }

  function selectEnd(value: string | null) {
    updateFilter('end_date', value)
    endField.ref.current?.focus()
  }

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const currentDay = todayInZagreb()
    const error: FilterError = {}

    if ((start || end) && !searchPeriod(draftSearchParams, currentDay).start_date) {
      if (!start || start < currentDay) {
        error.start = start ? 'Odaberite današnji ili kasniji datum.' : 'Odaberite početak termina.'
      } else {
        error.end = 'Odaberite kraj termina.'
      }
    }

    const minParsed = parsePriceParam(draftSearchParams.get('min_price'))
    const maxParsed = parsePriceParam(draftSearchParams.get('max_price'))
    if (minParsed.error) error.minPrice = minParsed.error
    if (maxParsed.error) error.maxPrice = maxParsed.error
    if (
      !minParsed.error &&
      !maxParsed.error &&
      minParsed.value !== undefined &&
      maxParsed.value !== undefined &&
      minParsed.value > maxParsed.value
    ) {
      error.minPrice = 'Najniža cijena je veća od najviše.'
      error.maxPrice = `Najviša cijena mora biti barem ${formatPrice(String(minParsed.value))}.`
    }

    if (Object.keys(error).length > 0) {
      if (error.minPrice || error.maxPrice) setMoreFiltersOpen(true)
      setDraftState({ key: searchKey, edits: draft?.edits ?? {}, error })
      focusInvalidField(error)
      return
    }

    const next = new URLSearchParams(draftSearchParams)
    if (minParsed.value !== undefined) next.set('min_price', String(minParsed.value))
    else next.delete('min_price')
    if (maxParsed.value !== undefined) next.set('max_price', String(maxParsed.value))
    else next.delete('max_price')
    if (filters.ordering) next.set('ordering', filters.ordering)
    else next.delete('ordering')
    next.delete('page')
    const search = next.get('search')?.trim()
    if (search) {
      next.set('search', search)
    } else {
      next.delete('search')
    }
    closeFilters()
    const sameSearch =
      !urlHasPriceError && hashKey(catalogKeys.vessels(readFilters(next))) === hashKey(vesselsKey)
    if (sameSearch) {
      void vesselsQuery.refetch({ cancelRefetch: false })
    }
    setSearchParams(next, { replace: sameSearch, state: { showResults: true } })
  }

  const changeResults = (next: URLSearchParams) => {
    closeFilters()
    setSearchParams(next, { state: { showResults: true } })
  }

  const updateOrdering = (value: string | null) => {
    const next = new URLSearchParams(searchParams)
    if (value && validOrdering(value) && value !== 'name') next.set('ordering', value)
    else next.delete('ordering')
    next.delete('page')
    setSearchParams(next, { state: { showResults: true, searchKey } })
  }

  const updatePage = (page: number) => {
    const next = searchFilters(urlParams, today)
    if (page === 1) next.delete('page')
    else next.set('page', String(page))
    changeResults(next)
  }

  const dropDraftFields = (fields: (keyof VesselFilters)[], errorGroup?: 'date' | 'price') => {
    if (!draft) return
    const nextEdits: DraftEdits = { ...draft.edits }
    for (const key of fields) delete nextEdits[key]
    let nextError = draft.error
    if (nextError && errorGroup === 'price') {
      const { minPrice: _min, maxPrice: _max, ...rest } = nextError
      nextError = Object.keys(rest).length > 0 ? rest : undefined
    }
    if (nextError && errorGroup === 'date') {
      const { start: _s, end: _e, ...rest } = nextError
      nextError = Object.keys(rest).length > 0 ? rest : undefined
    }
    if (Object.keys(nextEdits).length === 0 && !nextError) {
      setDraftState(null)
    } else {
      setDraftState({ key: searchKey, edits: nextEdits, error: nextError })
    }
  }

  const removeFilter = (field: AppliedFilter['key']) => {
    const nextUrl = new URLSearchParams(searchFilters(urlParams, today))
    if (field === 'start_date') {
      nextUrl.delete('start_date')
      nextUrl.delete('end_date')
      dropDraftFields(['start_date', 'end_date'], 'date')
    } else if (field === 'price_range') {
      nextUrl.delete('min_price')
      nextUrl.delete('max_price')
      dropDraftFields(['min_price', 'max_price'], 'price')
    } else {
      nextUrl.delete(field)
      dropDraftFields([field], field === 'min_price' || field === 'max_price' ? 'price' : undefined)
    }
    nextUrl.delete('page')
    setSearchParams(nextUrl, { state: { showResults: true, searchKey } })
  }

  const swapPriceBounds = () => {
    const minVal = searchParams.get('min_price')
    const maxVal = searchParams.get('max_price')
    const next = new URLSearchParams(searchParams)
    if (maxVal !== null) next.set('min_price', maxVal)
    else next.delete('min_price')
    if (minVal !== null) next.set('max_price', minVal)
    else next.delete('max_price')
    next.delete('page')
    dropDraftFields(['min_price', 'max_price'], 'price')
    setSearchParams(next, { state: { showResults: true, searchKey } })
  }

  const clearPriceFilters = () => {
    const next = new URLSearchParams(searchParams)
    next.delete('min_price')
    next.delete('max_price')
    next.delete('page')
    dropDraftFields(['min_price', 'max_price'], 'price')
    setSearchParams(next, { state: { showResults: true, searchKey } })
  }

  const clearFilters = () => {
    setMoreFiltersOpen(false)
    changeResults(new URLSearchParams())
  }

  const reopenFilters = () => {
    if (mobile) {
      panel.open()
      return
    }
    const form = filterForm.current
    if (!form) return
    form.scrollIntoView({ behavior: 'smooth', block: 'start' })
    const focusable = form.querySelector<HTMLElement>(
      'input:not([disabled]), button:not([disabled]), select:not([disabled])',
    )
    focusable?.focus({ preventScroll: true })
  }

  const retryVessels = () => {
    setRetryNonce((current) => current + 1)
    void queryClient.cancelQueries({ queryKey: vesselsKey }).then(() => vesselsQuery.refetch())
  }

  // A dated search must refresh before displaying cached cards or an empty result.
  const searchPaused = !urlHasPriceError && vesselsQuery.isPaused
  const results =
    urlHasPriceError ||
    vesselsQuery.isError ||
    (filters.start_date && vesselsQuery.fetchStatus !== 'idle')
      ? undefined
      : vesselsQuery.data
  const applied = appliedFilters(
    filters,
    portsQuery.data,
    categoriesQuery.data,
    companiesQuery.isSuccess ? companyOptions : undefined,
  )
  const filterCount = applied.length
  const canClearFilters = filterCount > 0 || draftDirty
  const resultsRef = useRef<HTMLElement>(null)
  const restored = useRef<string | null>(null)
  // The user's choice takes priority over a pending return to a card.
  const keepFocus = () => {
    restored.current = searchKey
  }
  // Closing the modal also focuses its trigger. A new search should still go to the results.
  const position = window.history.state?.resultPosition ?? state?.resultPosition
  const waitingForResults = !urlHasPriceError && vesselsQuery.fetchStatus !== 'idle'
  useLayoutEffect(() => {
    const section = resultsRef.current
    if (!section || restored.current === searchKey || (!position && !state?.showResults)) return
    // A slow return must not interrupt someone already editing the next search.
    if (
      (position || state?.searchKey) &&
      (opened || filterForm.current?.contains(document.activeElement))
    ) {
      restored.current = searchKey
      return
    }
    // Offline queries are paused, not fetching. Wait for the refresh after reconnect.
    if (position && waitingForResults) return
    const frame = requestAnimationFrame(() => {
      // Focus may have moved to another result control or filter since this frame was queued.
      if (restored.current === searchKey || filterForm.current?.contains(document.activeElement)) {
        return
      }
      restored.current = searchKey
      const link = Number.isSafeInteger(position?.id)
        ? section.querySelector<HTMLAnchorElement>(`[data-vessel-id="${position.id}"]`)
        : null
      if (link) {
        restoreVesselPosition(link, position.top)
      } else {
        section.focus({ preventScroll: true })
        section.scrollIntoView({ block: 'start' })
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [searchKey, state, position, waitingForResults, opened])
  const pageCount = results ? Math.ceil(results.count / SEARCH_PAGE_SIZE) : 0
  const failedLookups = [portsQuery, categoriesQuery, companiesQuery].filter(
    (query) => query.isError,
  )

  const filtersInDialog = mobile && opened
  const hasFilterError = failedLookups.length > 0
  useLayoutEffect(() => {
    // A late lookup error shifts the form under the sticky actions while the user types.
    const active = document.activeElement
    if (filtersInDialog && hasFilterError && active && filterForm.current?.contains(active)) {
      active.scrollIntoView({ block: 'nearest' })
    }
  }, [filtersInDialog, hasFilterError])

  const filterError = hasFilterError && (
    <LoadError
      title="Filtre nije moguće učitati"
      message="Ponovno učitajte podatke za odabir filtara."
      pending={failedLookups.some((query) => query.isFetching)}
      retry={() => {
        for (const query of failedLookups) void query.refetch()
      }}
    />
  )

  const selectComboboxProps = {
    width: 'target' as const,
    withinPortal: !filtersInDialog,
    classNames: { option: styles.selectOption },
  }

  const portLabel = portsQuery.data?.find((item) => item.id === draftFilters.port)?.name
  const categoryLabel = categoriesQuery.data?.find(
    (item) => item.id === draftFilters.category,
  )?.name
  const companyLabel = companyOptions.find((item) => item.id === draftFilters.company)?.name

  return (
    <Container className={styles.homePage} size="xl" py={{ base: 0, sm: 'sm' }} px={0}>
      <Stack gap={mobile ? 'md' : 'lg'}>
        <div>
          <header className={styles.intro}>
            <Title order={1} fz={{ base: 'clamp(1.25rem, 6vw, 1.65rem)', sm: 'h1' }}>
              Pronađite plovilo
            </Title>
            {mobile ? (
              <Button
                variant="light"
                mih={44}
                px="sm"
                leftSection={<IconAdjustmentsHorizontal size={18} aria-hidden />}
                onFocus={position ? keepFocus : undefined}
                onClick={panel.open}
              >
                {filterCount ? `Filtri (${filterCount})` : 'Filtri'}
              </Button>
            ) : (
              <Text size="sm">Usporedite cijene i odaberite plovilo za svoje putovanje.</Text>
            )}
          </header>
          <FilterPanel mobile={mobile} opened={opened} onClose={closeFilters}>
            {filtersInDialog && filterError}
            <form
              ref={filterForm}
              onSubmit={applyFilters}
              className={styles.filters}
              data-pointer-selection={pointerSelection || undefined}
              onClickCapture={(event) => setPointerSelection(event.detail > 0)}
              onFocusCapture={() => setPointerSelection(false)}
              onKeyDownCapture={(event) => {
                setPointerSelection(false)
                // Escape may arrive before the calendar's focus trap has moved off its trigger.
                const trigger = event.target
                if (
                  event.key === 'Escape' &&
                  trigger instanceof HTMLButtonElement &&
                  trigger.matches('[data-dates-input][aria-expanded="true"]')
                ) {
                  event.preventDefault()
                  event.stopPropagation()
                  trigger.click()
                  trigger.focus()
                }
              }}
            >
              <Stack gap="sm">
                <Grid rowGap={{ base: 'md', sm: 'sm' }}>
                  <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                    <DatePickerInput
                      {...calendarProps('Termin od', mobile, !mobile)}
                      getDayAriaLabel={formatDate}
                      {...startField}
                      minDate={today}
                      maxDate={dayjs(latestEnd).subtract(1, 'day').format('YYYY-MM-DD')}
                      defaultDate={start ?? today}
                      getDayProps={(date) => ({
                        onFocus: rememberFocusedDay,
                        'data-autofocus': date === (start ?? today) || undefined,
                      })}
                      value={start ?? null}
                      onChange={selectStart}
                      error={draft?.error?.start}
                    />
                  </Grid.Col>
                  <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                    <DatePickerInput
                      {...calendarProps('Termin do', mobile, !mobile)}
                      getDayAriaLabel={formatDate}
                      {...endField}
                      minDate={earliestEnd}
                      maxDate={latestEnd}
                      defaultDate={end ?? earliestEnd}
                      getDayProps={(date) => ({
                        onFocus: rememberFocusedDay,
                        'data-autofocus': date === (end ?? earliestEnd) || undefined,
                      })}
                      value={end ?? null}
                      onChange={selectEnd}
                      error={draft?.error?.end}
                    />
                  </Grid.Col>
                  <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                    <Select
                      clearable
                      clearSectionMode="clear"
                      label="Luka preuzimanja"
                      title={portLabel}
                      rightSectionWidth={44}
                      comboboxProps={selectComboboxProps}
                      {...portField}
                      placeholder={filterPlaceholder(portsQuery, 'Učitavanje luka…', 'Sve luke')}
                      data={(portsQuery.data ?? []).map((port) => ({
                        value: String(port.id),
                        label: port.name,
                      }))}
                      value={draftFilters.port === undefined ? null : String(draftFilters.port)}
                      onChange={(value) => updateFilter('port', value)}
                      disabled={portsQuery.isPending || portsQuery.isError}
                    />
                  </Grid.Col>
                  <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                    <NumberInput
                      label="Najmanje osoba"
                      min={1}
                      allowDecimal={false}
                      allowNegative={false}
                      value={draftFilters.people ?? ''}
                      onChange={(value) =>
                        updateFilter('people', value === '' ? null : String(value))
                      }
                    />
                  </Grid.Col>
                </Grid>

                <Collapse expanded={showMoreFilters} transitionDuration={0}>
                  <Grid rowGap={{ base: 'md', sm: 'sm' }} pt={{ base: 0, sm: 'xs' }}>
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
                        clearSectionMode="clear"
                        label="Kategorija plovila"
                        title={categoryLabel}
                        rightSectionWidth={44}
                        comboboxProps={selectComboboxProps}
                        {...categoryField}
                        placeholder={filterPlaceholder(
                          categoriesQuery,
                          'Učitavanje kategorija…',
                          'Sve kategorije',
                        )}
                        data={(categoriesQuery.data ?? []).map((category) => ({
                          value: String(category.id),
                          label: category.name,
                        }))}
                        value={
                          draftFilters.category === undefined ? null : String(draftFilters.category)
                        }
                        onChange={(value) => updateFilter('category', value)}
                        disabled={categoriesQuery.isPending || categoriesQuery.isError}
                      />
                    </Grid.Col>
                    <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
                      <Select
                        clearable
                        clearSectionMode="clear"
                        label="Tvrtka"
                        title={companyLabel}
                        rightSectionWidth={44}
                        comboboxProps={selectComboboxProps}
                        {...companyField}
                        placeholder={filterPlaceholder(
                          companiesQuery,
                          'Učitavanje tvrtki…',
                          'Sve tvrtke',
                        )}
                        data={companyOptions.map((company) => ({
                          value: String(company.id),
                          label: company.name,
                        }))}
                        value={
                          draftFilters.company === undefined ? null : String(draftFilters.company)
                        }
                        onChange={(value) => updateFilter('company', value)}
                        disabled={companiesQuery.isPending || companiesQuery.isError}
                      />
                    </Grid.Col>
                    <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                      <TextInput
                        label="Najniža cijena (€ / dan)"
                        ref={minPriceField}
                        inputMode="decimal"
                        autoComplete="off"
                        error={displayedMinPriceError}
                        value={priceValue('min_price')}
                        onChange={(event) => updateFilter('min_price', event.currentTarget.value)}
                      />
                    </Grid.Col>
                    <Grid.Col span={{ base: 12, sm: 6, md: 3 }}>
                      <TextInput
                        label="Najviša cijena (€ / dan)"
                        ref={maxPriceField}
                        inputMode="decimal"
                        autoComplete="off"
                        error={displayedMaxPriceError}
                        value={priceValue('max_price')}
                        onChange={(event) => updateFilter('max_price', event.currentTarget.value)}
                      />
                    </Grid.Col>
                  </Grid>
                </Collapse>

                {draftDirty && (
                  <Text size="sm" c="blue.9" fw={500} role="status" aria-live="polite">
                    Filtri su izmijenjeni. Primijenite ih za nove rezultate.
                  </Text>
                )}

                <div className={styles.actionColumn}>
                  <Group justify="space-between" gap="xs" wrap="wrap" className={styles.actions}>
                    {!mobile ? (
                      <Button
                        type="button"
                        variant="subtle"
                        px="sm"
                        aria-expanded={showMoreFilters}
                        rightSection={
                          showMoreFilters ? (
                            <IconChevronUp size={16} aria-hidden />
                          ) : (
                            <IconChevronDown size={16} aria-hidden />
                          )
                        }
                        onClick={() => setMoreFiltersOpen((open) => !open)}
                      >
                        {showMoreFilters
                          ? 'Manje filtara'
                          : secondaryCount > 0
                            ? `Više filtara (${secondaryCount})`
                            : 'Više filtara'}
                      </Button>
                    ) : (
                      <span />
                    )}
                    <Group gap="xs" wrap="wrap" className={styles.actionButtons}>
                      {canClearFilters && (mobile || results?.count !== 0 || !filterCount) && (
                        <Button type="button" variant="subtle" px="sm" onClick={clearFilters}>
                          Ukloni filtre
                        </Button>
                      )}
                      <Button
                        type="submit"
                        leftSection={mobile ? undefined : <IconSearch size={17} aria-hidden />}
                      >
                        {mobile ? 'Primijeni filtre' : 'Pretraži'}
                      </Button>
                    </Group>
                  </Group>
                </div>
              </Stack>
            </form>
          </FilterPanel>
        </div>

        {ignoredPeriod && (
          <Alert color="yellow" title="Termin nije primijenjen" role="status">
            Prikazujemo rezultate bez provjere dostupnosti. Odaberite novi početak i kraj termina.
            Najkasniji povrat je {formatDate(latestEnd)}
          </Alert>
        )}

        {urlHasPriceError && (
          <Alert color="red" title="Raspon cijena nije valjan" role="alert">
            <Stack gap="xs" align="start">
              <Text size="sm">
                {urlMinPrice.error ||
                  urlMaxPrice.error ||
                  `Najniža cijena (${formatPrice(String(urlMinPrice.value))}) je veća od najviše (${formatPrice(String(urlMaxPrice.value))}).`}
              </Text>
              <Group gap="xs" wrap="wrap">
                {urlPricesInverted && (
                  <Button size="sm" variant="light" onClick={swapPriceBounds}>
                    Zamijeni granice
                  </Button>
                )}
                <Button size="sm" variant="subtle" onClick={clearPriceFilters}>
                  Ukloni cijene
                </Button>
              </Group>
            </Stack>
          </Alert>
        )}

        {unavailableCompany && (
          <Alert color="yellow" title="Odabrana tvrtka više nije dostupna." role="status">
            <Button size="sm" variant="light" mt="xs" onClick={() => removeFilter('company')}>
              Ukloni filtar tvrtke
            </Button>
          </Alert>
        )}

        {unavailablePort && (
          <Alert color="yellow" title="Odabrana luka više nije dostupna." role="status">
            <Button size="sm" variant="light" mt="xs" onClick={() => removeFilter('port')}>
              Ukloni filtar luke
            </Button>
          </Alert>
        )}

        {unavailableCategory && (
          <Alert color="yellow" title="Odabrana kategorija više nije dostupna." role="status">
            <Button size="sm" variant="light" mt="xs" onClick={() => removeFilter('category')}>
              Ukloni filtar kategorije
            </Button>
          </Alert>
        )}

        {!filtersInDialog && filterError}

        <section
          inert={filtersInDialog}
          tabIndex={-1}
          ref={resultsRef}
          onFocusCapture={keepFocus}
          className={styles.results}
          aria-labelledby="search-results-title"
          data-pointer-selection={pointerSelection || undefined}
          onClickCapture={(event) => setPointerSelection(event.detail > 0)}
          onKeyDownCapture={() => setPointerSelection(false)}
        >
          <Stack gap={6} mb="sm">
            <div className={styles.resultsHeader}>
              <Group gap="xs" align="baseline" wrap="wrap" className={styles.resultsHeadingGroup}>
                {mobile ? (
                  <VisuallyHidden component="h2" id="search-results-title">
                    Rezultati pretrage
                  </VisuallyHidden>
                ) : (
                  <Title id="search-results-title" order={2} size="h3">
                    Rezultati pretrage
                  </Title>
                )}
                <div aria-live="polite">
                  {results && (
                    <Text fw={600} c="blue.9" size="sm">
                      {resultRangeSummary(results.count, filters.page ?? 1, SEARCH_PAGE_SIZE)}
                    </Text>
                  )}
                </div>
              </Group>
              <Group gap="xs" align="end" wrap="wrap" className={styles.resultsControls}>
                <Select
                  label="Sortiranje"
                  size="sm"
                  rightSectionWidth={40}
                  className={styles.sortSelect}
                  comboboxProps={{ width: 'target', classNames: { option: styles.selectOption } }}
                  data={orderingOptions}
                  value={filters.ordering ?? 'name'}
                  onChange={(value) => {
                    updateOrdering(value)
                  }}
                />
                {mobile && !opened && filterCount > 0 && results?.count !== 0 && (
                  <Button variant="subtle" mih={44} onClick={clearFilters}>
                    Ukloni filtre
                  </Button>
                )}
              </Group>
            </div>
            {filterCount > 0 && (
              <Group gap={6} className={styles.chips}>
                {applied.map((item) => (
                  <Tooltip
                    key={item.key}
                    label={item.label}
                    openDelay={300}
                    events={{ hover: true, focus: true, touch: true }}
                    multiline
                    maw="min(24rem, 90vw)"
                    style={{ overflowWrap: 'anywhere' }}
                  >
                    <button
                      type="button"
                      className={styles.chip}
                      title={item.label}
                      aria-label={`Ukloni ${item.name}: ${item.label}`}
                      onClick={() => removeFilter(item.key)}
                    >
                      <span className={styles.chipLabel}>{item.label}</span>
                      <IconX size={16} aria-hidden />
                    </button>
                  </Tooltip>
                ))}
              </Group>
            )}
            {filters.start_date && results && results.count > 0 && (
              <Text size="sm" c="dimmed">
                Dostupnost za odabrani termin provjerite na detaljima plovila.
              </Text>
            )}
          </Stack>

          {slowLoading && (
            <Alert color="yellow" role="status" mb="sm">
              <Group justify="space-between" gap="xs" wrap="wrap">
                <Text size="sm">Učitavanje traje dulje nego uobičajeno.</Text>
                <Button size="sm" variant="light" onClick={retryVessels}>
                  Pokušaj ponovno
                </Button>
              </Group>
            </Alert>
          )}

          {vesselsQuery.isFetching && results && !slowLoading && (
            <Text c="dimmed" size="sm" role="status" aria-live="polite">
              Osvježavanje rezultata…
            </Text>
          )}

          {searchPaused && (
            <Alert color="yellow" role="status">
              Nema veze s poslužiteljem. Pretragu ćemo ponoviti kad se veza obnovi.
            </Alert>
          )}

          {!urlHasPriceError &&
            !searchPaused &&
            (vesselsQuery.isPending || (vesselsQuery.isFetching && !results)) && (
              <VesselListSkeleton count={6} />
            )}

          {!urlHasPriceError &&
            vesselsQuery.isError &&
            !vesselsQuery.isFetching &&
            !searchPaused &&
            !results && (
              <LoadError
                title="Pretraga nije uspjela"
                message={
                  vesselsQuery.error instanceof ApiError && vesselsQuery.error.status === 400
                    ? 'Provjerite odabrane filtre pa ponovno pokrenite pretragu.'
                    : undefined
                }
                retry={retryVessels}
              />
            )}

          {results?.count === 0 && (
            <Paper className={styles.empty} p="xl" radius="md" withBorder ta="center">
              <Stack align="center" gap="xs">
                <Title order={3}>
                  {filterCount ? 'Nema plovila za odabrane kriterije' : 'Trenutačno nema plovila'}
                </Title>
                <Text c="dimmed">
                  {filterCount
                    ? 'Promijenite datume ili uklonite neki filtar.'
                    : 'Pokušajte ponovno kasnije.'}
                </Text>
                {filterCount > 0 && (
                  <Button variant="light" onClick={clearFilters}>
                    Ukloni filtre
                  </Button>
                )}
              </Stack>
            </Paper>
          )}

          {results && results.count > 0 && (
            <>
              <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
                {results.results.map((vessel, index) => (
                  <VesselCard key={vessel.id} vessel={vessel} lazy={index >= 3} />
                ))}
              </SimpleGrid>
              {pageCount > 1 && (
                <Pagination
                  mt="xl"
                  total={pageCount}
                  value={filters.page ?? 1}
                  onChange={updatePage}
                  role="navigation"
                  aria-label="Stranice rezultata"
                />
              )}
              <Group justify="center" mt="md">
                <Button variant="light" mih={44} onClick={reopenFilters}>
                  Promijeni filtre
                </Button>
              </Group>
            </>
          )}
        </section>
      </Stack>
    </Container>
  )
}

export default HomePage
