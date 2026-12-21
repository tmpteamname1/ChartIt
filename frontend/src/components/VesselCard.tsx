import { Anchor, Box, Card, Group, Stack, Text } from '@mantine/core'
import {
  IconArrowUpRight,
  IconBed,
  IconMapPin,
  IconRulerMeasure,
  IconUsers,
} from '@tabler/icons-react'
import { Link, useLocation, useNavigate } from 'react-router'
import type { MouseEvent } from 'react'
import type { VesselListItem } from '../api/catalog'
import { formatCapacity, formatPrice } from '../utils/format'
import { searchFilters } from '../utils/vesselSearch'
import { VesselImage } from './VesselImage'
import styles from './VesselCard.module.css'

interface VesselCardProps {
  vessel: VesselListItem
  companyPage?: number
  lazy?: boolean
}

const plural = new Intl.PluralRules('hr-HR')
const lengthFormat = new Intl.NumberFormat('hr-HR', { maximumFractionDigits: 2 })

export function VesselCard({ vessel, companyPage, lazy }: VesselCardProps) {
  const { search } = useLocation()
  const navigate = useNavigate()
  const filters = companyPage ? new URLSearchParams() : searchFilters(search)
  filters.set('from', companyPage ? 'company' : 'search')
  if (companyPage && companyPage > 1) filters.set('page', String(companyPage))
  const to = { pathname: `/plovila/${vessel.id}`, search: filters.toString() }

  function openDetails(event: MouseEvent<HTMLAnchorElement>) {
    if (
      companyPage ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return
    // Keep the position on both history entries. The browser Back button and the
    // explicit results link have different destinations in the history stack.
    const resultPosition = { id: vessel.id, top: event.currentTarget.getBoundingClientRect().top }
    const current = window.history.state
    try {
      window.history.replaceState({ ...current, resultPosition }, '')
    } catch {
      // The regular link still works when the browser restricts history updates.
      return
    }
    event.preventDefault()
    void navigate(to, { state: { resultPosition } })
  }

  return (
    <Card className={styles.card} component="article" padding={0}>
      <Box className={styles.media}>
        <VesselImage key={vessel.thumbnail} src={vessel.thumbnail} name={vessel.name} lazy={lazy} />
      </Box>
      <Stack className={styles.content} gap="sm" p="md">
        <div>
          <Group gap="xs" justify="space-between" align="center">
            <Text size="xs" c="blue.8" fw={700} tt="uppercase" lts="0.07em">
              {vessel.category.name}
            </Text>
            <Text component="span" size="sm" c="dimmed" className={styles.fact}>
              <IconMapPin size={16} aria-hidden />
              {vessel.home_port.name}
            </Text>
          </Group>
          <Anchor
            className={styles.vesselLink}
            component={Link}
            to={to}
            onClick={openDetails}
            data-vessel-id={vessel.id}
            display="block"
            fw={700}
            fz="xl"
            mt={4}
            underline="never"
          >
            {vessel.name}
          </Anchor>
        </div>
        <Group gap="sm" fz="sm" c="dimmed">
          {vessel.max_people != null && (
            <span className={styles.fact}>
              <IconUsers size={17} aria-hidden />
              {formatCapacity(vessel.max_people)}
            </span>
          )}
          {vessel.length_m && (
            <span className={styles.fact}>
              <IconRulerMeasure size={17} aria-hidden />
              {lengthFormat.format(Number(vessel.length_m))} m
            </span>
          )}
          {vessel.cabins != null && (
            <span className={styles.fact}>
              <IconBed size={17} aria-hidden />
              {vessel.cabins} {plural.select(vessel.cabins) === 'few' ? 'kabine' : 'kabina'}
            </span>
          )}
        </Group>
        <Stack gap="xs" mt="auto">
          {!companyPage && (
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
          <Group justify="space-between" className={styles.price} gap="xs">
            <Text fw={700} size="lg" c="blue.9">
              {formatPrice(vessel.daily_price)}{' '}
              <Text c="dimmed" component="span" fw={400} size="sm">
                / dan
              </Text>
            </Text>
            <IconArrowUpRight size={21} aria-hidden />
          </Group>
        </Stack>
      </Stack>
    </Card>
  )
}
