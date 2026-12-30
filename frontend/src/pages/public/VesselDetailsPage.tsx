import { phoneHref } from '../../utils/phone'
import {
  Anchor,
  Button,
  Container,
  EmptyState,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
  ThemeIcon,
  Title,
} from '@mantine/core'
import {
  IconBed,
  IconBuilding,
  IconCalendarEvent,
  IconChevronLeft,
  IconChevronRight,
  IconExternalLink,
  IconMail,
  IconMapPin,
  IconMapQuestion,
  IconMaximize,
  IconPhone,
  IconRulerMeasure,
  IconSailboat,
  IconUsers,
} from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigationType, useParams } from 'react-router'
import { catalogKeys, getVessel, type VesselDetail } from '../../api/catalog'
import { ApiError } from '../../api/client'
import type { BusyPeriod } from '../../api/reservations'
import { LoadError } from '../../components/LoadError'
import PageLoader from '../../components/PageLoader'
import PortMap from '../../components/PortMap'
import { formatCapacity, formatDateRange, formatPrice } from '../../utils/format'
import { searchPeriod, todayInZagreb } from '../../utils/rentalPeriod'
import { readPublicSelection } from '../../utils/reservationDraft'
import { searchFilters } from '../../utils/vesselSearch'
import { VesselGallery } from './VesselGallery'
import { VesselRental } from './VesselRental'
import styles from './VesselDetailsPage.module.css'

function parseEquipmentItems(raw: string): string[] | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.includes('\n')) {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-*•]\s*/, '').trim())
      .filter(Boolean)
    return lines.length > 1 ? lines : null
  }
  if (trimmed.includes(',') && !/[.!?]/.test(trimmed)) {
    const parts = trimmed
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
    if (parts.length > 1 && parts.every((part) => part.length <= 60)) {
      return parts
    }
  }
  return null
}

