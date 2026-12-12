import { ActionIcon, Group, Text, UnstyledButton } from '@mantine/core'
import { useElementSize } from '@mantine/hooks'
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react'
import { useState } from 'react'
import type { BusyPeriod } from '../api/reservations'
import { formatDate, formatDateRange } from '../utils/format'
import { canPickUp, conflict, hasFreeDates, lastReturn } from '../utils/rentalPeriod'
import styles from './RentalPeriodPicker.module.css'

interface RentalPeriodPickerProps {
  today: string
  busy: BusyPeriod[]
  value: BusyPeriod
  onChange: (value: BusyPeriod) => void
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

// #164 should hydrate the draft before mounting (or key the picker by draft).
// An empty end_date represents a pending return selection.
export function RentalPeriodPicker({ today, busy, value, onChange }: RentalPeriodPickerProps) {
  const { start_date: start, end_date: end } = value
  const { ref, width } = useElementSize()
  const narrow = width > 0 && width < 308
  const limit = lastReturn(today)
  // A search may extend beyond the calendar. Only the quote can confirm such a range.
  const inWindow = start >= today && start < limit
  const validStart = inWindow && canPickUp(start, busy)
  const pickupMonth = (inWindow ? start : today).slice(0, 7)
  const [month, setMonth] = useState(pickupMonth)
  const [editingReturn, setEditingReturn] = useState<boolean | null>(null)
  const [blocked, setBlocked] = useState<BusyPeriod | undefined>()
  const returning = validStart && (editingReturn ?? !end)
  const first = new Date(month + '-01')
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  const dates = Array.from({ length }, (_, i) => month + '-' + String(i + 1).padStart(2, '0'))
  const overlap = blocked ?? (end ? conflict(value, busy) : undefined)
  const invalidRange = Boolean(overlap && (end || !validStart))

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
    setBlocked(undefined)
    setEditingReturn(null)
    if (!returning || date <= start) {
      onChange({ start_date: date, end_date: '' })
      return
    }
    const next = { start_date: start, end_date: date }
    const collision = conflict(next, busy)
    if (collision) {
      setBlocked(collision)
      onChange({ ...next, end_date: '' })
      return
    }
    onChange(next)
  }

  function edit(isReturn: boolean) {
    setBlocked(undefined)
    setMonth(isReturn && end && end <= limit ? end.slice(0, 7) : pickupMonth)
    setEditingReturn(isReturn)
  }

  const fields = (
    <div className={styles.fields}>
      <UnstyledButton onClick={() => edit(false)} aria-pressed={!returning}>
        Datum preuzimanja<strong>{formatDate(start) || 'Odaberite datum'}</strong>
      </UnstyledButton>
      <UnstyledButton onClick={() => edit(true)} disabled={!validStart} aria-pressed={returning}>
        Datum povrata<strong>{formatDate(end) || 'Odaberite datum'}</strong>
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
          const returnOnly =
            returning &&
            date > start &&
            occupied &&
            !conflict({ start_date: start, end_date: date }, busy)
          const outside = date < today || date > limit || (date === limit && !returning)
          const disabled = outside || (occupied && !returnOnly)
          const selected =
            date === start || date === end || (date > start && date < end && !invalidRange)
          const activeSelection = selected && !invalidRange
          let status = 'Dostupno'
          if (outside) status = 'Nedostupno'
          else if (returnOnly) status = 'Samo povrat'
          else if (occupied) status = 'Zauzeto'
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
              aria-pressed={activeSelection}
              data-busy={!outside && occupied && !returnOnly && !(date === end && !invalidRange)}
              onClick={() => select(date)}
            >
              {i + 1}
              <span>. {first.getUTCMonth() + 1}.</span>
              <span>{status}</span>
            </UnstyledButton>
          )
        })}
      </div>
      <Group gap="sm" fz="sm">
        <span className={styles.busy}>{!narrow && '× '}Zauzeto</span>
        <span className={styles.selected}>Odabrani termin</span>
      </Group>
      <Text size="sm" c="dimmed">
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
