import dayjs from 'dayjs'
import type { VesselFilters } from '../api/catalog'
import { formatDateRange } from './format'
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

export function resultSummary(count: number, { start_date, end_date }: VesselFilters) {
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
    range = from + end.format('D. M.')
  }
  return `${vessels} ${form === 'few' ? 'slobodna' : 'slobodno'} ${range}`
}
