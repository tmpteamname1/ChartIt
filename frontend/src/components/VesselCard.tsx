import { Box, Card, Group, Stack, Text } from '@mantine/core'
import { Link, useLocation } from 'react-router'
import { VesselImage } from './VesselImage'
import type { VesselListItem } from '../api/catalog'
import { formatCapacity, formatPrice } from '../utils/format'
import { searchFilters } from '../utils/vesselSearch'
import styles from './VesselCard.module.css'

interface VesselCardProps {
  vessel: VesselListItem
}

export function VesselCard({ vessel }: VesselCardProps) {
  const { pathname, search } = useLocation()
  const filters = searchFilters(pathname === '/' ? search : '')
  if (filters.size) filters.set('from', 'search')

  return (
    <Card
      className={styles.card}
      component={Link}
      to={{ pathname: `/plovila/${vessel.id}`, search: filters.toString() }}
      padding="sm"
      radius="md"
      withBorder
    >
      <Box className={styles.media}>
        <VesselImage key={vessel.thumbnail} src={vessel.thumbnail} name={vessel.name} />
      </Box>

      <Stack className={styles.content} gap="xs" mt="md">
        <div>
          <Text c="dimmed" size="xs">
            {vessel.category.name} · {vessel.home_port.name}
          </Text>

          <Text fw={700} mt={4} size="lg">
            {vessel.name}
          </Text>
        </div>

        <Text c="dimmed" size="sm">
          {vessel.company.name}
        </Text>

        <Group justify="space-between" mt="auto" wrap="nowrap">
          <Text size="sm">{formatCapacity(vessel.max_people)}</Text>

          <Text fw={700} ta="right">
            {formatPrice(vessel.daily_price)}{' '}
            <Text c="dimmed" component="span" fw={400} size="xs">
              / dan
            </Text>
          </Text>
        </Group>
      </Stack>
    </Card>
  )
}
