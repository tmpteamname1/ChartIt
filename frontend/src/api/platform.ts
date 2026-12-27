// Platform administration API for ADMINISTRATOR (#228–#231): companies and owner assignment
// (#228), user accounts (#229), categories and ports (#230).
// Users, categories and ports call the merged backend endpoints; companies use an in-memory mock
// until #228 is merged. Switch the company calls and owner lookup together in #235.
// client.ts already provides apiPatch and apiDelete (#214). DecimalField values stay strings.

import type { Role } from '../auth/roles'
import type { NamedRef, Paginated } from './catalog'
import { apiDelete, apiGet, apiPatch, apiPost, toQueryString } from './client'
import { platformCompanyMock } from './mocks/platform'

export interface PlatformCompanyOwner {
  id: number
  first_name: string
  last_name: string
  email: string
}

// Row of GET /api/platform/companies/ and response of create, assignOwner and activate (#228).
export interface PlatformCompany {
  id: number
  name: string
  oib: string
  address: string
  email: string
  phone: string
  is_active: boolean
  owner: PlatformCompanyOwner | null
}

// Response of GET and PATCH /api/platform/companies/<id>/ (#228).
export interface PlatformCompanyDetail extends PlatformCompany {
  future_confirmed_count: number
}

// Input for POST /api/platform/companies/ (#228). Created without an owner.
export interface CompanyInput {
  name: string
  oib: string
  address: string
  email: string
  phone: string
}

// PATCH /api/platform/companies/<id>/ sends only changed fields.
// is_active cannot be changed this way; use deactivateCompany / activateCompany.
export type CompanyUpdate = Partial<CompanyInput>

// Response of POST /api/platform/companies/<id>/deactivate/ (#228).
export interface CompanyDeactivationResult extends PlatformCompany {
  rejected_requests_count: number
}

export interface PlatformCompanyFilters {
  search?: string
  is_active?: boolean
  page?: number
  page_size?: number
}

// Only KORISNIK and ADMINISTRATOR can be assigned via PATCH /api/platform/users/<id>/ (#229).
// Owners are assigned via the company form, employees by the owner in the company panel.
export type PlatformAssignableRole = 'KORISNIK' | 'ADMINISTRATOR'

// Row of GET /api/platform/users/ and response of PATCH /api/platform/users/<id>/ (#229).
export interface PlatformUser {
  id: number
  first_name: string
  last_name: string
  email: string
  role: Role
  company: NamedRef | null
  is_active: boolean
}

export interface PlatformUserFilters {
  search?: string
  role?: Role
  is_active?: boolean
  page?: number
  page_size?: number
}

export interface UserUpdate {
  role?: PlatformAssignableRole
  is_active?: boolean
}

// Shared vessel category with total vessel count (active and inactive, all companies) (#230).
export interface PlatformCategory {
  id: number
  name: string
  vessel_count: number
}

export interface CategoryInput {
  name: string
}

// Shared home port with decimal coordinate strings and total vessel count (#230).
export interface PlatformPort {
  id: number
  name: string
  latitude: string
  longitude: string
  vessel_count: number
}

export interface PortInput {
  name: string
  latitude: string
  longitude: string
}

// What to invalidate after each change:
// - createCompany, updateCompany: companyLists(), company(id) and catalogKeys.all.
// - assignOwner: companyLists(), company(id) and userLists().
// - deactivateCompany, activateCompany: companyLists(), company(id) and catalogKeys.all.
// - updatePlatformUser: userLists() (and companyLists() / company(id) if an owner's active
//   state changed).
// - createCategory, updateCategory, deleteCategory: categories(), catalogKeys.categories()
//   (and catalogKeys.all on rename).
// - createPort, updatePort, deletePort: ports(), catalogKeys.ports() (and catalogKeys.all on
//   rename or coordinate change).
export const platformKeys = {
  all: ['platform'] as const,
  companyLists: () => [...platformKeys.all, 'companies'] as const,
  companies: (params: PlatformCompanyFilters = {}) =>
    [...platformKeys.companyLists(), params] as const,
  company: (id: number) => [...platformKeys.all, 'company', id] as const,
  userLists: () => [...platformKeys.all, 'users'] as const,
  users: (params: PlatformUserFilters = {}) => [...platformKeys.userLists(), params] as const,
  categories: () => [...platformKeys.all, 'categories'] as const,
  ports: () => [...platformKeys.all, 'ports'] as const,
}

function listQuery(params: { page?: number; search?: string }): string {
  return toQueryString({
    ...params,
    search: params.search?.trim() || undefined,
    page: params.page === 1 ? undefined : params.page,
  })
}

// GET /api/platform/companies/?search=&is_active=&page=&page_size= (#228).
// Mocked until #228 is merged.
export function getPlatformCompanies(
  params: PlatformCompanyFilters = {},
  signal?: AbortSignal,
): Promise<Paginated<PlatformCompany>> {
  // Real call after #228:
  // return apiGet<Paginated<PlatformCompany>>(`/api/platform/companies/${listQuery(params)}`, signal)
  return platformCompanyMock.list(params, signal)
}

// GET /api/platform/companies/<id>/ (#228). Includes future_confirmed_count.
// Mocked until #228 is merged.
export function getPlatformCompany(
  id: number,
  signal?: AbortSignal,
): Promise<PlatformCompanyDetail> {
  // Real call after #228:
  // return apiGet<PlatformCompanyDetail>(`/api/platform/companies/${id}/`, signal)
  return platformCompanyMock.get(id, signal)
}

