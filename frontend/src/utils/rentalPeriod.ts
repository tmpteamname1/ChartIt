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

export function searchPeriod(params: URLSearchParams, today: string): BusyPeriod {
  const start_date = params.get('start_date') ?? ''
  const end_date = params.get('end_date') ?? ''
  if (
    formatDate(start_date) &&
    formatDate(end_date) &&
    start_date >= today &&
    start_date < end_date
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

export function hasFreeDates(today: string, busy: BusyPeriod[]) {
  const limit = lastReturn(today)
  return (
    canPickUp(today, busy) ||
    busy.some(({ end_date }) => end_date > today && end_date < limit && canPickUp(end_date, busy))
  )
}
