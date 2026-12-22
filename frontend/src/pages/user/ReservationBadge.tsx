import { Badge } from '@mantine/core'
import {
  IconCalendarCheck,
  IconCircleCheck,
  IconCircleMinus,
  IconCircleX,
  IconClock,
} from '@tabler/icons-react'
import { RESERVATION_STATUS_LABELS, type ReservationStatus } from '../../api/reservations'

const statuses = {
  REQUESTED: { color: 'blue', icon: IconClock },
  CONFIRMED: { color: 'teal', icon: IconCircleCheck },
  REJECTED: { color: 'red', icon: IconCircleX },
  CANCELLED: { color: 'gray', icon: IconCircleMinus },
  COMPLETED: { color: 'indigo', icon: IconCalendarCheck },
}

export function ReservationBadge({
  status,
  showLabel = false,
}: {
  status: ReservationStatus
  showLabel?: boolean
}) {
  const { color, icon: Icon } = statuses[status]
  return (
    <Badge
      size="lg"
      variant="light"
      color={color}
      bg={`${color}.0`}
      c={`${color}.9`}
      tt="none"
      miw="max-content"
      leftSection={<Icon size={15} aria-hidden />}
    >
      {showLabel && 'Status: '}
      {RESERVATION_STATUS_LABELS[status]}
    </Badge>
  )
}
