import type { QuoteParams } from '../api/reservations'
import { formatDate } from './format.ts'

export interface ReservationDraft {
  start_date: string
  end_date: string
  services: number[]
}

export function reservationDraftKey(vesselId: number) {
  return `chartit:reservation:${vesselId}`
}

// Contract for #164: read and remove this sessionStorage entry after login (4.8).
// Authenticated SPA navigation may also pass { draft } via React Router location.state
// when sessionStorage is unavailable.
// Initialize the period before mounting RentalPeriodPicker so it opens on the saved month.
// JSON: { start_date: "YYYY-MM-DD", end_date: "YYYY-MM-DD", services: number[] }.
export function saveReservationDraft({ vessel, start_date, end_date, services = [] }: QuoteParams) {
  sessionStorage.setItem(
    reservationDraftKey(vessel),
    JSON.stringify({ start_date, end_date, services }),
  )
}

export function readReservationDraft(vesselId: number, today?: string): ReservationDraft | null {
  try {
    const raw = sessionStorage.getItem(reservationDraftKey(vesselId))
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const { start_date, end_date, services } = parsed as Record<string, unknown>
    if (
      typeof start_date !== 'string' ||
      typeof end_date !== 'string' ||
      !formatDate(start_date) ||
      !formatDate(end_date) ||
      start_date >= end_date ||
      (today !== undefined && start_date < today) ||
      !Array.isArray(services)
    ) {
      return null
    }
    const validServices = [
      ...new Set(services.filter((id): id is number => Number.isSafeInteger(id) && id > 0)),
    ]
    return { start_date, end_date, services: validServices }
  } catch {
    return null
  }
}

export function clearReservationDraft(vesselId: number) {
  try {
    sessionStorage.removeItem(reservationDraftKey(vesselId))
  } catch {
    // Ignore blocked storage when clearing a draft.
  }
}
