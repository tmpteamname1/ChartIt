import { Paper, Text } from '@mantine/core'
import type { CompanyReservation } from '../../api/reservations'
import { formatDateRange } from '../../utils/format'

export function DecisionSummary({ reservation }: { reservation: CompanyReservation }) {
  const { id, vessel, customer, start_date, end_date } = reservation
  return (
    <Paper bg="blue.0" p="sm" style={{ overflowWrap: 'anywhere' }}>
      <Text fw={700}>
        <span style={{ whiteSpace: 'nowrap' }}>#{id}</span> · {vessel.name}
      </Text>
      <Text>{formatDateRange(start_date, end_date)}</Text>
      <Text>
        {customer.first_name} {customer.last_name}
      </Text>
      <Text c="dimmed" size="sm">
        {customer.email}
      </Text>
    </Paper>
  )
}
