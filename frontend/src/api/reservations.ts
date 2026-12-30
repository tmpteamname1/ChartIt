// Reservation API contracts (#156–#159, #162). Dates are YYYY-MM-DD and amounts are decimal strings.
import type { QueryClient } from '@tanstack/react-query'
import type { Company, NamedRef, Paginated, VesselListItem } from './catalog'
import { apiGet, apiPost, toQueryString } from './client'

export type ReservationStatus = 'REQUESTED' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED' | 'COMPLETED'

export const RESERVATION_STATUS_LABELS: Record<ReservationStatus, string> = {
  REQUESTED: 'Zahtjev',
  CONFIRMED: 'Potvrđena',
  REJECTED: 'Odbijena',
  CANCELLED: 'Otkazana',
  COMPLETED: 'Završeni najam',
}

export interface BusyPeriod {
  start_date: string
  end_date: string
}

export interface VesselService extends NamedRef {
  description: string
  price: string
}

export interface QuoteParams extends BusyPeriod {
  vessel: number
  services?: number[]
}

export interface Quote {
  available: boolean
  days: number
  daily_price: string
  services_total: string
  total: string
}

export interface CustomerLookup {
  id: number
  first_name: string
  last_name: string
  email: string
}

interface BookedService extends NamedRef {
  price_at_booking: string
}

export interface MyReservation extends BusyPeriod {
  id: number
  status: ReservationStatus
  number_of_people: number
  daily_price: string
  total_price: string
  status_note: string
  created_at: string
  picked_up_at: string | null
  returned_at: string | null
  vessel: NamedRef & { current_name?: string }
  pickup_port: NamedRef
  company: Pick<Company, 'id' | 'name' | 'email' | 'phone'>
  services: BookedService[]
  can_cancel: boolean
  withdrawn: boolean
}

type PersonName = Pick<CustomerLookup, 'first_name' | 'last_name'>

export interface CompanyReservation extends MyReservation {
  pickup_port: NamedRef & { current_name?: string }
  customer: CustomerLookup
  processed_by: PersonName | null
}

export interface ScheduleEvent {
  date: string
  type: 'pickup' | 'return'
  reservation: Pick<
    MyReservation,
    | 'id'
    | 'status'
    | 'start_date'
    | 'end_date'
    | 'number_of_people'
    | 'picked_up_at'
    | 'returned_at'
  > & {
    vessel: NamedRef & { home_port: NamedRef }
    customer: Omit<CustomerLookup, 'id'>
  }
}

export interface ExpectedOffer {
  vessel_name: string
  pickup_port: number
  port_name: string
  daily_price: string
  services: VesselService[]
}

interface ReservationCreate extends BusyPeriod {
  expected_offer: ExpectedOffer
  expected_total: string
  vessel: number
  number_of_people: number
  services: number[]
}

export interface ReservationRequestCreate extends ReservationCreate {
  expected_customer_id: number
}

export interface CompanyReservationCreate extends ReservationCreate {
  expected_customer_id: number
  customer_email: string
}

export interface MyReservationFilters {
  status?: ReservationStatus
}

export interface CompanyReservationFilters extends MyReservationFilters {
  search?: string
  vessel?: number
  start_date_from?: string
  start_date_to?: string
  ordering?: 'start_date' | '-start_date' | 'created_at' | '-created_at'
}

export type CompanyReservationVessel = Pick<
  VesselListItem,
  'id' | 'name' | 'home_port' | 'max_people' | 'daily_price'
>

// After every write, invalidate my(), company() and schedule() to refresh both sides;
// company() includes the REQUESTED list. Also invalidate busyPeriods(vessel) and quotes(vessel)
// when a booking is created, rejected, cancelled or completed (availability can change).
export const reservationKeys = {
  all: ['reservations'] as const,
  busyPeriods: (vessel: number, until?: string) =>
    until
      ? ([...reservationKeys.all, 'busy-periods', vessel, until] as const)
      : ([...reservationKeys.all, 'busy-periods', vessel] as const),
  vesselServices: (vessel: number) => [...reservationKeys.all, 'vessel-services', vessel] as const,
  quotes: (vessel: number) => [...reservationKeys.all, 'quotes', vessel] as const,
  quote: ({ vessel, ...params }: QuoteParams) =>
    [...reservationKeys.quotes(vessel), params] as const,
  my: () => [...reservationKeys.all, 'my'] as const,
  myList: (filters: MyReservationFilters = {}, page = 1) =>
    [...reservationKeys.my(), 'list', filters, page] as const,
  myDetail: (id: number) => [...reservationKeys.my(), 'detail', id] as const,
  myCancel: (id: number) => [...reservationKeys.my(), 'cancel', id] as const,
  company: () => [...reservationKeys.all, 'company'] as const,
  pendingCount: (userId: number | undefined) =>
    [...reservationKeys.company(), 'pending-count', userId] as const,
  companyLists: (filters: CompanyReservationFilters = {}) =>
    [...reservationKeys.company(), 'list', filters] as const,
  companyList: (filters: CompanyReservationFilters = {}, page = 1) =>
    [...reservationKeys.companyLists(filters), page] as const,
  requestDecision: (userId: number) => [...reservationKeys.company(), 'decision', userId] as const,
  companyDetail: (id: number) => [...reservationKeys.company(), 'detail', id] as const,
  companyVessels: () => [...reservationKeys.company(), 'vessels'] as const,
  customer: (email: string) =>
    [...reservationKeys.all, 'customer', email.trim().toLowerCase()] as const,
  schedule: () => [...reservationKeys.all, 'schedule'] as const,
  scheduleRange: (from: string, to: string) => [...reservationKeys.schedule(), from, to] as const,
}

