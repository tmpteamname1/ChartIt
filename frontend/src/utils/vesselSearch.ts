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

export type AppliedFilter = {
  key: Exclude<keyof VesselFilters, 'page' | 'ordering' | 'end_date'>
  label: string
  name: string
}

export function appliedFilters(
  filters: VesselFilters,
  ports: NamedRef[] = [],
  categories: NamedRef[] = [],
  companies: NamedRef[] = [],
) {
  const items: AppliedFilter[] = []
  const { start_date, end_date, people, min_price, max_price, search } = filters
  if (start_date && end_date) {
    items.push({ key: 'start_date', name: 'termin', label: formatDateRange(start_date, end_date) })
  }
  for (const [key, name, options] of [
    ['port', 'luku', ports],
    ['category', 'kategoriju', categories],
    ['company', 'tvrtku', companies],
  ] as const) {
    const id = filters[key]
    if (id !== undefined) {
      const label = options.find((item) => item.id === id)?.name
      items.push({
        key,
        name,
        label: label ?? { port: 'Polazna luka', category: 'Kategorija', company: 'Tvrtka' }[key],
      })
    }
  }
  if (people) {
    const form = plural.select(people)
    items.push({
      key: 'people',
      name: 'broj osoba',
      label: `Najmanje ${people} ${form === 'few' ? 'osobe' : 'osoba'}`,
    })
  }
  if (min_price !== undefined)
    items.push({
      key: 'min_price',
      name: 'najnižu cijenu',
      label: `Od ${formatPrice(String(min_price))} / dan`,
    })
  if (max_price !== undefined)
    items.push({
      key: 'max_price',
      name: 'najvišu cijenu',
      label: `Do ${formatPrice(String(max_price))} / dan`,
    })
  if (search) items.push({ key: 'search', name: 'naziv', label: `„${search}”` })
  return items
}

export function resultSummary(count: number) {
  return `${count} ${plural.select(count) === 'one' ? 'plovilo' : 'plovila'}`
}

// The whole card opens the details, even when only the photograph is visible.
export function restoreVesselPosition(link: HTMLAnchorElement, top?: number) {
  link.focus({ preventScroll: true })
  const card = link.closest('article')
  if (card && typeof top === 'number' && Number.isFinite(top)) {
    const delta = link.getBoundingClientRect().top - top
    const bounds = card.getBoundingClientRect()
    // Keep at least one touch target visible below the fixed header after a resize.
    const visible = Math.min(innerHeight, bounds.bottom - delta) - Math.max(60, bounds.top - delta)
    if (visible >= 44) {
      window.scrollBy(0, delta)
      return
    }
  }
  link.scrollIntoView({ block: 'center' })
}
