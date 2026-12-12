import { Anchor, Box, Card, Group, Stack, Text } from '@mantine/core'
import { Link, useLocation } from 'react-router'
import type { VesselListItem } from '../api/catalog'
import { formatCapacity, formatPrice } from '../utils/format'
import { searchFilters } from '../utils/vesselSearch'
import { VesselImage } from './VesselImage'
import styles from './VesselCard.module.css'

interface VesselCardProps {
  vessel: VesselListItem
  showCompany?: boolean
}

export function VesselCard({ vessel, showCompany = true }: VesselCardProps) {
  const { pathname, search } = useLocation()
  const filters = searchFilters(pathname === '/' ? search : '')
  if (filters.size) filters.set('from', 'search')

  return (
    <Card className={styles.card} component="article" padding="sm" radius="md" withBorder>
      <Box className={styles.media}>
        <VesselImage key={vessel.thumbnail} src={vessel.thumbnail} name={vessel.name} />
      </Box>

      <Stack className={styles.content} gap="xs" mt="md">
        <div>
          <Text c="dimmed" size="xs">
            {vessel.category.name} · {vessel.home_port.name}
          </Text>

          <Anchor
            className={styles.vesselLink}
            component={Link}
            to={{ pathname: `/plovila/${vessel.id}`, search: filters.toString() }}
            display="block"
            fw={700}
            fz="lg"
            mt={4}
            underline="never"
          >
            {vessel.name}
          </Anchor>
        </div>

        {showCompany && (
          <Anchor
            className={styles.companyLink}
            component={Link}
            to={`/tvrtke/${vessel.company.id}`}
            size="sm"
            w="fit-content"
          >
            {vessel.company.name} <span aria-hidden="true">›</span>
          </Anchor>
        )}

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