export function invalidateBooking(client: QueryClient, vesselId: number) {
  for (const queryKey of [
    reservationKeys.my(),
    reservationKeys.company(),
    reservationKeys.schedule(),
    reservationKeys.busyPeriods(vesselId),
    reservationKeys.quotes(vesselId),
  ]) {
    void client.invalidateQueries({ queryKey })
  }
}

// A 403 on one company page means access to the whole panel is lost. Data of the other pages is
// removed, not invalidated: invalidation would show it again if the next request fails.
export function removeCompanyReservations(client: QueryClient) {
  for (const queryKey of [reservationKeys.company(), reservationKeys.schedule()]) {
    client.removeQueries({ queryKey, type: 'inactive' })
  }
  // A handoff can be denied after the user has already returned to the schedule.
  // Hide the open week too, even if the follow-up refresh fails.
  client.setQueriesData({ queryKey: reservationKeys.schedule(), type: 'active' }, () => null)
}

export function getBusyPeriods(id: number, signal?: AbortSignal, until?: string) {
  return apiGet<BusyPeriod[]>(
    `/api/vessels/${id}/busy-periods/${until ? toQueryString({ until }) : ''}`,
    signal,
  )
}

export function getVesselServices(id: number, signal?: AbortSignal) {
  return apiGet<VesselService[]>(`/api/vessels/${id}/services/`, signal)
}

export function getQuote({ services, ...params }: QuoteParams, signal?: AbortSignal) {
  const query = toQueryString({ ...params, services: services?.join(',') })
  return apiGet<Quote>('/api/reservation-quotes/' + query, signal)
}

export function createReservationRequest(data: ReservationRequestCreate) {
  return apiPost<MyReservation>('/api/reservation-requests/', data)
}

export function getMyReservations(
  filters: MyReservationFilters = {},
  page = 1,
  signal?: AbortSignal,
) {
  return apiGet<Paginated<MyReservation>>(
    '/api/my-reservations/' + toQueryString({ ...filters, page }),
    signal,
  )
}

export function getMyReservation(id: number, signal?: AbortSignal) {
  return apiGet<MyReservation>(`/api/my-reservations/${id}/`, signal)
}

export function cancelMyReservation(id: number, expected_status: ReservationStatus, reason = '') {
  return apiPost<MyReservation>(`/api/my-reservations/${id}/cancel/`, { reason, expected_status })
}

const companyReservations = '/api/company/reservations/'

export function getPendingRequestCount(signal?: AbortSignal) {
  return apiGet<{ count: number }>(companyReservations + 'pending-count/', signal)
}

export function getCompanyReservations(
  filters: CompanyReservationFilters = {},
  page = 1,
  signal?: AbortSignal,
) {
  return apiGet<Paginated<CompanyReservation>>(
    companyReservations + toQueryString({ ...filters, page }),
    signal,
  )
}

export function getCompanyReservationVessels(signal?: AbortSignal, includeInactive = false) {
  const query = includeInactive ? '?include_inactive=true' : ''
  return apiGet<CompanyReservationVessel[]>('/api/company/reservation-vessels/' + query, signal)
}

export function getCompanyReservation(id: number, signal?: AbortSignal) {
  return apiGet<CompanyReservation>(`${companyReservations}${id}/`, signal)
}

export function confirmReservation(id: number) {
  return apiPost<CompanyReservation>(`${companyReservations}${id}/confirm/`)
}

export function rejectReservation(id: number, reason: string) {
  return apiPost<CompanyReservation>(`${companyReservations}${id}/reject/`, { reason })
}

export function cancelCompanyReservation(
  id: number,
  expected_status: ReservationStatus,
  reason = '',
) {
  return apiPost<CompanyReservation>(`${companyReservations}${id}/cancel/`, {
    reason,
    expected_status,
  })
}

export function createCompanyReservation(data: CompanyReservationCreate) {
  return apiPost<CompanyReservation>(companyReservations, data)
}

export function lookupCustomer(email: string, signal?: AbortSignal) {
  return apiGet<CustomerLookup>(
    '/api/company/customers/lookup/' + toQueryString({ email: email.trim() }),
    signal,
  )
}

export function getSchedule(from: string, to: string, signal?: AbortSignal) {
  return apiGet<ScheduleEvent[]>('/api/company/schedule/' + toQueryString({ from, to }), signal)
}

export function recordPickup(id: number) {
  return apiPost<CompanyReservation>(`${companyReservations}${id}/pickup/`)
}

export function recordReturn(id: number) {
  return apiPost<CompanyReservation>(`${companyReservations}${id}/return/`)
}
