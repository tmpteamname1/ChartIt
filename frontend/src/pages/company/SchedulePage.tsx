import {
  Button,
  Card,
  Container,
  Group,
  Paper,
  Popover,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core'
import { DatePicker } from '@mantine/dates'
import { IconCalendarEvent, IconChevronLeft, IconChevronRight } from '@tabler/icons-react'
import 'dayjs/locale/hr'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ApiError } from '../../api/client'
import {
  getSchedule,
  removeCompanyReservations,
  reservationKeys,
  type ScheduleEvent,
} from '../../api/reservations'
import { calendarDropdownClass, inlineCalendarProps } from '../../components/calendarProps'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import ForbiddenPage from '../errors/ForbiddenPage'
import { formatDate, formatDateRange, formatDateTime } from '../../utils/format'
import { todayInZagreb } from '../../utils/rentalPeriod'
import styles from './SchedulePage.module.css'

const DAY = 24 * 60 * 60 * 1000
// Both ends of the week must fit the API's YYYY-MM-DD format (years 1–9999).
const FIRST_MONDAY = '0001-01-01'
const LAST_SUNDAY = '9999-12-26'

function isDate(value: string | null): value is string {
  return value !== null && value >= FIRST_MONDAY && value <= LAST_SUNDAY && formatDate(value) !== ''
}

function addDays(date: string, count: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10)
}

function weekStartFor(date: string) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return addDays(date, -((weekday + 6) % 7))
}

const dayHeadingFormat = new Intl.DateTimeFormat('hr-HR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
})

const timeFormat = new Intl.DateTimeFormat('hr-HR', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Europe/Zagreb',
})

const localDateFormat = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Europe/Zagreb',
})

function dayHeading(date: string) {
  const formatted = dayHeadingFormat.format(new Date(`${date}T00:00:00Z`))
  return formatted.charAt(0).toLocaleUpperCase('hr-HR') + formatted.slice(1)
}

function eventName(type: ScheduleEvent['type']) {
  return type === 'pickup' ? 'Preuzimanje' : 'Povrat'
}

function eventStatus(event: ScheduleEvent) {
  const timestamp =
    event.type === 'pickup' ? event.reservation.picked_up_at : event.reservation.returned_at
  if (timestamp) {
    const recordedDate = localDateFormat.format(new Date(timestamp))
    if (recordedDate !== event.date) {
      return `${event.type === 'pickup' ? 'Preuzeto' : 'Vraćeno'} ${formatDateTime(timestamp)}`
    }
    return `${event.type === 'pickup' ? 'Preuzeto' : 'Vraćeno'} u ${timeFormat.format(new Date(timestamp))}`
  }
  return event.type === 'pickup' ? 'Preuzimanje nije evidentirano' : 'Povrat nije evidentiran'
}

function customerName(event: ScheduleEvent) {
  const { first_name, last_name, email } = event.reservation.customer
  return [first_name, last_name].filter(Boolean).join(' ') || email
}

function ReservationLink({ id, scheduleFrom }: { id: number; scheduleFrom: string }) {
  return (
    <Button
      component={Link}
      to={`/tvrtka/rezervacije/${id}`}
      state={{ from: 'schedule', scheduleFrom }}
      variant="subtle"
      size="compact-sm"
      mih={44}
      aria-label={`Otvori rezervaciju #${id}`}
    >
      #{id} <span aria-hidden="true">→</span>
    </Button>
  )
}

function ScheduleEventCard({
  event,
  scheduleFrom,
}: {
  event: ScheduleEvent
  scheduleFrom: string
}) {
  return (
    <Card withBorder className={styles.eventCard}>
      <Stack gap="xs">
        <Group justify="space-between" align="start" gap="xs" wrap="wrap">
          <Text fw={700}>{eventName(event.type)}</Text>
          <Text size="sm" c="dimmed" className={styles.value}>
            {eventStatus(event)}
          </Text>
        </Group>
        <div>
          <Text size="xs" c="dimmed">
            Plovilo
          </Text>
          <Text fw={600} className={styles.value}>
            {event.reservation.vessel.name}
          </Text>
        </div>
        <div>
          <Text size="xs" c="dimmed">
            Korisnik
          </Text>
          <Text className={styles.value}>{customerName(event)}</Text>
        </div>
        <div>
          <Text size="xs" c="dimmed">
            Luka
          </Text>
          <Text className={styles.value}>{event.reservation.vessel.home_port.name}</Text>
        </div>
        <ReservationLink id={event.reservation.id} scheduleFrom={scheduleFrom} />
      </Stack>
    </Card>
  )
}

