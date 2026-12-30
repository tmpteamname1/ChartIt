import { ActionIcon, Button, Group, Text, UnstyledButton } from '@mantine/core'
import { IconArrowBackUp, IconChevronLeft, IconChevronRight } from '@tabler/icons-react'
import { useId, useMemo, useState } from 'react'
import type { BusyPeriod } from '../api/reservations'
import { formatDate, formatDateRange } from '../utils/format'
import {
  canPickUp,
  conflict,
  extendedLimit,
  firstFreePickupDate,
  hasFreeDates,
} from '../utils/rentalPeriod'
import styles from './RentalPeriodPicker.module.css'

interface RentalPeriodPickerProps {
  today: string
  busy: BusyPeriod[]
  value: BusyPeriod
  onChange: (value: BusyPeriod) => void
  startError?: string
  endError?: string
  maxDate?: string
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

function buildMonthOptions(startMonth: string, endMonth: string) {
  const options: { value: string; label: string }[] = []
  let current = startMonth
  let guard = 0
  while (current <= endMonth && guard < 120) {
    const label = monthLabel.format(new Date(current + '-01'))
    options.push({ value: current, label: label.charAt(0).toUpperCase() + label.slice(1) })
    current = shiftMonth(current, 1)
    guard += 1
  }
  return options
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
  maxDate,
}: RentalPeriodPickerProps) {
  const { start_date: start, end_date: end } = value
  const fieldId = useId()
  const limit = maxDate ?? extendedLimit(today, value)
  const inWindow = start >= today && start < limit
  const validStart = inWindow && canPickUp(start, busy)
  const pickupMonth = (inWindow ? start : today).slice(0, 7)
  const [month, setMonth] = useState(pickupMonth)
  const [editingReturn, setEditingReturn] = useState<boolean | null>(null)
  const returning = validStart && (editingReturn ?? !end)
  const startMonth = today.slice(0, 7)
  const endMonth = limit.slice(0, 7)
  const clampedMonth = month < startMonth ? startMonth : month > endMonth ? endMonth : month
  const first = new Date(clampedMonth + '-01')
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  const dates = Array.from(
    { length },
    (_, i) => clampedMonth + '-' + String(i + 1).padStart(2, '0'),
  )
  const overlap = end ? conflict(value, busy) : undefined
  const monthOptions = useMemo(
    () => buildMonthOptions(startMonth, endMonth),
    [startMonth, endMonth],
  )
  const monthHasFreePickup = dates.some(
    (date) => date >= today && date < limit && canPickUp(date, busy),
  )
  const nextFreeDate =
    !returning && !monthHasFreePickup ? firstFreePickupDate(today, busy, limit) : null

  if (!hasFreeDates(today, busy, limit)) {
    return (
      <div role="status">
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
    <div className={styles.picker}>
      <Group justify="space-between" gap={4} wrap="nowrap" className={styles.navRow}>
        <ActionIcon
          size={44}
          variant="subtle"
          aria-label="Prethodni mjesec"
          disabled={clampedMonth <= startMonth}
          onClick={() => setMonth(shiftMonth(clampedMonth, -1))}
        >
          <IconChevronLeft />
        </ActionIcon>
        <div className={styles.monthControl}>
          <select
            className={styles.monthSelect}
            aria-label="Odaberi mjesec"
            value={clampedMonth}
            onChange={(event) => setMonth(event.currentTarget.value)}
          >
            {monthOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <Text className={styles.month} fw={600} aria-live="polite">
            {monthLabel.format(first)}
          </Text>
        </div>
        <ActionIcon
          size={44}
          variant="subtle"
          aria-label="Sljedeći mjesec"
          disabled={clampedMonth >= endMonth}
          onClick={() => setMonth(shiftMonth(clampedMonth, 1))}
        >
          <IconChevronRight />
        </ActionIcon>
      </Group>
      {nextFreeDate && (
        <Group justify="space-between" gap="xs" className={styles.noFreeInMonth} role="status">
          <Text size="sm">U ovom mjesecu nema slobodnog dana za početak najma.</Text>
          <Button variant="light" size="xs" onClick={() => setMonth(nextFreeDate.slice(0, 7))}>
            Prvi slobodni dan
          </Button>
        </Group>
      )}
      <div className={styles.daysWrap}>
        <div className={styles.days}>
          {['Po', 'Ut', 'Sr', 'Če', 'Pe', 'Su', 'Ne'].map((day) => (
            <span key={day} aria-hidden className={styles.weekday}>
              {day}
            </span>
          ))}
          {dates.map((date, i) => {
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
                data-outside={outside || undefined}
                title={returnOnly ? status : undefined}
                data-busy={!outside && occupied && !returnOnly && !activeSelection}
                onClick={() => select(date)}
              >
                {i + 1}
                {returnOnly && <IconArrowBackUp size={14} stroke={2.25} aria-hidden />}
              </UnstyledButton>
            )
          })}
        </div>
      </div>
      <Group gap="md" fz="sm" className={styles.legend}>
        <span className={styles.busy}>Zauzeto</span>
        <span className={styles.selected}>Odabrani termin</span>
        <span className={styles.todayLegend}>Danas</span>
        <span className={styles.unavailableLegend}>Nedostupno</span>
        {returning && (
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
      {fields}
      {overlap && (
        <Text role="alert" c="red.8">
          Termin nije dostupan. Plovilo je zauzeto{' '}
          {formatDateRange(overlap.start_date, overlap.end_date)} Odaberite drugi termin.
        </Text>
      )}
    </div>
  )
}
