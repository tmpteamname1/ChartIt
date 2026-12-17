import { Anchor, Paper, Skeleton, Stack, Text, Title, VisuallyHidden } from '@mantine/core'
import { useQuery } from '@tanstack/react-query'
import { getWeather, weatherKeys, type WeatherDay, type WeatherPeriod } from '../api/weather'
import { LoadError } from '../pages/public/LoadError'
import { todayInZagreb } from '../utils/rentalPeriod'
import styles from './WeatherForecast.module.css'

interface WeatherForecastProps {
  vesselId: number
  portName: string
  period?: WeatherPeriod | null
}

function addDays(date: string, count: number) {
  const value = new Date(date)
  value.setUTCDate(value.getUTCDate() + count)
  return value.toISOString().slice(0, 10)
}

function shortDate(date: string) {
  return `${Number(date.slice(8))}. ${Number(date.slice(5, 7))}.`
}

function range(start: string, end: string, withYear = true) {
  const sameYear = start.slice(0, 4) === end.slice(0, 4)
  const last = shortDate(end) + (withYear || !sameYear ? ` ${end.slice(0, 4)}.` : '')
  if (start === end) return last
  if (start.slice(0, 7) === end.slice(0, 7)) return `${Number(start.slice(8))}.–${last}`
  const first = shortDate(start) + (sameYear ? '' : ` ${start.slice(0, 4)}.`)
  return `${first} – ${last}`
}

function measurement(value: string | null, unit: string) {
  return value === null ? '–' : `${Number(value).toLocaleString('hr-HR')} ${unit}`
}

function hasWeather(day: WeatherDay) {
  return day.temperature_max !== null || day.wind_speed_max !== null || day.condition !== null
}

function missingRanges(days: WeatherDay[], end: string) {
  const missing: WeatherPeriod[] = []
  let start: string | undefined
  for (const day of days) {
    if (!hasWeather(day)) {
      start ??= day.date
    } else if (start) {
      missing.push({ start_date: start, end_date: addDays(day.date, -1) })
      start = undefined
    }
  }
  // Include the rest of a long selection beyond the API's 31-day limit.
  const last = days.at(-1)
  if (last && last.date < end) start ??= addDays(last.date, 1)
  if (start) missing.push({ start_date: start, end_date: end })
  return missing
}

function ForecastDays({ days, end }: { days: WeatherDay[]; end: string }) {
  return (
    <>
      <ul className={styles.days} aria-label="Prognoza po danima" tabIndex={0}>
        {days.map((day) => (
          <Paper component="li" key={day.date} withBorder p="xs" className={styles.day}>
            <time dateTime={day.date}>{shortDate(day.date)}</time>
            <Text fw={700} size="lg" className={styles.measurement}>
              <VisuallyHidden>Najviša temperatura: </VisuallyHidden>
              {measurement(day.temperature_max, '°C')}
            </Text>
            <Text size="sm" className={styles.measurement}>
              <VisuallyHidden>Vjetar: </VisuallyHidden>
              {measurement(day.wind_speed_max, 'km/h')}
            </Text>
            <Text size="sm" c="gray.7">
              {day.condition ?? '–'}
            </Text>
          </Paper>
        ))}
      </ul>
      {missingRanges(days, end).map(({ start_date, end_date }) => (
        <Text key={start_date} size="sm">
          Za {range(start_date, end_date, false)} prognoza još nije dostupna.
        </Text>
      ))}
    </>
  )
}

export function WeatherForecast({ vesselId, portName, period }: WeatherForecastProps) {
  // The endpoint accepts 31 inclusive days, already longer than the 16-day forecast.
  const request =
    period && Date.parse(period.end_date) - Date.parse(period.start_date) > 30 * 86400000
      ? { start_date: period.start_date, end_date: addDays(period.start_date, 30) }
      : period
  const forecast = useQuery({
    queryKey: weatherKeys.forecast(vesselId, request),
    queryFn: ({ signal }) => getWeather(vesselId, request, signal),
    retry: false,
    networkMode: 'always',
  })
  // The server sets the default week, which may differ from the device's date.
  const start = period?.start_date ?? forecast.data?.days[0]?.date ?? todayInZagreb()
  const end = period?.end_date ?? forecast.data?.days.at(-1)?.date ?? addDays(start, 6)

  return (
    <Stack component="section" aria-label="Vremenska prognoza" gap="xs">
      <Title order={2}>Vremenska prognoza</Title>
      <Text>
        {forecast.data?.port.name ?? portName} · {range(start, end)}
      </Text>
      {!period && <Text size="sm">Prognoza se odnosi na danas i idućih šest dana.</Text>}
      {forecast.isPending ? (
        <div role="status">
          <VisuallyHidden>Učitavanje prognoze...</VisuallyHidden>
          <Skeleton height={132} />
        </div>
      ) : forecast.isError ||
        (forecast.data.forecast_until !== null && !forecast.data.days.some(hasWeather)) ? (
        <LoadError
          message="Prognoza trenutačno nije dostupna."
          pending={forecast.isFetching}
          retry={forecast.refetch}
        />
      ) : forecast.data.forecast_until === null ? (
        <Text role="status">
          Prognoza za odabrane datume još nije dostupna. Servis daje prognozu samo nekoliko dana
          unaprijed.
        </Text>
      ) : (
        <ForecastDays key={start + end} days={forecast.data.days} end={end} />
      )}
      <Text size="sm" c="gray.7">
        Prognoza je informativna.{' '}
        <Anchor
          href="https://open-meteo.com/"
          target="_blank"
          rel="noopener noreferrer"
          inherit
          lang="en"
        >
          Weather data by Open-Meteo.com
        </Anchor>
      </Text>
    </Stack>
  )
}
