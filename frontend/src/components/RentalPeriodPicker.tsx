import { ActionIcon, Group, Text, UnstyledButton } from '@mantine/core'
import { useElementSize } from '@mantine/hooks'
import { IconArrowBackUp, IconChevronLeft, IconChevronRight } from '@tabler/icons-react'
import { useId, useState } from 'react'
import type { BusyPeriod } from '../api/reservations'
import { formatDate, formatDateRange } from '../utils/format'
import { canPickUp, conflict, hasFreeDates, lastReturn } from '../utils/rentalPeriod'
import styles from './RentalPeriodPicker.module.css'

interface RentalPeriodPickerProps {
  today: string
  busy: BusyPeriod[]
  value: BusyPeriod
  onChange: (value: BusyPeriod) => void
  startError?: string
  endError?: string
}

const monthLabel = new Intl.DateTimeFormat('hr-HR', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})

function shiftMonth(month: string, offset: number) {
  const date = new Date(month + '-01')
  date.setUTCMonth(date.getUTCMonth() + offset)
  return date.toISOString().slice(0, 7)
}

// Initialize the period before mounting so the calendar opens on the selected month.
// An empty end_date represents a pending return selection.
export function RentalPeriodPicker({
  today,
  busy,
  value,
  onChange,
  startError,
  endError,
}: RentalPeriodPickerProps) {
  const { start_date: start, end_date: end } = value
  const fieldId = useId()
  const { ref, width } = useElementSize()
  const narrow = width > 0 && width < 308
  const limit = lastReturn(today)
  // A search may extend beyond the calendar. Only the quote can confirm such a range.
  const inWindow = start >= today && start < limit
  const validStart = inWindow && canPickUp(start, busy)
  const pickupMonth = (inWindow ? start : today).slice(0, 7)
  const [month, setMonth] = useState(pickupMonth)
  const [editingReturn, setEditingReturn] = useState<boolean | null>(null)
  const returning = validStart && (editingReturn ?? !end)
  const first = new Date(month + '-01')
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  const dates = Array.from({ length }, (_, i) => month + '-' + String(i + 1).padStart(2, '0'))
  const overlap = end ? conflict(value, busy) : undefined

  if (!hasFreeDates(today, busy)) {
    return (
      <div ref={ref} role="status">
        <Text fw={600}>Nema slobodnih termina</Text>
        <Text>U prikazanom razdoblju nema slobodnih termina.</Text>
        {end && <Text>Odabrani termin: {formatDateRange(start, end)}</Text>}
      </div>
    )
  }

  function select(date: string) {
    setEditingReturn(null)
    onChange(
      returning && date > start
        ? { start_date: start, end_date: date }
        : { start_date: date, end_date: '' },
    )
  }

  function edit(isReturn: boolean) {
    setMonth(isReturn && end && end <= limit ? end.slice(0, 7) : pickupMonth)
    setEditingReturn(isReturn)
  }

  const fields = (
    <div className={styles.fields}>
      <UnstyledButton
        onClick={() => edit(false)}
        aria-pressed={!returning}
        aria-invalid={!!startError}
        aria-describedby={startError ? fieldId + '-start' : undefined}
      >
        Datum preuzimanja<strong>{formatDate(start) || 'Odaberite datum'}</strong>
        {startError && (
          <Text id={fieldId + '-start'} component="span" c="red.8" size="sm" role="alert">
            {startError}
          </Text>
        )}
      </UnstyledButton>
      <UnstyledButton
        onClick={() => edit(true)}
        disabled={!validStart}
        aria-pressed={returning}
        aria-invalid={!!endError}
        aria-describedby={endError ? fieldId + '-end' : undefined}
      >
        Datum povrata<strong>{formatDate(end) || 'Odaberite datum'}</strong>
        {endError && (
          <Text id={fieldId + '-end'} component="span" c="red.8" size="sm" role="alert">
            {endError}
          </Text>
        )}
      </UnstyledButton>
    </div>
  )

  return (
    <div ref={ref} className={styles.picker}>
      {narrow && fields}
      {narrow && <Text size="sm">Odaberite polje pa datum s popisa.</Text>}
      <Group justify="space-between" gap={4} wrap="nowrap">
        <ActionIcon
          size={44}
          variant="subtle"
          aria-label="Prethodni mjesec"
          disabled={month <= today.slice(0, 7)}
          onClick={() => setMonth(shiftMonth(month, -1))}
        >
          <IconChevronLeft />
        </ActionIcon>
        <Text className={styles.month} fw={600} aria-live="polite">
          {monthLabel.format(first)}
        </Text>
        <ActionIcon
          size={44}
          variant="subtle"
          aria-label="Sljedeći mjesec"
          disabled={month >= limit.slice(0, 7)}
          onClick={() => setMonth(shiftMonth(month, 1))}
        >
          <IconChevronRight />
        </ActionIcon>
      </Group>
      <div className={styles.days}>
        {['Po', 'Ut', 'Sr', 'Če', 'Pe', 'Su', 'Ne'].map((day) => (
          <span key={day} aria-hidden>
            {day}
          </span>
        ))}
        {dates.map((date, i) => {
          if (narrow && (date < today || date > limit)) return null
          const occupied = !canPickUp(date, busy)
          const isReturn = returning && date > start
          const crossesBooking =
            isReturn && Boolean(conflict({ start_date: start, end_date: date }, busy))
          const outside = date < today || date > limit || (date === limit && !returning)
          const disabled = outside || (isReturn ? crossesBooking : occupied)
          const activeSelection = !overlap && (date === start || (date > start && date <= end))
          const inRange = activeSelection && date !== start && date !== end
          const returnOnly =
            isReturn && !disabled && !activeSelection && (occupied || date === limit)
          let status = 'Dostupno'
          if (outside) status = 'Nedostupno'
          else if (returnOnly) status = 'Samo povrat'
          else if (occupied) status = 'Zauzeto'
          else if (crossesBooking) status = 'Nedostupno'
          if (activeSelection)
            status =
              date === start ? 'Preuzimanje' : date === end ? 'Povrat' : 'U odabranom terminu'
          return (
            <UnstyledButton
              key={date}
              className={styles.day}
              style={i === 0 ? { gridColumnStart: ((first.getUTCDay() + 6) % 7) + 1 } : undefined}
              disabled={disabled}
              aria-label={formatDate(date) + ' · ' + status}
              aria-current={date === today ? 'date' : undefined}
              aria-pressed={activeSelection}
              data-in-range={inRange}
              data-return-only={returnOnly}
              title={returnOnly ? status : undefined}
              data-busy={!outside && occupied && !returnOnly && !activeSelection}
              onClick={() => select(date)}
            >
              {narrow ? formatDate(date) : i + 1}
              {!narrow && returnOnly && <IconArrowBackUp size={16} stroke={2.25} aria-hidden />}
              {narrow && ' · '}
              <span>{status}</span>
            </UnstyledButton>
          )
        })}
      </div>
      <Group gap="md" fz="sm">
        <span className={styles.busy}>Zauzeto</span>
        <span className={styles.selected}>Odabrani termin</span>
        {!narrow && returning && (
          <span className={styles.returnLegend}>
            <IconArrowBackUp size={16} stroke={2.25} aria-hidden />
            Samo povrat
          </span>
        )}
      </Group>
      <Text
        size="sm"
        c="dimmed"
        pt="xs"
        style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}
      >
        Dan povrata može biti dan preuzimanja sljedećeg najma.
      </Text>
      {!narrow && fields}
      {overlap && (
        <Text role="alert" c="red.8">
          Termin nije dostupan. Plovilo je zauzeto{' '}
          {formatDateRange(overlap.start_date, overlap.end_date)} Odaberite drugi termin.
        </Text>
      )}
    </div>
  )
}
