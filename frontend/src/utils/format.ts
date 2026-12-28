const priceFormat = new Intl.NumberFormat('hr-HR', { style: 'currency', currency: 'EUR' })
const capacityPlural = new Intl.PluralRules('hr-HR')
const dateFormat = new Intl.DateTimeFormat('hr-HR', { dateStyle: 'medium', timeZone: 'UTC' })
const dateTimeFormat = new Intl.DateTimeFormat('hr-HR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Zagreb',
})

// API amounts are decimal strings ("150.00" → "150,00 €").
export function formatPrice(amount: string): string {
  return priceFormat.format(amount as Intl.StringNumericLiteral)
}

export function formatCapacity(people: number): string {
  return `Do ${people} ${capacityPlural.select(people) === 'other' ? 'osoba' : 'osobe'}`
}

// API calendar dates are independent of the browser's time zone.
export function formatDate(date: string): string {
  const value = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(value.getTime()) || value.toISOString().slice(0, 10) !== date) return ''
  return dateFormat.format(value)
}

export function formatDateRange(startDate: string, endDate: string): string {
  return [formatDate(startDate), formatDate(endDate)].filter(Boolean).join(' – ')
}

export function formatDateTime(timestamp: string): string {
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime()) ? '' : dateTimeFormat.format(date)
}
