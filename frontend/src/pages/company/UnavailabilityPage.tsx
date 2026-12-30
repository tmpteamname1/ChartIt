import {
  Alert,
  Button,
  Card,
  EmptyState,
  Group,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { DatePickerInput } from '@mantine/dates'
import { useMediaQuery } from '@mantine/hooks'
import { IconSailboat } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type SubmitEvent } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { authKeys, type CurrentUser } from '../../api/auth'
import { catalogKeys } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  companyKeys,
  createUnavailability,
  getCompanyVessel,
  getUnavailabilities,
  removeCompanyData,
  type ConflictingReservation,
  type Unavailability,
  type UnavailabilityInput,
} from '../../api/company'
import { reservationKeys } from '../../api/reservations'
import { useAuth } from '../../auth/AuthContext'
import { calendarProps } from '../../components/calendarProps'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import { useClearableField } from '../../components/useClearableField'
import { formatDate, formatDateRange } from '../../utils/format'
import { todayInZagreb } from '../../utils/rentalPeriod'
import ForbiddenPage from '../errors/ForbiddenPage'
import styles from './UnavailabilityPage.module.css'

type FieldErrors = Partial<Record<keyof UnavailabilityInput, string>>
type FormError = { title?: string; message: string; conflict?: boolean }

function hasStatus(error: unknown, status: number) {
  return error instanceof ApiError && error.status === status
}

// The status takes the place of the data, so a later network failure cannot show the data again.
type Denied = 403 | 404

function deniedStatus(error: unknown): Denied | null {
  return hasStatus(error, 403) ? 403 : hasStatus(error, 404) ? 404 : null
}

// The edit form keeps the vessel under companyKeys.vessel(id) and does not know about statuses.
const headingKey = (vesselId: number) => [...companyKeys.vessel(vesselId), 'heading'] as const

function nextDay(date: string) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
}

// The server could have saved the period before the response was lost.
function isUncertainOutcome(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500
}

function serverErrors(error: Error, vesselName: string): { fields: FieldErrors; form?: FormError } {
  if (isUncertainOutcome(error)) {
    return {
      fields: {},
      form: {
        message:
          'Ne možemo potvrditi je li razdoblje spremljeno. Unos je sačuvan. Prije ponovnog slanja provjerite popis razdoblja.',
      },
    }
  }
  const { status, code, message, errors, data } = error as ApiError
  if (status === 409 && code === 'period_unavailable') {
    const reservation = data.reservation as ConflictingReservation | undefined
    const range = reservation && formatDateRange(reservation.start_date, reservation.end_date)
    return {
      fields: {},
      form: {
        title: message,
        message: `${range ? `${vesselName} je rezervirana: ${range} ` : ''}Odaberite drugi početak ili kraj.`,
        conflict: true,
      },
    }
  }
  if (status !== 400) {
    return {
      fields: {},
      form: { message: 'Razdoblje nije moguće spremiti. Pokušajte ponovno.' },
    }
  }

  const fields: FieldErrors = {}
  const general: string[] = []
  for (const [field, messages] of Object.entries(errors ?? {})) {
    if (['start_date', 'end_date', 'reason'].includes(field)) {
      fields[field as keyof UnavailabilityInput] = messages.join(' ')
    } else {
      general.push(...messages)
    }
  }
  if (general.length === 0 && Object.keys(fields).length === 0) {
    general.push('Provjerite unesene podatke.')
  }
  return { fields, form: general.length > 0 ? { message: general.join(' ') } : undefined }
}

