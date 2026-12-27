// Reservation API contracts (#156–#159, #162). Dates are YYYY-MM-DD and amounts are decimal strings.
import type { QueryClient } from '@tanstack/react-query'
import type { Company, NamedRef, VesselListItem } from './catalog'
import { reservationMock } from './mocks/reservations'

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
  vessel: NamedRef
  pickup_port: NamedRef
  company: Pick<Company, 'id' | 'name' | 'email' | 'phone'>
  services: BookedService[]
  can_cancel: boolean
}

type PersonName = Pick<CustomerLookup, 'first_name' | 'last_name'>

export interface CompanyReservation extends MyReservation {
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

interface ReservationCreate extends BusyPeriod {
  vessel: number
  number_of_people: number
  services: number[]
}

export interface ReservationRequestCreate extends ReservationCreate {
  expected_total: string
}

export interface CompanyReservationCreate extends ReservationCreate {
  customer_email: string
}

export interface MyReservationFilters {
  status?: ReservationStatus
}

export interface CompanyReservationFilters extends MyReservationFilters {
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
  busyPeriods: (vessel: number) => [...reservationKeys.all, 'busy-periods', vessel] as const,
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

// GET /api/vessels/<id>/busy-periods/
export const getBusyPeriods = reservationMock.getBusyPeriods

// GET /api/vessels/<id>/services/
export const getVesselServices = reservationMock.getVesselServices

// GET /api/reservation-quotes/?vessel=…&start_date=…&end_date=…&services=3,5
export const getQuote = reservationMock.getQuote

// POST /api/reservation-requests/
export const createReservationRequest = reservationMock.createReservationRequest

// GET /api/my-reservations/?status=…&page=…
export const getMyReservations = reservationMock.getMyReservations

// GET /api/my-reservations/<id>/
export const getMyReservation = reservationMock.getMyReservation

// POST /api/my-reservations/<id>/cancel/ with { reason } when provided.
export const cancelMyReservation = reservationMock.cancelMyReservation

// GET /api/company/reservations/?status=…&vessel=…&start_date_from=…&start_date_to=…&ordering=…&page=…
export const getCompanyReservations = reservationMock.getCompanyReservations

// For reservation filters and creation only. Uses the reservation mock's company scope
// together with GET /api/vessels/?company=… so it works for employees and owners alike.
export const getCompanyReservationVessels = reservationMock.getCompanyReservationVessels

// GET /api/company/reservations/<id>/
export const getCompanyReservation = reservationMock.getCompanyReservation

// POST /api/company/reservations/<id>/confirm/
export function confirmReservation(id: number): Promise<CompanyReservation> {
  return reservationMock.companyAction(id, 'confirm')
}

// POST /api/company/reservations/<id>/reject/ with { reason }.
export function rejectReservation(id: number, reason: string): Promise<CompanyReservation> {
  return reservationMock.companyAction(id, 'reject', reason)
}

// POST /api/company/reservations/<id>/cancel/ with { reason }.
export function cancelCompanyReservation(id: number, reason = ''): Promise<CompanyReservation> {
  return reservationMock.companyAction(id, 'cancel', reason)
}

// POST /api/company/reservations/
export const createCompanyReservation = reservationMock.createCompanyReservation

// GET /api/company/customers/lookup/?email=…
export const lookupCustomer = reservationMock.lookupCustomer

// GET /api/company/schedule/?from=…&to=…
export const getSchedule = reservationMock.getSchedule

// POST /api/company/reservations/<id>/pickup/
export function recordPickup(id: number): Promise<CompanyReservation> {
  return reservationMock.companyAction(id, 'pickup')
}

// POST /api/company/reservations/<id>/return/
export function recordReturn(id: number): Promise<CompanyReservation> {
  return reservationMock.companyAction(id, 'return')
}
