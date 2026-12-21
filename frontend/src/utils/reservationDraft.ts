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

export function parseReservationDraft(value: unknown, today?: string): ReservationDraft | null {
  if (!value || typeof value !== 'object') return null
  const { start_date, end_date, services } = value as Record<string, unknown>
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
  return { start_date, end_date, services: validServices(services) }
}

function validServices(services: unknown[]) {
  return [
    ...new Set(
      services.filter(
        (id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0,
      ),
    ),
  ]
}

export function readReservationDraft(vesselId: number, today?: string): ReservationDraft | null {
  try {
    const raw = sessionStorage.getItem(reservationDraftKey(vesselId))
    if (!raw) return null
    return parseReservationDraft(JSON.parse(raw), today)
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

// Only used for comparison on the original history entry, never for booking.
export interface PriceSnapshot {
  price: string
  changed: boolean
}

export function saveHistoryReservationDraft(
  { vessel, start_date, end_date, services = [] }: QuoteParams,
  snapshot?: PriceSnapshot,
) {
  try {
    const current =
      window.history.state && typeof window.history.state === 'object'
        ? (window.history.state as Record<string, unknown>)
        : {}
    const usr =
      current.usr && typeof current.usr === 'object' ? (current.usr as Record<string, unknown>) : {}
    window.history.replaceState(
      {
        ...current,
        usr: { ...usr, reservationDraft: { vessel, start_date, end_date, services, snapshot } },
      },
      '',
    )
  } catch {
    // Ignore history API restrictions.
  }
}

export function readHistoryReservationDraft(
  state: unknown,
  vesselId: number,
  today?: string,
): (ReservationDraft & { snapshot?: PriceSnapshot }) | null {
  if (!state || typeof state !== 'object') return null
  const entry = (state as { reservationDraft?: unknown }).reservationDraft
  if (!entry || typeof entry !== 'object') return null
  if ((entry as { vessel?: unknown }).vessel !== vesselId) return null
  // On the details page the user may still be choosing dates.
  const { start_date, end_date, services } = entry as Partial<ReservationDraft>
  if (
    end_date === '' &&
    Array.isArray(services) &&
    (start_date === '' ||
      (typeof start_date === 'string' && formatDate(start_date) && (!today || start_date >= today)))
  ) {
    return { start_date, end_date, services: validServices(services) }
  }
  const draft = parseReservationDraft(entry, today)
  const { snapshot } = entry as { snapshot?: Partial<PriceSnapshot> }
  if (
    !draft ||
    !Array.isArray(services) ||
    services.length !== draft.services.length ||
    typeof snapshot?.price !== 'string' ||
    !/^\d+\/\d+\/\d+$/.test(snapshot.price) ||
    typeof snapshot.changed !== 'boolean'
  )
    return draft
  return { ...draft, snapshot: { price: snapshot.price, changed: snapshot.changed } }
}
