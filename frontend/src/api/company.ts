// Company panel API for the owner (VLASNIK): fleet (#101, #102, #210), vessel photos (#211),
// additional services (#212), unavailability periods (#213), employees (#220) and profile (#221).
// The backend limits every call to the logged-in user's company (ADR-02); another company's
// vessel or service answers 404. Request and response keep DecimalField values as strings.

import type { QueryClient } from '@tanstack/react-query'
import type { Company, NamedRef, Paginated, VesselPhoto } from './catalog'
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, apiUpload, toQueryString } from './client'
import { removeCompanyReservations } from './reservations'

export type { VesselPhoto } from './catalog'

// Row of the fleet list and response of create and update.
export interface CompanyVessel {
  id: number
  name: string
  manufacturer: string
  model_name: string
  description: string
  equipment: string
  category: NamedRef
  home_port: NamedRef
  length_m: string
  max_people: number
  cabins: number
  berths: number | null
  year_built: number
  daily_price: string
  is_active: boolean
}

// GET /api/company/vessels/<id>/ also returns the photos in display order (#211).
export interface CompanyVesselDetail extends CompanyVessel {
  photos: VesselPhoto[]
}

export interface VesselCreate {
  name: string
  manufacturer?: string
  model_name?: string
  description?: string
  equipment?: string
  category: number
  home_port: number
  length_m: string
  max_people: number
  cabins: number
  berths?: number | null
  year_built: number
  daily_price: string
}

// PATCH sends only the changed fields. is_active: false deactivates the vessel.
export type VesselUpdate = Partial<VesselCreate> & { is_active?: boolean }

export interface CompanyService {
  id: number
  name: string
  description: string
  // Charged once per rental, not per day.
  price: string
  is_active: boolean
}

// POST needs name and price; PATCH sends only the changed fields.
export interface ServiceInput {
  name: string
  description?: string
  price: string
  is_active?: boolean
}

// Half-open period [start_date, end_date): end_date is the first available day again (4.7).
export interface Unavailability {
  id: number
  start_date: string
  end_date: string
  reason: string
}

export interface UnavailabilityInput {
  start_date: string
  end_date: string
  reason?: string
}

// ApiError.data.reservation of a 409 period_unavailable from createUnavailability.
// ApiError.message already holds the text "Termin se preklapa s rezervacijom #R-0241.".
export interface ConflictingReservation {
  id: number
  start_date: string
  end_date: string
}

// AuthProvider removes these when the logged-in user changes, so the keys need no user ID.
// What to invalidate after each change:
// - createVessel, updateVessel: vesselLists() and vessel(id). Also catalogKeys.all, since the
//   public search and vessel page change, and reservationKeys.companyVessels().
// - uploadVesselPhoto, deleteVesselPhoto, reorderVesselPhotos: vessel(id) and catalogKeys.all
//   (thumbnail in search, gallery on the vessel page).
// - createService, updateService: services() and reservationKeys.all (public vessel services
//   and quotes use the price list).
// - createUnavailability: unavailabilities(vesselId), catalogKeys.all (date search) and
//   reservationKeys.busyPeriods(vesselId) and reservationKeys.quotes(vesselId).
export const companyKeys = {
  all: ['company'] as const,
  // Add or update can change the order on every page. Profile changes also affect catalogKeys.all.
  employees: () => [...companyKeys.all, 'employees'] as const,
  employeePage: (page: number, search = '') => [...companyKeys.employees(), page, search] as const,
  profile: () => [...companyKeys.all, 'profile'] as const,
  vesselLists: () => [...companyKeys.all, 'vessels'] as const,
  vessels: (page: number, search = '') => [...companyKeys.vesselLists(), page, search] as const,
  vessel: (id: number) => [...companyKeys.all, 'vessel', id] as const,
  services: () => [...companyKeys.all, 'services'] as const,
  servicePage: (page: number) => [...companyKeys.services(), page] as const,
  unavailabilities: (vesselId: number) =>
    [...companyKeys.all, 'unavailabilities', vesselId] as const,
}

// A 403 means that access to the whole panel is lost, so data loaded by its other pages must not
// come back from the cache if their next request fails.
export function removeCompanyData(client: QueryClient) {
  client.removeQueries({ queryKey: companyKeys.all, type: 'inactive' })
  // Back can reopen the fleet while a write on another page is still pending.
  // Cancel the older GET before hiding the rows. Only a fresh GET may restore them.
  const fleet = { queryKey: companyKeys.vesselLists(), type: 'active' } as const
  void client.cancelQueries(fleet)
  client.setQueriesData(fleet, () => null)
  void client.invalidateQueries(fleet)
  removeCompanyReservations(client)
}

function pageQuery(page: number): string {
  return toQueryString({ page: page === 1 ? undefined : page })
}

// GET /api/company/vessels/?page=N, active and inactive vessels sorted by name.
// A page past the last one answers 404.
export function getCompanyVessels(
  page = 1,
  signal?: AbortSignal,
  search = '',
): Promise<Paginated<CompanyVessel>> {
  const query = toQueryString({ page: page === 1 ? undefined : page, search: search || undefined })
  return apiGet<Paginated<CompanyVessel>>(`/api/company/vessels/${query}`, signal)
}