function VesselInformation({
  vessel,
  activePeriod,
  originSearch,
  detailsPath,
  detailsSearch,
  reservationDraft,
}: {
  vessel: VesselDetail
  activePeriod: BusyPeriod
  originSearch: string
  detailsPath: string
  detailsSearch: string
  reservationDraft: { vessel: number; start_date: string; end_date: string; services: number[] }
}) {
  const { company, home_port } = vessel
  const [expanded, setExpanded] = useState(false)
  const manufacturerModel = [vessel.manufacturer?.trim(), vessel.model_name?.trim()]
    .filter(Boolean)
    .join(' ')
  const equipmentItems = parseEquipmentItems(vessel.equipment)

  const companyParams = new URLSearchParams()
  if (activePeriod.start_date && activePeriod.end_date) {
    companyParams.set('start_date', activePeriod.start_date)
    companyParams.set('end_date', activePeriod.end_date)
  }

  return (
    <Stack gap="lg" miw={0}>
      <VesselGallery vessel={vessel} />
      <Paper withBorder radius="md" p="md">
        <Title order={2} mb="sm">
          Karakteristike
        </Title>
        <dl className={styles.specifications}>
          <dt>
            <IconSailboat size={18} aria-hidden />
            Kategorija
          </dt>
          <dd>{vessel.category.name}</dd>
          {manufacturerModel && (
            <>
              <dt>
                <IconSailboat size={18} aria-hidden />
                Proizvođač i model
              </dt>
              <dd>{manufacturerModel}</dd>
            </>
          )}
          <dt>
            <IconCalendarEvent size={18} aria-hidden />
            Godina proizvodnje
          </dt>
          <dd>{vessel.year_built}.</dd>
          <dt>
            <IconRulerMeasure size={18} aria-hidden />
            Duljina
          </dt>
          <dd>{Number(vessel.length_m).toLocaleString('hr-HR', { maximumFractionDigits: 2 })} m</dd>
          <dt>
            <IconUsers size={18} aria-hidden />
            Kapacitet
          </dt>
          <dd>{formatCapacity(vessel.max_people)}</dd>
          <dt>
            <IconBed size={18} aria-hidden />
            Kabine
          </dt>
          <dd>{vessel.cabins === 0 ? 'Bez kabina' : vessel.cabins}</dd>
          {vessel.berths != null && (
            <>
              <dt>
                <IconBed size={18} aria-hidden />
                Ležajevi
              </dt>
              <dd>{vessel.berths}</dd>
            </>
          )}
        </dl>
      </Paper>
      <Paper withBorder radius="md" p="md">
        <Stack gap="md">
          <div>
            <Title order={2} mb="xs">
              Oprema
            </Title>
            {equipmentItems ? (
              <ul className={styles.equipmentList}>
                {equipmentItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : vessel.equipment.trim() ? (
              <Text style={{ whiteSpace: 'pre-line' }}>{vessel.equipment.trim()}</Text>
            ) : (
              <Text size="sm" c="dimmed">
                Oprema nije navedena.
              </Text>
            )}
          </div>
          <div>
            <Title order={2} mb="xs">
              Opis
            </Title>
            {vessel.description.trim() ? (
              <Text style={{ whiteSpace: 'pre-line' }}>{vessel.description.trim()}</Text>
            ) : (
              <Text size="sm" c="dimmed">
                Opis nije dostupan.
              </Text>
            )}
          </div>
        </Stack>
      </Paper>
      <Stack gap="xs">
        <Title order={2}>Tvrtka</Title>
        <Paper withBorder radius="md" p="md" className={styles.company}>
          <div className={styles.companyLayout}>
            <Group gap="sm" wrap="nowrap" miw={0}>
              <ThemeIcon size={44} variant="light" radius="md">
                <IconBuilding size={24} aria-hidden />
              </ThemeIcon>
              <Text fw={700} size="lg" className={styles.companyName}>
                {company.name}
              </Text>
            </Group>
            <div className={styles.contacts}>
              <Anchor className={styles.contact} href={`mailto:${company.email}`}>
                <IconMail size={19} aria-hidden />
                <span>{company.email}</span>
              </Anchor>
              <Anchor className={styles.contact} href={phoneHref(company.phone)}>
                <IconPhone size={19} aria-hidden />
                <span>{company.phone}</span>
              </Anchor>
            </div>
            <Button
              component={Link}
              to={{ pathname: `/tvrtke/${company.id}`, search: companyParams.toString() }}
              state={{
                fromVessel: {
                  id: vessel.id,
                  name: vessel.name,
                  pathname: detailsPath,
                  search: detailsSearch,
                  reservationDraft,
                },
                ...(originSearch ? { originSearch } : {}),
              }}
              variant="light"
              className={styles.companyLink}
              rightSection={<IconChevronRight size={17} aria-hidden />}
            >
              Podaci o tvrtki
            </Button>
          </div>
        </Paper>
      </Stack>
      <Stack gap="xs">
        <Title order={2}>Luka preuzimanja</Title>
        <Text>{home_port.name} · mjesto preuzimanja plovila</Text>
        <PortMap key={`${home_port.latitude},${home_port.longitude}`} port={home_port} />
        <Group gap="xs" wrap="wrap">
          <Button
            variant="light"
            leftSection={<IconMaximize size={18} aria-hidden />}
            onClick={() => setExpanded(true)}
          >
            Proširi kartu
          </Button>
          <Anchor
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(home_port.latitude + ',' + home_port.longitude)}`}
            target="_blank"
            rel="noopener noreferrer"
            py="sm"
            mih={44}
            size="sm"
          >
            Otvori u Google kartama{' '}
            <IconExternalLink size={16} aria-hidden style={{ verticalAlign: 'middle' }} />
          </Anchor>
        </Group>
        <Modal
          opened={expanded}
          onClose={() => setExpanded(false)}
          fullScreen
          title={
            <Text span fw={600} lineClamp={1}>
              Luka preuzimanja · {home_port.name}
            </Text>
          }
          closeButtonProps={{ 'aria-label': 'Zatvori kartu', size: 44 }}
        >
          <PortMap port={home_port} interactive />
        </Modal>
      </Stack>
    </Stack>
  )
}

function VesselDetailsPage() {
  const { id } = useParams()
  const { key: locationKey, pathname, search, state } = useLocation()
  const navigationType = useNavigationType()
  const rentalHeading = useRef<HTMLHeadingElement>(null)
  const vesselId = Number(id)
  const today = todayInZagreb()
  const [selectedPeriod, setSelectedPeriod] = useState<BusyPeriod>(() =>
    searchPeriod(new URLSearchParams(search), today),
  )
  const [selectedServices, setSelectedServices] = useState<number[]>([])

  useEffect(() => {
    if (navigationType !== 'POP') window.scrollTo({ top: 0 })
  }, [locationKey, navigationType])

  const valid = /^[1-9]\d*$/.test(id ?? '') && Number.isSafeInteger(vesselId)
  const query = useQuery({
    queryKey: catalogKeys.vessel(vesselId),
    queryFn: ({ signal }) => getVessel(vesselId, signal),
    enabled: valid,
    retry: false,
  })
  const vessel = query.data
  const missing = !valid || (query.error instanceof ApiError && query.error.status === 404)
  const params = new URLSearchParams(search)
  const fromSearch = params.get('from') === 'search'
  const results = fromSearch ? searchFilters(search, today).toString() : ''
  const resumedOrigin =
    params.get('resume') === '1' && valid
      ? (readPublicSelection(vesselId, today)?.originSearch ?? '')
      : ''
  const originSearch: string =
    results || (typeof state?.originSearch === 'string' ? state.originSearch : '') || resumedOrigin
  const fromCompany = params.get('from') === 'company' && vessel && !missing
  const page = Number(params.get('page'))
  const companyParams = new URLSearchParams()
  if (Number.isSafeInteger(page) && page > 1) companyParams.set('page', String(page))
  if (selectedPeriod.start_date && selectedPeriod.end_date) {
    companyParams.set('start_date', selectedPeriod.start_date)
    companyParams.set('end_date', selectedPeriod.end_date)
  }
  const hasSelectedPeriod = Boolean(selectedPeriod.start_date && selectedPeriod.end_date)
  // Two visits to the same URL can have different saved selections.
  const rentalKey = `rental-${vesselId}-${locationKey}`

  return (
    <Container className={styles.page} size="lg" px={0}>
      <Stack gap="md">
        {fromCompany ? (
          <Anchor
            component={Link}
            to={{ pathname: `/tvrtke/${vessel.company.id}`, search: companyParams.toString() }}
            state={{
              resultPosition: state?.resultPosition ?? { id: vesselId },
              ...(originSearch ? { originSearch } : {}),
            }}
            py="xs"
            w="fit-content"
            mih={44}
          >
            <Group gap={4} wrap="nowrap">
              <IconChevronLeft size={17} aria-hidden />
              Natrag na tvrtku
            </Group>
          </Anchor>
        ) : (
          <Anchor
            component={Link}
            to={{ pathname: '/', search: results }}
            state={
              fromSearch ? { resultPosition: state?.resultPosition ?? { id: vesselId } } : null
            }
            py="xs"
            w="fit-content"
            mih={44}
          >
            <Group gap={4} wrap="nowrap">
              <IconChevronLeft size={17} aria-hidden />
              {fromSearch ? 'Natrag na rezultate' : 'Natrag na pretragu'}
            </Group>
          </Anchor>
        )}
        {missing ? (
          <EmptyState icon={<IconMapQuestion aria-hidden="true" />}>
            <EmptyState.Title order={1}>Plovilo nije dostupno.</EmptyState.Title>
            <Button component={Link} to="/">
              Pretraži plovila
            </Button>
          </EmptyState>
        ) : query.isPending ? (
          <>
            <Title order={1}>Detalji plovila</Title>
            <PageLoader />
          </>
        ) : !vessel ? (
          <>
            <Title order={1}>Detalji plovila</Title>
            <LoadError retry={query.refetch} pending={query.isFetching} />
          </>
        ) : (
          <>
            {query.isRefetchError && <LoadError retry={query.refetch} pending={query.isFetching} />}
            <Group justify="space-between" gap="sm" align="flex-start" wrap="wrap">
              <div className={styles.titleBlock}>
                <Title order={1} mb={4}>
                  {vessel.name}
                </Title>
                <Text c="dimmed">
                  <IconMapPin size={16} aria-hidden style={{ verticalAlign: 'middle' }} />{' '}
                  {vessel.home_port.name} · {vessel.category.name}
                </Text>
              </div>
              <Group justify="space-between" gap="xs" wrap="wrap" className={styles.rate}>
                <div>
                  <Text size="xl" fw={700} c="blue.9">
                    {formatPrice(vessel.daily_price)}{' '}
                    <Text span size="sm" c="dimmed">
                      / dan
                    </Text>
                  </Text>
                  {hasSelectedPeriod && (
                    <Text size="sm" c="dimmed">
                      {formatDateRange(selectedPeriod.start_date, selectedPeriod.end_date)}
                    </Text>
                  )}
                </div>
                <Button
                  hiddenFrom="md"
                  leftSection={<IconCalendarEvent size={18} aria-hidden />}
                  onClick={() => {
                    rentalHeading.current?.focus({ preventScroll: true })
                    rentalHeading.current?.scrollIntoView()
                  }}
                >
                  {hasSelectedPeriod ? 'Termin i cijena' : 'Odaberi termin'}
                </Button>
              </Group>
            </Group>
            <div className={styles.columns}>
              <VesselInformation
                key={`information-${vessel.id}`}
                vessel={vessel}
                activePeriod={selectedPeriod}
                originSearch={originSearch}
                detailsPath={pathname}
                detailsSearch={search}
                reservationDraft={{
                  vessel: vessel.id,
                  start_date: selectedPeriod.start_date,
                  end_date: selectedPeriod.end_date,
                  services: selectedServices,
                }}
              />
              <VesselRental
                headingRef={rentalHeading}
                key={rentalKey}
                vesselId={vessel.id}
                vesselName={vessel.name}
                portName={vessel.home_port.name}
                dailyPrice={vessel.daily_price}
                originSearch={originSearch}
                onPeriodChange={setSelectedPeriod}
                onServicesChange={setSelectedServices}
              />
            </div>
          </>
        )}
      </Stack>
    </Container>
  )
}

export default VesselDetailsPage