// POST /api/platform/companies/ (201, #228). Duplicate or invalid OIB answers 400 on field oib.
// Mocked until #228 is merged.
export function createCompany(data: CompanyInput): Promise<PlatformCompany> {
  // Real call after #228:
  // return apiPost<PlatformCompany>('/api/platform/companies/', data)
  return platformCompanyMock.create(data)
}

// PATCH /api/platform/companies/<id>/ (200, #228). Does not change is_active.
// Mocked until #228 is merged.
export function updateCompany(id: number, data: CompanyUpdate): Promise<PlatformCompanyDetail> {
  // Real call after #228:
  // return apiPatch<PlatformCompanyDetail>(`/api/platform/companies/${id}/`, data)
  return platformCompanyMock.update(id, data)
}

// #229 searches by substring, so an exact email may appear on a later page.
export async function findOwnerCandidate(
  email: string,
  signal?: AbortSignal,
): Promise<PlatformUser | null> {
  const search = email.trim().toLowerCase()
  if (!search) return null
  // Use getPlatformUsers in #235 once owner assignment uses the same accounts.
  const listCandidates = platformCompanyMock.listOwnerCandidates
  for (let page = 1; ; page++) {
    const { results, next } = await listCandidates(
      { search, is_active: true, page, page_size: 100 },
      signal,
    )
    const match = results.find((user) => user.is_active && user.email.toLowerCase() === search)
    if (match) return match
    if (!next) return null
  }
}

// POST /api/platform/companies/<id>/owner/ (200, #228) with { email, replace }.
// Answers 400 on email for missing/inactive/admin/other-company accounts, and 409 owner_exists
// when the company already has an owner and replace is not true.
// Mocked until #228 is merged.
export function assignOwner(id: number, email: string, replace = false): Promise<PlatformCompany> {
  // Real call after #228:
  // return apiPost<PlatformCompany>(`/api/platform/companies/${id}/owner/`, { email, replace })
  return platformCompanyMock.assignOwner(id, email, replace)
}

// POST /api/platform/companies/<id>/deactivate/ (200, #228). Rejects pending requests and keeps
// confirmed bookings. Already inactive returns 200 without changes (UC-15, 4a).
// Mocked until #228 is merged.
export function deactivateCompany(id: number): Promise<CompanyDeactivationResult> {
  // Real call after #228:
  // return apiPost<CompanyDeactivationResult>(`/api/platform/companies/${id}/deactivate/`)
  return platformCompanyMock.deactivate(id)
}

// POST /api/platform/companies/<id>/activate/ (200, #228).
// Mocked until #228 is merged.
export function activateCompany(id: number): Promise<PlatformCompany> {
  // Real call after #228:
  // return apiPost<PlatformCompany>(`/api/platform/companies/${id}/activate/`)
  return platformCompanyMock.activate(id)
}

// GET /api/platform/users/?search=&role=&is_active=&page=&page_size= (#229).
export function getPlatformUsers(
  params: PlatformUserFilters = {},
  signal?: AbortSignal,
): Promise<Paginated<PlatformUser>> {
  return apiGet<Paginated<PlatformUser>>(`/api/platform/users/${listQuery(params)}`, signal)
}

// PATCH /api/platform/users/<id>/ (200, #229).
// Only KORISNIK <-> ADMINISTRATOR role changes are allowed; self-demotion/deactivation and
// removing the last active administrator return 400.
export function updatePlatformUser(id: number, data: UserUpdate): Promise<PlatformUser> {
  return apiPatch<PlatformUser>(`/api/platform/users/${id}/`, data)
}

// GET /api/platform/categories/ (not paginated, #230).
export function getPlatformCategories(signal?: AbortSignal): Promise<PlatformCategory[]> {
  return apiGet<PlatformCategory[]>('/api/platform/categories/', signal)
}

// POST /api/platform/categories/ (201, #230). Case-insensitive duplicate name returns 400 on name.
export function createCategory(data: CategoryInput): Promise<PlatformCategory> {
  return apiPost<PlatformCategory>('/api/platform/categories/', data)
}

// PATCH /api/platform/categories/<id>/ (200, #230).
export function updateCategory(
  id: number,
  data: Partial<CategoryInput>,
): Promise<PlatformCategory> {
  return apiPatch<PlatformCategory>(`/api/platform/categories/${id}/`, data)
}

// DELETE /api/platform/categories/<id>/ (204, #230). Used category returns 400 code in_use.
export function deleteCategory(id: number): Promise<void> {
  return apiDelete(`/api/platform/categories/${id}/`)
}

// GET /api/platform/ports/ (not paginated, #230).
export function getPlatformPorts(signal?: AbortSignal): Promise<PlatformPort[]> {
  return apiGet<PlatformPort[]>('/api/platform/ports/', signal)
}

// POST /api/platform/ports/ (201, #230). Duplicate name or out-of-range coordinates return 400.
export function createPort(data: PortInput): Promise<PlatformPort> {
  return apiPost<PlatformPort>('/api/platform/ports/', data)
}

// PATCH /api/platform/ports/<id>/ (200, #230).
export function updatePort(id: number, data: Partial<PortInput>): Promise<PlatformPort> {
  return apiPatch<PlatformPort>(`/api/platform/ports/${id}/`, data)
}

// DELETE /api/platform/ports/<id>/ (204, #230). Used port returns 400 code in_use.
export function deletePort(id: number): Promise<void> {
  return apiDelete(`/api/platform/ports/${id}/`)
}
