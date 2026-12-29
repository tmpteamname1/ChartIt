import type { ExpectedOffer, QuoteParams } from '../api/reservations'
import { formatDate } from './format.ts'

export interface ReservationDraft {
  start_date: string
  end_date: string
  services: number[]
  offer?: ExpectedOffer
}

export function reservationDraftKey(vesselId: number) {
  return `chartit:reservation:${vesselId}`
}

// Only an anonymous handoff needs to survive the login redirect.
// Authenticated navigation passes the selection and its owner in router state.
// Initialize the period before mounting RentalPeriodPicker so it opens on the saved month.
export function saveReservationDraft(
  { vessel, start_date, end_date, services = [] }: QuoteParams,
  offer?: ExpectedOffer,
) {
  sessionStorage.setItem(
    reservationDraftKey(vessel),
    JSON.stringify({ start_date, end_date, services, offer }),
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
  const draft: ReservationDraft = { start_date, end_date, services: validServices(services) }
  const { offer } = value as Partial<ReservationDraft>
  if (
    validOffer(offer) &&
    offer.services.length === draft.services.length &&
    draft.services.every((id) => offer.services.some((item) => item.id === id))
  ) {
    draft.offer = offer
  }
  return draft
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

const formPrefix = 'chartit:request:'

export function clearRequestDrafts() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(formPrefix)) sessionStorage.removeItem(key)
    }
  } catch {
    // Storage can be disabled.
  }
}

export function requestDraftKey(userId: number, vesselId: number, entry: string) {
  return formPrefix + userId + ':' + vesselId + ':' + entry
}

type RequestDraft = ReservationDraft & {
  people: string
  uncertain?: boolean
  reviewRequired?: boolean
}

export function storeRequestDraft(key: string, draft: RequestDraft | null) {
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft))
    else sessionStorage.removeItem(key)
  } catch {
    // The form still works without persistence.
  }
}

// A restored offer is for comparison only. Never submit terms read from storage.
function validOffer(value: unknown): value is ExpectedOffer {
  if (!value || typeof value !== 'object') return false
  const offer = value as Partial<ExpectedOffer>
  return (
    typeof offer.vessel_name === 'string' &&
    Number.isSafeInteger(offer.pickup_port) &&
    typeof offer.port_name === 'string' &&
    typeof offer.daily_price === 'string' &&
    /^\d+(?:\.\d{1,2})?$/.test(offer.daily_price) &&
    Array.isArray(offer.services) &&
    offer.services.every(
      (service) =>
        Number.isSafeInteger(service?.id) &&
        service.id > 0 &&
        typeof service.name === 'string' &&
        typeof service.price === 'string' &&
        /^\d+(?:\.\d{1,2})?$/.test(service.price) &&
        typeof service.description === 'string',
    )
  )
}

export function loadRequestDraft(key: string, today: string): RequestDraft | null {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const { start_date, end_date, services, people, uncertain, offer, reviewRequired } =
      JSON.parse(raw)
    const period = parsePartialDraft({ start_date, end_date, services }, today)
    if (!period || typeof people !== 'string') return null
    return {
      ...period,
      people,
      uncertain: uncertain === true,
      reviewRequired: reviewRequired === true || !validOffer(offer),
      offer: validOffer(offer) ? offer : undefined,
    }
  } catch {
    return null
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
  ownerId?: number,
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
        usr: {
          ...usr,
          reservationDraft: { vessel, start_date, end_date, services, snapshot, ownerId },
        },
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
  userId?: number,
): (ReservationDraft & { snapshot?: PriceSnapshot }) | null {
  if (!state || typeof state !== 'object') return null
  const entry = (state as { reservationDraft?: unknown }).reservationDraft
  if (!entry || typeof entry !== 'object') return null
  const { vessel, ownerId } = entry as { vessel?: unknown; ownerId?: unknown }
  if (vessel !== vesselId || (ownerId !== undefined && ownerId !== userId)) return null
  return parsePartialDraft(entry, today)
}

function parsePartialDraft(entry: object, today?: string) {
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
