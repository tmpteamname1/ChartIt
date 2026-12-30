import type { BusyPeriod } from '../api/reservations'
import { formatDate } from './format.ts'

const zagrebDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Zagreb',
  dateStyle: 'short',
})

export function todayInZagreb() {
  return zagrebDate.format(new Date())
}

// Busy periods cover one calendar year (#156). Its last boundary is return-only.
export function lastReturn(today: string) {
  const date = new Date(today)
  const month = date.getUTCMonth()
  date.setUTCFullYear(date.getUTCFullYear() + 1)
  if (date.getUTCMonth() !== month) date.setUTCDate(0)
  return date.toISOString().slice(0, 10)
}

// The busy-periods endpoint covers at most 5 × 365 days, including leap days.
export function latestReturn(today: string) {
  const date = new Date(today)
  date.setUTCDate(date.getUTCDate() + 1825)
  return date.toISOString().slice(0, 10)
}

export function searchPeriod(params: URLSearchParams, today: string): BusyPeriod {
  const start_date = params.get('start_date') ?? ''
  const end_date = params.get('end_date') ?? ''
  if (
    formatDate(start_date) &&
    formatDate(end_date) &&
    start_date >= today &&
    start_date < end_date &&
    end_date <= latestReturn(today)
  ) {
    return { start_date, end_date }
  }
  return { start_date: '', end_date: '' }
}

// Rentals occupy [start_date, end_date). Adjacent rentals can share a boundary.
export function conflict(period: BusyPeriod, busy: BusyPeriod[]) {
  return busy.find(
    ({ start_date, end_date }) => start_date < period.end_date && end_date > period.start_date,
  )
}

export function canPickUp(date: string, busy: BusyPeriod[]) {
  return !busy.some(({ start_date, end_date }) => start_date <= date && date < end_date)
}

export function hasFreeDates(today: string, busy: BusyPeriod[], limit = lastReturn(today)) {
  return (
    canPickUp(today, busy) ||
    busy.some(({ end_date }) => end_date > today && end_date < limit && canPickUp(end_date, busy))
  )
}

export function firstFreePickupDate(
  today: string,
  busy: BusyPeriod[],
  limit = lastReturn(today),
): string | null {
  if (canPickUp(today, busy)) return today
  const candidates = busy
    .map(({ end_date }) => end_date)
    .filter((end_date) => end_date > today && end_date < limit && canPickUp(end_date, busy))
    .sort()
  return candidates[0] ?? null
}

export function periodDays(startDate: string, endDate: string): number {
  const start = Date.parse(`${startDate}T00:00:00Z`)
  const end = Date.parse(`${endDate}T00:00:00Z`)
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return 0
  return Math.round((end - start) / 86_400_000)
}

export function extendedLimit(today: string, period: BusyPeriod): string {
  const base = lastReturn(today)
  const target = period.end_date || period.start_date
  if (!target || target <= base) return base
  const max = latestReturn(today)
  if (target >= max) return max
  const date = new Date(`${target}T00:00:00Z`)
  date.setUTCMonth(date.getUTCMonth() + 2, 1)
  const limit = date.toISOString().slice(0, 10)
  return limit < max ? limit : max
}
