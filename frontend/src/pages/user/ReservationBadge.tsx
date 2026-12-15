import { Badge } from '@mantine/core'
import { RESERVATION_STATUS_LABELS, type ReservationStatus } from '../../api/reservations'

const colors = {
  REQUESTED: 'blue',
  CONFIRMED: 'teal',
  REJECTED: 'red',
  CANCELLED: 'gray',
  COMPLETED: 'indigo',
}

export function ReservationBadge({ status }: { status: ReservationStatus }) {
  return (
    <Badge
      size="lg"
      variant="light"
      color={colors[status]}
      bg={status === 'CONFIRMED' ? 'teal.0' : undefined}
      c={`${colors[status]}.9`}
      tt="none"
      miw="max-content"
    >
      {RESERVATION_STATUS_LABELS[status]}
    </Badge>
  )
}
