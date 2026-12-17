import dayjs from 'dayjs'
import type { NamedRef, VesselFilters } from '../api/catalog'
import { formatDateRange, formatPrice } from './format'
import { searchPeriod, todayInZagreb } from './rentalPeriod'

// Keep the results URL portable across tabs. The destination is always the search route.
const filters = new Set<string>([
  'port',
  'category',
  'company',
  'people',
  'min_price',
  'max_price',
  'search',
  'ordering',
  'page',
  'start_date',
  'end_date',
] satisfies (keyof VesselFilters)[])

export function searchFilters(search: string | URLSearchParams, today = todayInZagreb()) {
  const params = new URLSearchParams(search)
  for (const key of [...params.keys()]) {
    if (!filters.has(key)) params.delete(key)
  }
  const period = searchPeriod(params, today)
  if (period.start_date) {
    params.set('start_date', period.start_date)
    params.set('end_date', period.end_date)
  } else {
    params.delete('start_date')
    params.delete('end_date')
  }
  return params
}

const plural = new Intl.PluralRules('hr-HR')

// The date is already part of the result heading. Only summarize the other applied filters.
export function filterSummary(
  filters: VesselFilters,
  ports: NamedRef[] = [],
  categories: NamedRef[] = [],
  companies: NamedRef[] = [],
) {
  const { people, min_price, max_price } = filters
  const labels = [
    ports.find((port) => port.id === filters.port)?.name,
    categories.find((category) => category.id === filters.category)?.name,
    companies.find((company) => company.id === filters.company)?.name,
  ]
  if (people) {
    const form = plural.select(people)
    labels.push(`Najmanje ${people} ${form === 'few' ? 'osobe' : 'osoba'}`)
  }
  if (min_price !== undefined) labels.push(`Od ${formatPrice(String(min_price))} / dan`)
  if (max_price !== undefined) labels.push(`Do ${formatPrice(String(max_price))} / dan`)
  if (filters.search) labels.push(`„${filters.search}”`)
  return labels.filter(Boolean).join(' · ')
}

export function resultSummary(
  count: number,
  { start_date, end_date }: VesselFilters,
  showYear = false,
) {
  const form = plural.select(count)
  const vessels = `${count} ${form === 'one' ? 'plovilo' : 'plovila'}`
  if (!start_date || !end_date) return vessels

  const start = dayjs(start_date)
  const end = dayjs(end_date)
  let range = formatDateRange(start_date, end_date)
  if (start.isSame(end, 'year')) {
    const from = start.isSame(end, 'month')
      ? start.format('D.') + '–'
      : start.format('D. M.') + ' – '
    range = from + end.format(showYear ? 'D. M. YYYY.' : 'D. M.')
  }
  return `${vessels} ${form === 'few' ? 'slobodna' : 'slobodno'} ${range}`
}
