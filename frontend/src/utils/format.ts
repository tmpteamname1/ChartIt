const priceFormat = new Intl.NumberFormat('hr-HR', { style: 'currency', currency: 'EUR' })
const dateFormat = new Intl.DateTimeFormat('hr-HR', { dateStyle: 'medium', timeZone: 'UTC' })
const dateTimeFormat = new Intl.DateTimeFormat('hr-HR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Zagreb',
})

// API amounts are decimal strings ("150.00" → "150,00 €").
export function formatPrice(amount: string): string {
  return priceFormat.format(Number(amount))
}

// API calendar dates are independent of the browser's time zone.
export function formatDate(date: string): string {
  return dateFormat.format(new Date(`${date}T00:00:00Z`))
}

export function formatDateRange(startDate: string, endDate: string): string {
  return `${formatDate(startDate)} – ${formatDate(endDate)}`
}

export function formatDateTime(timestamp: string): string {
  return dateTimeFormat.format(new Date(timestamp))
}
