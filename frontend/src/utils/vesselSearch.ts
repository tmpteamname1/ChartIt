import type { VesselFilters } from '../api/catalog'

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
] satisfies (keyof VesselFilters | 'start_date' | 'end_date')[])

export function searchFilters(search: string) {
  const params = new URLSearchParams(search)
  for (const key of [...params.keys()]) {
    if (!filters.has(key)) params.delete(key)
  }
  return params
}