function ScheduleEventTable({
  events,
  scheduleFrom,
}: {
  events: ScheduleEvent[]
  scheduleFrom: string
}) {
  return (
    <div className={styles.desktopTable}>
      <Table striped highlightOnHover withTableBorder withColumnBorders>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Događaj</Table.Th>
            <Table.Th>Plovilo</Table.Th>
            <Table.Th>Korisnik</Table.Th>
            <Table.Th>Luka</Table.Th>
            <Table.Th>Rezervacija</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {events.map((event) => (
            <Table.Tr key={`${event.reservation.id}-${event.type}`}>
              <Table.Td>
                <Text fw={600}>{eventName(event.type)}</Text>
                <Text size="sm" c="dimmed">
                  {eventStatus(event)}
                </Text>
              </Table.Td>
              <Table.Td className={styles.value}>{event.reservation.vessel.name}</Table.Td>
              <Table.Td className={styles.value}>{customerName(event)}</Table.Td>
              <Table.Td className={styles.value}>
                {event.reservation.vessel.home_port.name}
              </Table.Td>
              <Table.Td>
                <ReservationLink id={event.reservation.id} scheduleFrom={scheduleFrom} />
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </div>
  )
}

export default function SchedulePage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [pickerOpened, setPickerOpened] = useState(false)
  const periodRef = useRef<HTMLDivElement>(null)
  const pickedInCalendar = useRef(false)
  const queryClient = useQueryClient()
  const requestedFrom = searchParams.get('from')
  const from = weekStartFor(isDate(requestedFrom) ? requestedFrom : todayInZagreb())
  const to = addDays(from, 6)
  const query = useQuery({
    queryKey: reservationKeys.scheduleRange(from, to),
    queryFn: async ({ signal }) => {
      try {
        return await getSchedule(from, to, signal)
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 403)) throw error
        removeCompanyReservations(queryClient)
        return null
      }
    },
    retry: false,
  })

  useEffect(() => {
    if (requestedFrom !== from || searchParams.getAll('from').length > 1) {
      const nextParams = new URLSearchParams(searchParams)
      nextParams.set('from', from)
      setSearchParams(nextParams, { replace: true })
    }
  }, [from, requestedFrom, searchParams, setSearchParams])

  // The calendar disappears with the empty week it belongs to, so focus moves to the new period.
  useEffect(() => {
    if (pickedInCalendar.current) periodRef.current?.focus()
    pickedInCalendar.current = false
  }, [from])

  const days = useMemo(() => {
    const grouped = new Map<string, ScheduleEvent[]>()
    const events = [...(query.data ?? [])].sort((a, b) => {
      const byDate = a.date.localeCompare(b.date)
      if (byDate) return byDate
      if (a.type !== b.type) return a.type === 'pickup' ? -1 : 1
      return a.reservation.id - b.reservation.id
    })
    for (const event of events) {
      const dayEvents = grouped.get(event.date) ?? []
      dayEvents.push(event)
      grouped.set(event.date, dayEvents)
    }
    return [...grouped.entries()]
  }, [query.data])

  // null is the answer to a 403, also when a later refresh fails.
  if (query.data === null) return <ForbiddenPage />

  function changeWeek(nextFrom: string) {
    setPickerOpened(false)
    if (nextFrom === from) return
    const nextParams = new URLSearchParams(searchParams)
    nextParams.set('from', nextFrom)
    setSearchParams(nextParams)
  }

  return (
    <Container size="xl" px={0} className={styles.page}>
      <Stack gap="md">
        <Title order={1} className={styles.title}>
          Raspored preuzimanja i povrata
        </Title>

        <Paper withBorder p="md">
          <Group className={styles.weekControls} justify="space-between" align="center" gap="sm">
            <div ref={periodRef} tabIndex={-1} className={styles.weekRange}>
              <Text fw={600}>Razdoblje</Text>
              <Text>{formatDateRange(from, to)}</Text>
            </div>
            <Button
              mih={44}
              variant="light"
              leftSection={<IconChevronLeft size={18} aria-hidden />}
              disabled={from === FIRST_MONDAY}
              onClick={() => changeWeek(addDays(from, -7))}
            >
              Prethodni tjedan
            </Button>
            <Button
              mih={44}
              variant="light"
              rightSection={<IconChevronRight size={18} aria-hidden />}
              disabled={to === LAST_SUNDAY}
              onClick={() => changeWeek(addDays(from, 7))}
            >
              Sljedeći tjedan
            </Button>
          </Group>
        </Paper>

        {query.isPaused && <PausedLoad previousResults={query.data !== undefined} />}
        {query.isPending && !query.isPaused && <PageLoader />}
        {query.isError && !query.isPaused && !query.data && (
          <LoadError
            message="Raspored se nije učitao."
            retry={() => void query.refetch()}
            pending={query.isFetching}
          />
        )}
        {query.isError && !query.isPaused && query.data && (
          <LoadError
            retry={() => void query.refetch()}
            pending={query.isFetching}
            message="Osvježavanje rasporeda nije uspjelo. Prikazani su posljednji poznati podaci."
          />
        )}
        {query.isFetching && query.data && <Text role="status">Osvježavamo raspored…</Text>}

        {query.data?.length === 0 && (
          <Paper withBorder p="md" className={styles.empty}>
            <Stack gap="xs" align="start">
              <Title order={2} size="h3">
                Nema preuzimanja ni povrata
              </Title>
              <Text>Za odabrano razdoblje nema rezervacija.</Text>
              <Popover
                opened={pickerOpened}
                onChange={setPickerOpened}
                position="bottom-start"
                trapFocus
                returnFocus
                middlewares={{ shift: { crossAxis: true } }}
              >
                <Popover.Target>
                  <Button
                    mih={44}
                    variant="light"
                    leftSection={<IconCalendarEvent size={18} aria-hidden />}
                    onClick={() => setPickerOpened((opened) => !opened)}
                  >
                    Promijeni razdoblje
                  </Button>
                </Popover.Target>
                <Popover.Dropdown className={calendarDropdownClass}>
                  <DatePicker
                    // A new week must also reset the displayed month.
                    key={from}
                    {...inlineCalendarProps}
                    role="group"
                    aria-label="Odaberi datum u tjednu"
                    withCellSpacing={false}
                    defaultDate={from}
                    maxDate={LAST_SUNDAY}
                    value={from}
                    getDayProps={(date) => ({ 'data-autofocus': date === from || undefined })}
                    onChange={(value) => {
                      if (!value) return
                      const picked = weekStartFor(value)
                      pickedInCalendar.current = picked !== from
                      changeWeek(picked)
                    }}
                  />
                </Popover.Dropdown>
              </Popover>
            </Stack>
          </Paper>
        )}

        {query.data &&
          days.map(([date, events]) => (
            <section key={date} aria-labelledby={`schedule-day-${date}`} className={styles.day}>
              <Title id={`schedule-day-${date}`} order={2} size="h3">
                {dayHeading(date)}
              </Title>
              <ScheduleEventTable events={events} scheduleFrom={from} />
              <SimpleGrid className={styles.mobileCards} cols={{ base: 1, sm: 2 }} spacing="sm">
                {events.map((event) => (
                  <ScheduleEventCard
                    key={`${event.reservation.id}-${event.type}`}
                    event={event}
                    scheduleFrom={from}
                  />
                ))}
              </SimpleGrid>
            </section>
          ))}
      </Stack>
    </Container>
  )
}
