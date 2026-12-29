import { Anchor, Box, Card, Group, Stack, Text } from '@mantine/core'
import {
  IconBed,
  IconChevronRight,
  IconMapPin,
  IconRulerMeasure,
  IconUsers,
} from '@tabler/icons-react'
import { Link, useLocation, useNavigate } from 'react-router'
import type { MouseEvent } from 'react'
import type { VesselListItem } from '../api/catalog'
import { formatCapacity, formatPrice } from '../utils/format'
import { cents, rentalDays } from '../utils/quote'
import { periodDays, searchPeriod, todayInZagreb } from '../utils/rentalPeriod'
import { searchFilters } from '../utils/vesselSearch'
import { VesselImage } from './VesselImage'
import styles from './VesselCard.module.css'

interface VesselCardProps {
  vessel: VesselListItem
  companyPage?: number
  originSearch?: string
  lazy?: boolean
}

const plural = new Intl.PluralRules('hr-HR')
const lengthFormat = new Intl.NumberFormat('hr-HR', { maximumFractionDigits: 2 })

function formatCents(totalCents: bigint): string {
  return formatPrice(`${totalCents / 100n}.${String(totalCents % 100n).padStart(2, '0')}`)
}

export function VesselCard({ vessel, companyPage, originSearch, lazy }: VesselCardProps) {
  const { search, state } = useLocation()
  const navigate = useNavigate()
  const today = todayInZagreb()
  const activePeriod = searchPeriod(new URLSearchParams(search), today)
  const stayDays =
    activePeriod.start_date && activePeriod.end_date
      ? periodDays(activePeriod.start_date, activePeriod.end_date)
      : 0
  const stayEstimate =
    stayDays > 0 ? formatCents(cents(vessel.daily_price) * BigInt(stayDays)) : null

  const filters = companyPage ? new URLSearchParams() : searchFilters(search, today)
  if (companyPage && activePeriod.start_date && activePeriod.end_date) {
    filters.set('start_date', activePeriod.start_date)
    filters.set('end_date', activePeriod.end_date)
  }
  filters.set('from', companyPage ? 'company' : 'search')
  if (companyPage && companyPage > 1) filters.set('page', String(companyPage))
  const to = { pathname: `/plovila/${vessel.id}`, search: filters.toString() }

  const companyParams = new URLSearchParams()
  if (activePeriod.start_date && activePeriod.end_date) {
    companyParams.set('start_date', activePeriod.start_date)
    companyParams.set('end_date', activePeriod.end_date)
  }
  const companyTo = {
    pathname: `/tvrtke/${vessel.company.id}`,
    search: companyParams.toString(),
  }
  const cardOriginSearch = companyPage ? originSearch : searchFilters(search, today).toString()

  function openDetails(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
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
    const draft =
      companyPage && state?.fromVessel?.id === vessel.id ? state.fromVessel.reservationDraft : null
    void navigate(to, {
      state: {
        resultPosition,
        ...(cardOriginSearch ? { originSearch: cardOriginSearch } : {}),
        ...(draft ? { reservationDraft: draft } : {}),
      },
    })
  }

  return (
    <Card className={styles.card} component="article" padding={0}>
      <Box className={styles.media}>
        <VesselImage key={vessel.thumbnail} src={vessel.thumbnail} name={vessel.name} lazy={lazy} />
      </Box>
      <Stack className={styles.content} gap="xs" p="md">
        <div className={styles.summary}>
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
              {vessel.name} <IconChevronRight size={18} aria-hidden className={styles.arrow} />
            </Anchor>
          </div>
          <div className={styles.priceBlock}>
            <Text fw={700} size="lg" c="blue.9">
              {formatPrice(vessel.daily_price)}{' '}
              <Text c="dimmed" component="span" fw={400} size="sm">
                / dan
              </Text>
            </Text>
            {stayEstimate && (
              <Text size="xs" c="dimmed">
                {rentalDays(stayDays)} bez dodataka: {stayEstimate}
              </Text>
            )}
          </div>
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
          {vessel.cabins != null &&
            (vessel.cabins === 0 ? (
              <span>Bez kabina</span>
            ) : (
              <span className={styles.fact}>
                <IconBed size={17} aria-hidden />
                {vessel.cabins} {plural.select(vessel.cabins) === 'few' ? 'kabine' : 'kabina'}
              </span>
            ))}
        </Group>
        {!companyPage && (
          <Anchor
            className={styles.companyLink}
            component={Link}
            to={companyTo}
            state={
              cardOriginSearch
                ? { from: 'search', originSearch: cardOriginSearch }
                : { from: 'search' }
            }
            size="sm"
            underline="always"
            w="fit-content"
            title={vessel.company.name}
          >
            <span className={styles.companyName}>{vessel.company.name}</span>
          </Anchor>
        )}
      </Stack>
    </Card>
  )
}
