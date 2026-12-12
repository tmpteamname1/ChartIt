import type { QuoteParams } from '../api/reservations'

export function reservationDraftKey(vesselId: number) {
  return `chartit:reservation:${vesselId}`
}

// Contract for #164: read and remove this sessionStorage entry after login (4.8).
// Initialize the period before mounting RentalPeriodPicker so it opens on the saved month.
// JSON: { start_date: "YYYY-MM-DD", end_date: "YYYY-MM-DD", services: number[] }.
export function saveReservationDraft({ vessel, start_date, end_date, services = [] }: QuoteParams) {
  sessionStorage.setItem(
    reservationDraftKey(vessel),
    JSON.stringify({ start_date, end_date, services }),
  )
}
