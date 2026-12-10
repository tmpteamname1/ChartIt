// Temporary mock for GET /api/vessels/<id>/weather/ until #172 is merged.
// Remove this file once getWeather in src/api/weather.ts uses apiGet directly.

import { getVessel } from '../catalog'
import { ApiError } from '../client'
import type { WeatherDay, WeatherForecast, WeatherPeriod } from '../weather'

/**
 * Special vessel ID that always fails with 503 `weather_unavailable` (V-02 state),
 * useful for testing service unavailability directly without a seeded vessel.
 */
export const MOCK_WEATHER_UNAVAILABLE_VESSEL_ID = 503

/**
 * Seeded active vessel (`seed_catalog`) that triggers 503 `weather_unavailable` (V-02)
 * so the unavailable-forecast block can be previewed on a real `/plovila/:id` route
 * regardless of database IDs. Both name and the seeded Dalmatia Yachts d.o.o. contact
 * email must match so vessels with the same name in other companies are unaffected.
 */
export const MOCK_WEATHER_UNAVAILABLE_VESSEL_NAME = 'Krka'
export const MOCK_WEATHER_UNAVAILABLE_COMPANY_EMAIL = 'info@dalmatia-yachts.example'

const FORECAST_HORIZON_DAYS = 10
const DEFAULT_RANGE_DAYS = 7
const MAX_RANGE_DAYS = 31
const DAY_MS = 86_400_000

const SEASONAL_MAX_TEMPS = [11, 12, 15, 19, 23, 27, 30, 30, 26, 21, 16, 12] as const
const WMO_CONDITIONS = [
  'sunčano',
  'djelomično oblačno',
  'oblačno',
  'magla',
  'kiša',
  'pljusak',
  'snijeg',
  'grmljavina',
] as const

const zagrebDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Zagreb',
  dateStyle: 'short',
})

function today(): string {
  return zagrebDate.format(new Date())
}

function dateMillis(date: string): number {
  return Date.parse(`${date}T00:00:00Z`)
}

function addDays(date: string, days: number): string {
  return new Date(dateMillis(date) + days * DAY_MS).toISOString().slice(0, 10)
}

function daysBetween(start: string, end: string): number {
  return (dateMillis(end) - dateMillis(start)) / DAY_MS
}

function invalid(field: string, message: string): never {
  throw new ApiError(400, 'Uneseni podaci nisu ispravni.', 'invalid', { [field]: [message] })
}

function validateDate(value: string, field: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value.startsWith('0000') ||
    !Number.isFinite(dateMillis(value)) ||
    addDays(value, 0) !== value
  ) {
    invalid(field, 'Unesite ispravan datum u formatu GGGG-MM-DD.')
  }
}

function resolvePeriod(
  period: WeatherPeriod | null | undefined,
  todayStr: string,
): { startDate: string; endDate: string } {
  if (period == null || (!period.start_date && !period.end_date)) {
    return {
      startDate: todayStr,
      endDate: addDays(todayStr, DEFAULT_RANGE_DAYS - 1),
    }
  }
  if (!period.start_date) {
    invalid('start_date', 'Potrebno je navesti oba datuma razdoblja.')
  }
  if (!period.end_date) {
    invalid('end_date', 'Potrebno je navesti oba datuma razdoblja.')
  }

  validateDate(period.start_date, 'start_date')
  validateDate(period.end_date, 'end_date')

  if (period.start_date > period.end_date) {
    invalid('end_date', 'Datum završetka ne može biti prije datuma početka.')
  }
  if (daysBetween(period.start_date, period.end_date) >= MAX_RANGE_DAYS) {
    invalid('end_date', 'Razdoblje prognoze može trajati najviše 31 dan.')
  }

  return { startDate: period.start_date, endDate: period.end_date }
}

function hashSeed(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

function buildForecastDay(portId: number, date: string): WeatherDay {
  const hash = hashSeed(`${portId}:${date}`)
  const monthIndex = Number(date.slice(5, 7)) - 1
  const baseMax = SEASONAL_MAX_TEMPS[monthIndex] ?? 20
  const maxOffset = ((hash % 7) - 3) * 0.5
  const tempMax = baseMax + maxOffset
  const tempMin = tempMax - (5 + ((hash >>> 4) % 4))
  const windMax = 6 + ((hash >>> 8) % 29)

  const candidates = tempMax > 6 ? WMO_CONDITIONS.filter((c) => c !== 'snijeg') : WMO_CONDITIONS
  const condition = candidates[(hash >>> 13) % candidates.length]

  return {
    date,
    temperature_max: tempMax.toFixed(1),
    temperature_min: tempMin.toFixed(1),
    wind_speed_max: windMax.toFixed(1),
    condition,
  }
}

function nullForecastDay(date: string): WeatherDay {
  return {
    date,
    temperature_max: null,
    temperature_min: null,
    wind_speed_max: null,
    condition: null,
  }
}

async function delay(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  await new Promise<void>((resolve, reject) => {
    function abort() {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, 180)
    signal?.addEventListener('abort', abort, { once: true })
  })
  signal?.throwIfAborted()
}

export async function getMockWeather(
  vesselId: number,
  period?: WeatherPeriod | null,
  signal?: AbortSignal,
): Promise<WeatherForecast> {
  signal?.throwIfAborted()
  const todayStr = today()
  const { startDate, endDate } = resolvePeriod(period, todayStr)

  if (vesselId === MOCK_WEATHER_UNAVAILABLE_VESSEL_ID) {
    await delay(signal)
    throw new ApiError(503, 'Prognoza trenutačno nije dostupna.', 'weather_unavailable')
  }

  if (!Number.isInteger(vesselId) || vesselId <= 0) {
    await delay(signal)
    throw new ApiError(404, 'Traženi podaci nisu dostupni.', 'not_found')
  }

  const [vessel] = await Promise.all([getVessel(vesselId, signal), delay(signal)])
  signal?.throwIfAborted()

  if (
    vessel.name === MOCK_WEATHER_UNAVAILABLE_VESSEL_NAME &&
    vessel.company.email.toLowerCase() === MOCK_WEATHER_UNAVAILABLE_COMPANY_EMAIL
  ) {
    throw new ApiError(503, 'Prognoza trenutačno nije dostupna.', 'weather_unavailable')
  }

  const forecastUntil = addDays(todayStr, FORECAST_HORIZON_DAYS - 1)
  const totalDays = daysBetween(startDate, endDate) + 1
  const days: WeatherDay[] = []

  for (let offset = 0; offset < totalDays; offset++) {
    const date = addDays(startDate, offset)
    if (date < todayStr || date > forecastUntil) {
      days.push(nullForecastDay(date))
    } else {
      days.push(buildForecastDay(vessel.home_port.id, date))
    }
  }

  return {
    port: {
      id: vessel.home_port.id,
      name: vessel.home_port.name,
    },
    forecast_until: forecastUntil,
    days,
  }
}
