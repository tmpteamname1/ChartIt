import type { Quote, VesselService } from '../api/reservations'

// Keep the server totals authoritative and do all arithmetic in integer cents.
export function cents(price: string) {
  const [whole, fraction = ''] = price.split('.')
  return BigInt(whole + fraction.padEnd(2, '0'))
}

export function sameServiceTerms(a: VesselService, b: VesselService) {
  return (
    a.id === b.id && a.name === b.name && a.description === b.description && a.price === b.price
  )
}

export function servicePricesMatch(quote: Quote, selected: VesselService[]) {
  return (
    selected.reduce((sum, service) => sum + cents(service.price), 0n) ===
    cents(quote.services_total)
  )
}

export function rentalAmount(quote: Quote) {
  const rent = cents(quote.total) - cents(quote.services_total)
  return `${rent / 100n}.${String(rent % 100n).padStart(2, '0')}`
}

export function rentalSubtotal(dailyPrice: string, days: number) {
  const amount = cents(dailyPrice) * BigInt(days)
  return `${amount / 100n}.${String(amount % 100n).padStart(2, '0')}`
}

export function rentalDays(days: number) {
  return `${days} ${days % 10 === 1 && days % 100 !== 11 ? 'dan' : 'dana'}`
}