function PeriodList({ periods }: { periods: Unavailability[] }) {
  if (periods.length === 0) {
    return (
      <Card>
        <Text fw={600}>Nema razdoblja nedostupnosti</Text>
        <Text size="sm" c="dimmed">
          Za ovo plovilo nije unesen servis ni drugi razlog nedostupnosti.
        </Text>
      </Card>
    )
  }

  return (
    <>
      <Card visibleFrom="sm" p={0}>
        <Table tabularNums aria-label="Razdoblja nedostupnosti">
          <Table.Thead bg="blue.0">
            <Table.Tr>
              <Table.Th w="48%">Razlog</Table.Th>
              <Table.Th>Početak</Table.Th>
              <Table.Th>Ponovno dostupno od</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {periods.map((period) => (
              <Table.Tr key={period.id}>
                <Table.Td className={styles.wrap}>{period.reason || '–'}</Table.Td>
                <Table.Td>{formatDate(period.start_date)}</Table.Td>
                <Table.Td>{formatDate(period.end_date)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Card>
      <Stack hiddenFrom="sm" gap="sm">
        {periods.map((period) => (
          <Card
            key={period.id}
            component="article"
            aria-label={formatDateRange(period.start_date, period.end_date)}
          >
            <SimpleGrid cols={2}>
              <div>
                <Text size="xs" c="dimmed">
                  Početak
                </Text>
                <Text fw={600}>{formatDate(period.start_date)}</Text>
              </div>
              <div>
                <Text size="xs" c="dimmed">
                  Ponovno dostupno od
                </Text>
                <Text fw={600}>{formatDate(period.end_date)}</Text>
              </div>
            </SimpleGrid>
            {period.reason && (
              <Text size="sm" mt="xs" className={styles.wrap}>
                {period.reason}
              </Text>
            )}
          </Card>
        ))}
      </Stack>
    </>
  )
}

function PeriodForm({ vesselId, vesselName }: { vesselId: number; vesselName: string }) {
  const client = useQueryClient()
  const { user } = useAuth()
  // A login in another tab can change the owner before the POST finishes.
  const isSameUser = () =>
    user && client.getQueryData<CurrentUser | null>(authKeys.me())?.id === user.id
  const mobile = useMediaQuery('(width < 48em)', undefined, { getInitialValueInEffect: false })
  const formRef = useRef<HTMLFormElement>(null)
  const alertRef = useRef<HTMLDivElement>(null)
  // State updates only on the next render, so a fast second submit needs a synchronous guard.
  const sending = useRef(false)
  const startField = useClearableField<HTMLButtonElement>('Očisti početak')
  const endField = useClearableField<HTMLButtonElement>('Očisti kraj')
  const [start, setStart] = useState<string | null>(null)
  const [end, setEnd] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<FormError | null>(null)
  const [notice, setNotice] = useState('')
  const today = todayInZagreb()
  const earliestEnd = nextDay(start ?? today)

  const save = useMutation({
    mutationFn: (data: UnavailabilityInput) => createUnavailability(vesselId, data),
    // Never queue or repeat a write when the connection drops.
    networkMode: 'always',
    retry: false,
    onSuccess: (period) => {
      if (!isSameUser()) return
      setStart(null)
      setEnd(null)
      setReason('')
      setNotice(`Razdoblje ${formatDateRange(period.start_date, period.end_date)} je dodano.`)
    },
    onError: (error) => {
      if (!isSameUser()) return
      const denied = deniedStatus(error)
      if (denied) {
        // Hide the periods at once. Only a successful refresh can bring them back.
        client.setQueryData(companyKeys.unavailabilities(vesselId), denied)
        if (denied === 403) removeCompanyData(client)
        return
      }
      const { fields, form } = serverErrors(error, vesselName)
      setFieldErrors(fields)
      setFormError(form ?? null)
    },
    onSettled: (_, error) => {
      sending.current = false
      if (!isSameUser()) return
      if (error && !isUncertainOutcome(error) && !deniedStatus(error)) return
      for (const queryKey of [
        companyKeys.unavailabilities(vesselId),
        catalogKeys.all,
        reservationKeys.busyPeriods(vesselId),
        reservationKeys.quotes(vesselId),
      ]) {
        void client.invalidateQueries({ queryKey })
      }
    },
  })
  const busy = save.isPending

  useEffect(() => {
    if (busy) return
    const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
    if (invalid) invalid.focus()
    else if (formError || notice) alertRef.current?.focus()
  }, [fieldErrors, formError, notice, busy])

  function changeDates(nextStart: string | null, nextEnd: string | null) {
    setStart(nextStart)
    // An end on or before the new start cannot be sent, so it must be chosen again.
    setEnd(nextStart && nextEnd && nextEnd <= nextStart ? null : nextEnd)
    setNotice('')
    setFormError(null)
    setFieldErrors(({ reason: reasonError }) => (reasonError ? { reason: reasonError } : {}))
  }

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current || formError?.conflict || !isSameUser()) return
    setNotice('')
    setFormError(null)
    if (!start || !end) {
      setFieldErrors({
        ...(!start && { start_date: 'Odaberite datum početka.' }),
        ...(!end && { end_date: 'Odaberite datum kraja.' }),
      })
      return
    }
    setFieldErrors({})
    if (!navigator.onLine) {
      setFormError({ message: 'Nema internetske veze. Zahtjev nije poslan, a unos je sačuvan.' })
      return
    }
    sending.current = true
    save.mutate({ start_date: start, end_date: end, reason: reason.trim() })
  }

  return (
    <Card>
      <form ref={formRef} className={styles.form} onSubmit={submit} noValidate>
        <Stack>
          <Title order={2} size="h3">
            Dodaj razdoblje nedostupnosti
          </Title>
          <Text size="sm">
            Kraj je prvi dan kada je plovilo ponovno dostupno. Na taj dan može početi novi najam.
          </Text>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <DatePickerInput
              {...calendarProps('Početak', mobile)}
              {...startField}
              placeholder="Početak servisa"
              getDayAriaLabel={formatDate}
              required
              minDate={today}
              defaultDate={start ?? today}
              value={start}
              onChange={(value) => changeDates(value, end)}
              error={fieldErrors.start_date}
              disabled={busy}
            />
            <DatePickerInput
              {...calendarProps('Kraj', mobile)}
              {...endField}
              placeholder="Prvi slobodan dan"
              getDayAriaLabel={formatDate}
              required
              minDate={earliestEnd}
              defaultDate={end ?? earliestEnd}
              value={end}
              onChange={(value) => changeDates(start, value)}
              error={fieldErrors.end_date}
              disabled={busy}
            />
          </SimpleGrid>
          <TextInput
            label="Razlog"
            placeholder="npr. Servis motora"
            value={reason}
            onChange={(event) => {
              setReason(event.currentTarget.value)
              setNotice('')
            }}
            error={fieldErrors.reason}
            disabled={busy}
          />
          {formError && (
            <Alert
              ref={alertRef}
              tabIndex={-1}
              color="red"
              role="alert"
              title={formError.title}
              className={styles.wrap}
            >
              {formError.message}
            </Alert>
          )}
          {notice && (
            <Alert ref={alertRef} tabIndex={-1} color="green" role="status">
              {notice}
            </Alert>
          )}
          <Group justify="flex-end">
            {/* The same dates would only conflict again, so they must be changed first (G-05). */}
            <Button type="submit" loading={busy} disabled={formError?.conflict}>
              Spremi razdoblje
            </Button>
          </Group>
        </Stack>
      </form>
    </Card>
  )
}

function VesselNotFound() {
  return (
    <EmptyState
      icon={<IconSailboat aria-hidden />}
      title="Plovilo nije pronađeno"
      description="Traženi podaci nisu dostupni."
    >
      <Button component={Link} to="/tvrtka/flota">
        Na flotu
      </Button>
    </EmptyState>
  )
}

function VesselUnavailability({ id }: { id: number }) {
  const { search } = useLocation()
  const retry = (count: number, error: Error) =>
    count < 3 && !(error instanceof ApiError && error.status < 500)
  const client = useQueryClient()
  function handleDenied(error: unknown, signal: AbortSignal): Denied {
    const denied = deniedStatus(error)
    if (signal.aborted || !denied) throw error
    if (denied === 403) removeCompanyData(client)
    return denied
  }
  const vessel = useQuery({
    queryKey: headingKey(id),
    queryFn: ({ signal }) =>
      getCompanyVessel(id, signal).catch((error: unknown) => handleDenied(error, signal)),
    retry,
  })
  const periods = useQuery({
    queryKey: companyKeys.unavailabilities(id),
    queryFn: ({ signal }) =>
      getUnavailabilities(id, signal).catch((error: unknown) => handleDenied(error, signal)),
    retry,
  })
  const queries = [vessel, periods]

  if (vessel.data === 403 || periods.data === 403) return <ForbiddenPage />
  if (vessel.data === 404 || periods.data === 404) {
    return (
      <Stack>
        <Title order={1}>Nedostupnost plovila</Title>
        <VesselNotFound />
      </Stack>
    )
  }

  const loaded = vessel.data !== undefined && periods.data !== undefined
  const failed = queries.some(({ isError }) => isError)
  const paused = queries.some(({ isPaused }) => isPaused)

  return (
    <Stack>
      <div>
        <Title order={1}>Nedostupnost plovila</Title>
        <Button component={Link} to={`/tvrtka/flota${search}`} variant="subtle">
          Povratak na flotu
        </Button>
        {vessel.data && (
          <Text fw={600} className={styles.wrap}>
            {vessel.data.name} · {vessel.data.home_port.name}
          </Text>
        )}
      </div>
      {paused && <PausedLoad previousResults={loaded} />}
      {!loaded && !failed && !paused && <PageLoader />}
      {failed && (
        <LoadError
          message={
            loaded
              ? 'Podatke nije moguće osvježiti. Prikazani su posljednji učitani podaci.'
              : undefined
          }
          retry={() => {
            for (const query of queries) if (query.isError) void query.refetch()
          }}
          pending={queries.some(({ isFetching }) => isFetching)}
        />
      )}
      {loaded && (
        <>
          <PeriodList periods={periods.data} />
          <PeriodForm vesselId={id} vesselName={vessel.data.name} />
        </>
      )}
    </Stack>
  )
}

function UnavailabilityPage() {
  const { id = '' } = useParams()
  const { user } = useAuth()
  const vesselId = Number(id)
  if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(vesselId)) {
    return (
      <Stack>
        <Title order={1}>Nedostupnost plovila</Title>
        <VesselNotFound />
      </Stack>
    )
  }
  return <VesselUnavailability key={`${user?.id}-${vesselId}`} id={vesselId} />
}

export default UnavailabilityPage
