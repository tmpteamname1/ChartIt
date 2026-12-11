// Weather forecast API contract (#172, #173). Dates are YYYY-MM-DD and decimals are strings.
// Uses mock data until backend issue #172 is merged, then switch getWeather to apiGet with
// toQueryString and remove src/api/mocks/weather.ts.

import type { NamedRef } from './catalog'
import { getMockWeather } from './mocks/weather'

export interface WeatherPeriod {
  start_date: string
  end_date: string
}

export interface WeatherDay {
  date: string
  temperature_max: string | null
  temperature_min: string | null
  wind_speed_max: string | null
  condition: string | null
}

export interface WeatherForecast {
  port: NamedRef
  forecast_until: string
  days: WeatherDay[]
}

const zagrebDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Zagreb',
  dateStyle: 'short',
})

function todayZagreb(): string {
  return zagrebDate.format(new Date())
}

export const weatherKeys = {
  all: ['weather'] as const,
  vessel: (vesselId: number) => [...weatherKeys.all, 'vessel', vesselId] as const,
  forecast: (vesselId: number, period?: WeatherPeriod | null) => {
    const start = period?.start_date || null
    const end = period?.end_date || null
    return start === null && end === null
      ? ([...weatherKeys.vessel(vesselId), null, null, todayZagreb()] as const)
      : ([...weatherKeys.vessel(vesselId), start, end] as const)
  },
}

// GET /api/vessels/<id>/weather/?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD (#172).
// Without period, returns a 7-day forecast starting today (Europe/Zagreb).
// Temporary mock until #172 is merged; see src/api/mocks/weather.ts for V-02 test triggers.
export function getWeather(
  vesselId: number,
  period?: WeatherPeriod | null,
  signal?: AbortSignal,
): Promise<WeatherForecast> {
  return getMockWeather(vesselId, period, signal)
}