// GET /api/company/vessels/<id>/, also for an inactive vessel.
export function getCompanyVessel(id: number, signal?: AbortSignal): Promise<CompanyVesselDetail> {
  return apiGet<CompanyVesselDetail>(`/api/company/vessels/${id}/`, signal)
}

// POST /api/company/vessels/ (201 Created). Invalid input answers 400 with per-field errors.
export function createVessel(data: VesselCreate): Promise<CompanyVessel> {
  return apiPost<CompanyVessel>('/api/company/vessels/', data)
}

// PATCH /api/company/vessels/<id>/ (200). Invalid input answers 400 with per-field errors.
export function updateVessel(
  id: number,
  data: VesselUpdate,
  expected?: Partial<VesselCreate>,
): Promise<CompanyVessel> {
  return apiPatch<CompanyVessel>(`/api/company/vessels/${id}/`, { ...data, expected })
}

// POST /api/company/vessels/<id>/photos/ as multipart/form-data with the field image (201).
// One file per request. A bad file or the 11th photo answers 400 on the field image.
export function uploadVesselPhoto(vesselId: number, file: File): Promise<VesselPhoto> {
  const form = new FormData()
  form.append('image', file)
  return apiUpload<VesselPhoto>(`/api/company/vessels/${vesselId}/photos/`, form)
}

// DELETE /api/company/vessels/<id>/photos/<photo_id>/ (204).
export function deleteVesselPhoto(vesselId: number, photoId: number): Promise<void> {
  return apiDelete(`/api/company/vessels/${vesselId}/photos/${photoId}/`)
}

// PUT /api/company/vessels/<id>/photos/order/ with { ids } (200, photos in the new order).
// ids must list every photo of the vessel exactly once, otherwise 400.
export function reorderVesselPhotos(vesselId: number, ids: number[]): Promise<VesselPhoto[]> {
  return apiPut<VesselPhoto[]>(`/api/company/vessels/${vesselId}/photos/order/`, { ids })
}

// GET /api/company/services/?page=N, active services first, sorted by name within each group.
export function getCompanyServices(
  page = 1,
  signal?: AbortSignal,
): Promise<Paginated<CompanyService>> {
  return apiGet<Paginated<CompanyService>>(`/api/company/services/${pageQuery(page)}`, signal)
}

// POST /api/company/services/ (201). The service is active unless is_active: false is sent.
export function createService(
  data: ServiceInput & { reviewed_services?: CompanyService[] },
): Promise<CompanyService> {
  return apiPost<CompanyService>('/api/company/services/', data)
}

// PATCH /api/company/services/<id>/ (200). Services are deactivated, never deleted.
export function updateService(id: number, data: Partial<ServiceInput>): Promise<CompanyService> {
  return apiPatch<CompanyService>(`/api/company/services/${id}/`, data)
}

// GET /api/company/vessels/<id>/unavailabilities/, sorted by start_date, not paginated.
export function getUnavailabilities(
  vesselId: number,
  signal?: AbortSignal,
): Promise<Unavailability[]> {
  return apiGet<Unavailability[]>(`/api/company/vessels/${vesselId}/unavailabilities/`, signal)
}

// POST /api/company/vessels/<id>/unavailabilities/ (201). Answers 400 on a field for invalid
// dates or an overlap with another period, and 409 period_unavailable with
// data.reservation (ConflictingReservation) for an overlap with a request or confirmed booking.
export function createUnavailability(
  vesselId: number,
  data: UnavailabilityInput,
): Promise<Unavailability> {
  return apiPost<Unavailability>(`/api/company/vessels/${vesselId}/unavailabilities/`, data)
}

export interface Employee {
  deactivated_by_admin: boolean
  id: number
  first_name: string
  last_name: string
  email: string
  is_active: boolean
}

export type EmployeeUpdate = Partial<Pick<Employee, 'first_name' | 'last_name' | 'is_active'>>
export type CompanyProfile = Company & { oib: string }
export type CompanyProfileUpdate = Partial<Pick<CompanyProfile, 'address' | 'email' | 'phone'>>

// GET /api/company/employees/?page=N
export function getEmployees(
  page = 1,
  signal?: AbortSignal,
  search = '',
): Promise<Paginated<Employee>> {
  return apiGet(
    '/api/company/employees/' +
      toQueryString({ page: page === 1 ? undefined : page, search: search.trim() }),
    signal,
  )
}

// POST /api/company/employees/
export function addEmployee(email: string): Promise<Employee> {
  return apiPost('/api/company/employees/', { email })
}

// PATCH /api/company/employees/<id>/
export function updateEmployee(id: number, data: EmployeeUpdate): Promise<Employee> {
  return apiPatch(`/api/company/employees/${id}/`, data)
}

// GET /api/company/profile/
export function getCompanyProfile(signal?: AbortSignal): Promise<CompanyProfile> {
  return apiGet('/api/company/profile/', signal)
}

// PATCH /api/company/profile/
export function updateCompanyProfile({
  data,
  original,
}: {
  data: CompanyProfileUpdate
  original: CompanyProfileUpdate
}): Promise<CompanyProfile> {
  return apiPatch('/api/company/profile/', { ...data, original })
}
