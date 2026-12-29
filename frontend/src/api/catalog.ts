// Public catalogue API (#74, #75, #76, #96, #173). DRF returns DecimalField values as strings.

import { apiGet, toQueryString } from './client'

export interface Category {
  id: number
  name: string
}

export interface Port {
  id: number
  name: string
  latitude: string
  longitude: string
}

export interface Company {
  id: number
  name: string
  address: string
  email: string
  phone: string
}

// Nested reference in a vessel card.
export interface NamedRef {
  id: number
  name: string
}

export interface VesselListItem {
  id: number
  name: string
  category: NamedRef
  home_port: NamedRef
  company: NamedRef
  max_people: number
  cabins: number
  length_m: string
  daily_price: string
  thumbnail: string | null
}

// GET /api/companies/<id>/ (#74) returns the same fields as a list item (no OIB).
export type CompanyDetail = Company

export interface VesselPhoto {
  id: number
  image: string
  thumbnail: string | null
  sort_order: number
}

// GET /api/vessels/<id>/ (#76). Extends the card fields with port coordinates,
// company contact details, text descriptions, build year and ordered photos.
export interface VesselDetail extends VesselListItem {
  home_port: Port
  company: CompanyDetail
  description: string
  equipment: string
  year_built: number
  manufacturer?: string
  model_name?: string
  berths?: number | null
  photos: VesselPhoto[]
}

// Response of every paginated list endpoint (docs chapter 4.9).
export interface Paginated<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

// Results per page when the request has no page_size (docs chapter 4.9).
export const PAGE_SIZE = 20

export type VesselOrdering =
  'name' | '-name' | 'daily_price' | '-daily_price' | 'length_m' | '-length_m'

// Query parameters of GET /api/vessels/ (#75, #156).
export interface VesselFilters {
  start_date?: string
  end_date?: string
  port?: number
  category?: number
  company?: number
  people?: number
  min_price?: number
  max_price?: number
  search?: string
  ordering?: VesselOrdering
  page?: number
}

export type VesselListParams = VesselFilters & { page_size?: number }

export const catalogKeys = {
  all: ['catalog'] as const,
  vessels: (filters: VesselListParams) => [...catalogKeys.all, 'vessels', filters] as const,
  vessel: (id: number) => [...catalogKeys.all, 'vessel', id] as const,
  categories: () => [...catalogKeys.all, 'categories'] as const,
  ports: () => [...catalogKeys.all, 'ports'] as const,
  companies: () => [...catalogKeys.all, 'companies'] as const,
  company: (id: number) => [...catalogKeys.all, 'company', id] as const,
}

// GET /api/vessels/ + toQueryString(filters)
export async function getVessels(
  filters: VesselListParams,
  signal?: AbortSignal,
): Promise<Paginated<VesselListItem>> {
  const { start_date, end_date, ...rest } = filters
  const query = toQueryString(start_date && end_date ? filters : rest)
  return apiGet<Paginated<VesselListItem>>(`/api/vessels/${query}`, signal)
}

// GET /api/categories/ (not paginated)
export async function getCategories(signal?: AbortSignal): Promise<Category[]> {
  return apiGet<Category[]>('/api/categories/', signal)
}

// GET /api/ports/ (not paginated)
export async function getPorts(signal?: AbortSignal): Promise<Port[]> {
  return apiGet<Port[]>('/api/ports/', signal)
}

const MAX_COMPANY_PAGES = 50

function sameOriginPath(url: string): string {
  if (/^https?:\/\//i.test(url)) {
    const parsed = new URL(url)
    return `${parsed.pathname}${parsed.search}`
  }
  return url
}

// GET /api/companies/ — follows pagination so filter selects contain every active company (#256).
export async function getCompanies(signal?: AbortSignal): Promise<Paginated<Company>> {
  const seen = new Set<number>()
  const results: Company[] = []
  let nextPath: string | null = '/api/companies/?page_size=100'
  let totalCount = 0
  for (let page = 0; page < MAX_COMPANY_PAGES && nextPath; page++) {
    const data: Paginated<Company> = await apiGet<Paginated<Company>>(nextPath, signal)
    totalCount = data.count
    for (const company of data.results) {
      if (!seen.has(company.id)) {
        seen.add(company.id)
        results.push(company)
      }
    }
    nextPath = data.next ? sameOriginPath(data.next) : null
  }
  return { count: totalCount || results.length, next: null, previous: null, results }
}

// GET /api/vessels/<id>/ (#76). Inactive or missing vessel returns 404.
export async function getVessel(id: number, signal?: AbortSignal): Promise<VesselDetail> {
  return apiGet<VesselDetail>(`/api/vessels/${id}/`, signal)
}

// GET /api/companies/<id>/ (#74). Inactive or missing company returns 404.
export async function getCompany(id: number, signal?: AbortSignal): Promise<CompanyDetail> {
  return apiGet<CompanyDetail>(`/api/companies/${id}/`, signal)
}
