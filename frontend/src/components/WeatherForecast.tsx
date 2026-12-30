import {
  ActionIcon,
  Alert,
  Group,
  Anchor,
  Paper,
  Skeleton,
  Stack,
  Text,
  Title,
  VisuallyHidden,
} from '@mantine/core'
import { useReducedMotion } from '@mantine/hooks'
import {
  IconCalendarTime,
  IconChevronLeft,
  IconChevronRight,
  IconCloud,
  IconCloudFog,
  IconCloudRain,
  IconCloudSnow,
  IconCloudStorm,
  IconSun,
  IconWind,
  IconMinus,
} from '@tabler/icons-react'
import { useState, useRef, useLayoutEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getWeather, weatherKeys, type WeatherDay, type WeatherPeriod } from '../api/weather'
import { LoadError } from './LoadError'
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
  return (
    day.temperature_min !== null ||
    day.temperature_max !== null ||
    day.wind_speed_max !== null ||
    day.condition !== null
  )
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

const weekday = new Intl.DateTimeFormat('hr-HR', { weekday: 'long', timeZone: 'UTC' })

function conditionIcon(condition: string | null) {
  if (!condition) return IconMinus
  if (condition === 'sunčano') return IconSun
  if (condition === 'pretežno sunčano') return IconSun
  if (condition === 'djelomično oblačno') return IconCloud
  if (condition === 'oblačno') return IconCloud
  if (condition === 'magla') return IconCloudFog
  if (condition.includes('grmljavina')) return IconCloudStorm
  if (/snijeg|snjež/.test(condition)) return IconCloudSnow
  if (/kiša|rominjanje|pljusak/.test(condition)) return IconCloudRain
  return IconMinus
}

function computeVisibleRange(list: HTMLUListElement, count: number): [number, number] {
  const left = list.scrollLeft
  const right = left + list.clientWidth
  let first = -1
  let last = -1
  for (let i = 0; i < list.children.length; i += 1) {
    const item = list.children[i] as HTMLElement
    const itemLeft = item.offsetLeft
    const itemRight = itemLeft + item.offsetWidth
    if (itemRight > left + 4 && itemLeft < right - 4) {
      if (first === -1) first = i + 1
      last = i + 1
    }
  }
  if (first === -1) return [1, Math.max(1, count)]
  return [first, last]
}

