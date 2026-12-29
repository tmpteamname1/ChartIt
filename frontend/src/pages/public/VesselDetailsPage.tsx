import { phoneHref } from '../../utils/phone'
import {
  Alert,
  Anchor,
  Button,
  Container,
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
  IconChevronLeft,
  IconRulerMeasure,
  IconSailboat,
  IconUsers,
  IconMail,
  IconPhone,
  IconChevronRight,
  IconCalendarEvent,
  IconMapPin,
  IconMaximize,
  IconExternalLink,
} from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigationType, useParams } from 'react-router'
import { catalogKeys, getVessel, type VesselDetail } from '../../api/catalog'
import { ApiError } from '../../api/client'
import PageLoader from '../../components/PageLoader'
import PortMap from '../../components/PortMap'
import { formatCapacity, formatPrice } from '../../utils/format'
import { searchFilters } from '../../utils/vesselSearch'
import { LoadError } from '../../components/LoadError'
import { VesselGallery } from './VesselGallery'
import { VesselRental } from './VesselRental'
import styles from './VesselDetailsPage.module.css'

function VesselInformation({ vessel }: { vessel: VesselDetail }) {
  const { company, home_port } = vessel
  const [expanded, setExpanded] = useState(false)
  return (
    <Stack gap="lg">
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
          <dd>{vessel.cabins}</dd>
        </dl>
      </Paper>
      <Stack gap="xs">
        <Title order={2}>Oprema</Title>
        {vessel.equipment.trim() ? (
          <Text style={{ whiteSpace: 'pre-line' }}>{vessel.equipment.trim()}</Text>
        ) : (
          <Text size="sm" c="dimmed">
            Oprema nije navedena.
          </Text>
        )}
        <Title order={2} mt="sm">
          Opis
        </Title>
        {vessel.description.trim() ? (
          <Text style={{ whiteSpace: 'pre-line' }}>{vessel.description.trim()}</Text>
        ) : (
          <Text size="sm" c="dimmed">
            Opis nije dostupan.
          </Text>
        )}
      </Stack>
      <Stack gap="xs">
        <Title order={2}>Tvrtka</Title>
        <Paper withBorder radius="md" p="md" className={styles.company}>
          <div className={styles.companyLayout}>
            <Group gap="sm" wrap="nowrap">
              <ThemeIcon size={44} variant="light" radius="md">
                <IconBuilding size={24} aria-hidden />
              </ThemeIcon>
              <Text fw={700} size="lg">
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
              to={`/tvrtke/${company.id}`}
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
        <Title order={2}>Matična luka</Title>
        <Text>{home_port.name} · mjesto preuzimanja plovila</Text>
        <PortMap key={`${home_port.latitude},${home_port.longitude}`} port={home_port} />
        <Group gap="xs">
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
              Matična luka · {home_port.name}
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
  const { key: locationKey, search, state } = useLocation()
  const navigationType = useNavigationType()
  const rentalHeading = useRef<HTMLHeadingElement>(null)
  const vesselId = Number(id)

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
  const results = fromSearch ? searchFilters(search).toString() : ''
  const fromCompany = params.get('from') === 'company' && vessel && !missing
  const page = Number(params.get('page'))
  const companyPage = Number.isSafeInteger(page) && page > 1 ? `?page=${page}` : ''
  // Two visits to the same URL can have different saved selections.
  const rentalKey = `rental-${vesselId}-${locationKey}`

  return (
    <Container className={styles.page} size="lg" px={0}>
      <Stack gap="md">
        {fromCompany ? (
          <Anchor
            component={Link}
            to={`/tvrtke/${vessel.company.id}${companyPage}`}
            state={{ resultPosition: state?.resultPosition ?? { id: vesselId } }}
            py="xs"
            w="fit-content"
            mih={44}
          >
            <Group gap={4}>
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
            <Group gap={4}>
              <IconChevronLeft size={17} aria-hidden />
              {fromSearch ? 'Natrag na rezultate' : 'Na pretragu'}
            </Group>
          </Anchor>
        )}
        {missing ? (
          <>
            <Title order={1}>Detalji plovila</Title>
            <Alert role="alert">Traženi podaci nisu dostupni.</Alert>
          </>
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
            <Group justify="space-between" gap="sm">
              <div>
                <Title order={1} mb={4}>
                  {vessel.name}
                </Title>
                <Text c="dimmed">
                  <IconMapPin size={16} aria-hidden style={{ verticalAlign: 'middle' }} />{' '}
                  {vessel.home_port.name} · {vessel.category.name} ·{' '}
                  <Anchor component={Link} to={`/tvrtke/${vessel.company.id}`}>
                    {vessel.company.name}
                  </Anchor>
                </Text>
              </div>
              <Group justify="space-between" gap="xs" className={styles.rate}>
                <Text size="xl" fw={700} c="blue.9">
                  {formatPrice(vessel.daily_price)}{' '}
                  <Text span size="sm" c="dimmed">
                    / dan
                  </Text>
                </Text>
                <Button
                  hiddenFrom="md"
                  leftSection={<IconCalendarEvent size={18} aria-hidden />}
                  onClick={() => {
                    rentalHeading.current?.focus({ preventScroll: true })
                    rentalHeading.current?.scrollIntoView()
                  }}
                >
                  Termin i cijena
                </Button>
              </Group>
            </Group>
            <div className={styles.columns}>
              <VesselInformation key={`information-${vessel.id}`} vessel={vessel} />
              <VesselRental
                headingRef={rentalHeading}
                key={rentalKey}
                vesselId={vessel.id}
                portName={vessel.home_port.name}
                dailyPrice={vessel.daily_price}
              />
            </div>
          </>
        )}
      </Stack>
    </Container>
  )
}

export default VesselDetailsPage
