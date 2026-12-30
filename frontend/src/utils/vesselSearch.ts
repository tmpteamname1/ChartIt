import type { NamedRef, VesselFilters } from '../api/catalog'
import { formatDateRange, formatPrice } from './format.ts'
import { searchPeriod, todayInZagreb } from './rentalPeriod.ts'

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

export const MAX_DAILY_PRICE = 99_999_999.99
const MAX_DAILY_PRICE_CENTS = 9_999_999_999n

export interface ParsedPrice {
  value?: number
  raw?: string
  error?: string
}

export function parsePriceParam(input: string | number | null | undefined): ParsedPrice {
  if (input === null || input === undefined) return {}
  const trimmed = String(input).trim()
  if (trimmed === '') return {}
  if (/[eE]/.test(trimmed)) {
    return { error: 'Unesite valjani iznos bez eksponentskog zapisa.' }
  }
  const normalized = trimmed.replace(',', '.')
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    return { error: 'Unesite nenegativan iznos s najviše dvije decimale.' }
  }
  const [whole, frac = ''] = normalized.split('.')
  const totalCents = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0'))
  if (totalCents > MAX_DAILY_PRICE_CENTS) {
    return { error: 'Najveći dopušteni iznos je 99.999.999,99 €.' }
  }
  return { value: Number(normalized), raw: normalized }
}

const plural = new Intl.PluralRules('hr-HR')

export type AppliedFilter = {
  key: Exclude<keyof VesselFilters, 'page' | 'ordering' | 'end_date'> | 'price_range'
  label: string
  name: string
}

export function appliedFilters(
  filters: VesselFilters,
  ports?: NamedRef[],
  categories?: NamedRef[],
  companies?: NamedRef[],
) {
  const items: AppliedFilter[] = []
  const { start_date, end_date, people, min_price, max_price, search } = filters
  if (start_date && end_date) {
    items.push({ key: 'start_date', name: 'termin', label: formatDateRange(start_date, end_date) })
  }
  for (const [key, name, options, fallback] of [
    ['port', 'luku', ports, { neutral: 'Luka preuzimanja', missing: 'Nedostupna luka' }],
    [
      'category',
      'kategoriju',
      categories,
      { neutral: 'Kategorija', missing: 'Nedostupna kategorija' },
    ],
    ['company', 'tvrtku', companies, { neutral: 'Tvrtka', missing: 'Nedostupna tvrtka' }],
  ] as const) {
    const id = filters[key]
    if (id !== undefined) {
      const label = options?.find((item) => item.id === id)?.name
      items.push({
        key,
        name,
        label: label ?? (options ? fallback.missing : fallback.neutral),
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
  if (min_price !== undefined && max_price !== undefined && min_price <= max_price) {
    items.push({
      key: 'price_range',
      name: 'raspon cijena',
      label: `${formatPrice(String(min_price))} – ${formatPrice(String(max_price))} / dan`,
    })
  } else {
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
  }
  if (search) items.push({ key: 'search', name: 'naziv', label: `„${search}”` })
  return items
}

export function resultSummary(count: number) {
  return `${count} ${plural.select(count) === 'one' ? 'plovilo' : 'plovila'}`
}

export function resultRangeSummary(count: number, page: number, pageSize: number) {
  if (count <= pageSize) return resultSummary(count)
  const start = (page - 1) * pageSize + 1
  const end = Math.min(count, page * pageSize)
  if (start > count) return resultSummary(count)
  return `${start}–${end} od ${resultSummary(count)}`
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