function ForecastDays({ days, end }: { days: WeatherDay[]; end: string }) {
  const ref = useRef<HTMLUListElement>(null)
  const reduced = useReducedMotion()
  const [offset, setOffset] = useState(0)
  const [maxOffset, setMaxOffset] = useState(0)
  const [visibleRange, setVisibleRange] = useState<[number, number]>([1, days.length])
  useLayoutEffect(() => {
    const list = ref.current
    if (!list) return
    const update = () => {
      setMaxOffset(list.scrollWidth - list.clientWidth)
      setOffset(list.scrollLeft)
      setVisibleRange(computeVisibleRange(list, days.length))
    }
    const observer = new ResizeObserver(update)
    observer.observe(list)
    update()
    return () => observer.disconnect()
  }, [days.length])
  function move(direction: number) {
    const list = ref.current
    if (!list || list.children.length < 2) return
    const step =
      (list.children[1] as HTMLElement).offsetLeft - (list.children[0] as HTMLElement).offsetLeft
    list.scrollBy({ left: direction * step, behavior: reduced ? 'instant' : 'smooth' })
  }
  const rangeLabel =
    visibleRange[0] === visibleRange[1]
      ? `${visibleRange[0]} od ${days.length} dana`
      : `${visibleRange[0]}–${visibleRange[1]} od ${days.length} dana`
  return (
    <>
      {days.length > 1 && maxOffset > 1 && (
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <ActionIcon
            size={44}
            variant="light"
            aria-label="Prethodni dan"
            disabled={offset <= 1}
            onClick={() => move(-1)}
          >
            <IconChevronLeft aria-hidden />
          </ActionIcon>
          <Text
            size="sm"
            fw={600}
            aria-live="polite"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {rangeLabel}
          </Text>
          <ActionIcon
            size={44}
            variant="light"
            aria-label="Sljedeći dan"
            disabled={offset >= maxOffset - 1}
            onClick={() => move(1)}
          >
            <IconChevronRight aria-hidden />
          </ActionIcon>
        </Group>
      )}
      <ul
        ref={ref}
        onScroll={(event) => {
          const list = event.currentTarget
          setOffset(list.scrollLeft)
          setVisibleRange(computeVisibleRange(list, days.length))
        }}
        className={styles.days}
        aria-label="Prognoza po danima"
        tabIndex={0}
      >
        {days.map((day) => {
          const Icon = conditionIcon(day.condition)
          return (
            <Paper component="li" key={day.date} withBorder p="xs" className={styles.day}>
              <Text span display="block" fw={600} tt="capitalize">
                {weekday.format(new Date(day.date))}
              </Text>
              <time dateTime={day.date}>{shortDate(day.date)}</time>
              <Icon
                aria-hidden
                size={32}
                stroke={1.7}
                color={
                  Icon === IconSun ? 'var(--mantine-color-orange-7)' : 'var(--mantine-color-blue-7)'
                }
              />
              <Text size="xs" c="dimmed" className={styles.metricLabel}>
                Najviša
              </Text>
              <Text fw={700} size="lg" className={styles.measurement}>
                <VisuallyHidden>Najviša temperatura: </VisuallyHidden>
                {measurement(day.temperature_max, '°C')}
              </Text>
              <Text size="xs" c="dimmed" className={styles.metricLabel}>
                Najniža
              </Text>
              <Text size="sm" c="dimmed" className={styles.measurement}>
                <VisuallyHidden>Najniža temperatura: </VisuallyHidden>
                {measurement(day.temperature_min, '°C')}
              </Text>
              <Text size="sm" className={styles.wind}>
                <IconWind size={16} aria-hidden />
                <span className={styles.windLabel}>Vjetar do</span>
                <VisuallyHidden>Najveća brzina vjetra: </VisuallyHidden>
                <span className={styles.measurement}>
                  {measurement(day.wind_speed_max, 'km/h')}
                </span>
              </Text>
              <Text size="sm" c="gray.7">
                {day.condition ?? '–'}
              </Text>
            </Paper>
          )
        })}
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
    <Stack component="section" className={styles.forecast} aria-label="Vremenska prognoza" gap="xs">
      <Title order={2}>Vremenska prognoza</Title>
      <Text>
        {forecast.data?.port.name ?? portName} · {range(start, end)}
      </Text>
      {!period && <Text size="sm">Prognoza se odnosi na danas i idućih šest dana.</Text>}
      {forecast.isPending ? (
        <div role="status">
          <VisuallyHidden>Učitavanje prognoze...</VisuallyHidden>
          <Skeleton height={240} />
        </div>
      ) : forecast.isError ||
        (forecast.data.forecast_until !== null && !forecast.data.days.some(hasWeather)) ? (
        <LoadError
          message="Prognoza trenutačno nije dostupna."
          pending={forecast.isFetching}
          retry={forecast.refetch}
        />
      ) : forecast.data.forecast_until === null ? (
        <Alert
          role="status"
          icon={<IconCalendarTime aria-hidden />}
          title="Prognoza za odabrane datume još nije dostupna."
        >
          Provjerite prognozu nekoliko dana prije preuzimanja plovila.
        </Alert>
      ) : (
        <ForecastDays key={start + end} days={forecast.data.days} end={end} />
      )}
      <Text size="sm" c="gray.7">
        Prognoza je informativna.{' '}
        <Anchor href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" inherit>
          Podaci o vremenu – Open‑Meteo
        </Anchor>
      </Text>
    </Stack>
  )
}
