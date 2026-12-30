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
import { Link, useLocation, useSearchParams } from 'react-router'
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
  return 'Čeka evidenciju'
}

function customerName(event: ScheduleEvent) {
  const { first_name, last_name, email } = event.reservation.customer
  return [first_name, last_name].filter(Boolean).join(' ') || email
}

function ReservationLink({ id, scheduleFrom }: { id: number; scheduleFrom: string }) {
  return (
    <Button
      component={Link}
      to={`/tvrtka/rezervacije/${id}?scheduleFrom=${scheduleFrom}#primopredaja`}
      variant="subtle"
      className={styles.open}
      rightSection={<span aria-hidden="true">→</span>}
      mih={44}
      aria-label={`Otvori rezervaciju #${id}`}
    >
      Otvori #{id}
    </Button>
  )
}

function EventInfo({ event }: { event: ScheduleEvent }) {
  const pickup = event.type === 'pickup'
  return (
    <div>
      <Text fw={700}>{eventName(event.type)}</Text>
      <Text size="sm" c="dimmed">
        {eventStatus(event)}
      </Text>
      <Text size="sm">
        {pickup ? 'Povrat' : 'Početak'}{' '}
        {formatDate(pickup ? event.reservation.end_date : event.reservation.start_date)}
      </Text>
    </div>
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
      <EventInfo event={event} />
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
    </Card>
  )
}

function WeekEvents({
  days,
  from,
  to,
}: {
  days: [string, ScheduleEvent[]][]
  from: string
  to: string
}) {
  const today = todayInZagreb()
  function heading(date: string) {
    return `${date === today ? 'Danas · ' : ''}${dayHeading(date)}${from.slice(0, 4) !== to.slice(0, 4) ? ' ' + date.slice(0, 4) + '.' : ''}`
  }

  return (
    <>
      <Table className={styles.desktopTable} aria-label="Tjedni raspored">
        <Table.Thead>
          <Table.Tr>
            {['Događaj', 'Plovilo', 'Korisnik', 'Luka', 'Rezervacija'].map((label) => (
              <Table.Th key={label} scope="col">
                {label}
              </Table.Th>
            ))}
          </Table.Tr>
        </Table.Thead>
        {days.map(([date, events]) => (
          <Table.Tbody key={date}>
            <Table.Tr>
              <Table.Th scope="rowgroup" colSpan={5} className={styles.day}>
                <Title order={2} size="h3">
                  {heading(date)}
                </Title>
              </Table.Th>
            </Table.Tr>
            {events.map((event) => (
              <Table.Tr key={`${event.reservation.id}-${event.type}`}>
                <Table.Td>
                  <EventInfo event={event} />
                </Table.Td>
                <Table.Td>{event.reservation.vessel.name}</Table.Td>
                <Table.Td>{customerName(event)}</Table.Td>
                <Table.Td>{event.reservation.vessel.home_port.name}</Table.Td>
                <Table.Td>
                  <ReservationLink id={event.reservation.id} scheduleFrom={from} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        ))}
      </Table>
      {days.map(([date, events]) => (
        <section key={date} aria-labelledby={`schedule-day-${date}`} className={styles.mobileCards}>
          <Title id={`schedule-day-${date}`} order={2} size="h3">
            {heading(date)}
          </Title>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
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
    </>
  )
}

export default function SchedulePage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [pickerOpened, setPickerOpened] = useState(false)
  const periodRef = useRef<HTMLDivElement>(null)
  const pickedInCalendar = useRef(false)
  const queryClient = useQueryClient()
  const requestedFrom = searchParams.get('from')
  const invalidLink = useLocation().state?.invalidScheduleDate === true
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
      setSearchParams(nextParams, {
        replace: true,
        state: { invalidScheduleDate: requestedFrom !== null && !isDate(requestedFrom) },
      })
    }
  }, [from, requestedFrom, searchParams, setSearchParams])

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
        <Title order={1} style={{ overflowWrap: 'anywhere' }}>
          Raspored preuzimanja i povrata
        </Title>

        {invalidLink && (
          <Text role="status">Datum u poveznici nije valjan. Prikazan je tekući tjedan.</Text>
        )}
        <Paper withBorder p="md">
          <Group className={styles.weekControls} justify="space-between" align="center" gap="sm">
            <div ref={periodRef} tabIndex={-1} className={styles.weekRange}>
              <Text fw={600}>Razdoblje</Text>
              <Text>{formatDateRange(from, to)}</Text>
            </div>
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
              <Text>
                Prikazuju se samo dani preuzimanja i povrata. Plovilo može biti u najmu cijeli
                tjedan.
              </Text>
            </Stack>
          </Paper>
        )}

        {days.length > 0 && <WeekEvents days={days} from={from} to={to} />}
      </Stack>
    </Container>
  )
}
