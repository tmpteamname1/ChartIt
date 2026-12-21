import { Alert, Anchor, Button, Container, Group, Paper, Stack, Text, Title } from '@mantine/core'
import { IconCalendarEvent, IconMapPin } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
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
  return (
    <Stack gap="lg">
      <VesselGallery vessel={vessel} />
      <Paper withBorder radius="md" p="md">
        <Title order={2} mb="sm">
          Karakteristike
        </Title>
        <dl className={styles.specifications}>
          <dt>Kategorija</dt>
          <dd>{vessel.category.name}</dd>
          <dt>Godina proizvodnje</dt>
          <dd>{vessel.year_built}.</dd>
          <dt>Duljina</dt>
          <dd>{Number(vessel.length_m).toLocaleString('hr-HR', { maximumFractionDigits: 2 })} m</dd>
          <dt>Kapacitet</dt>
          <dd>{formatCapacity(vessel.max_people)}</dd>
          <dt>Kabine</dt>
          <dd>{vessel.cabins}</dd>
        </dl>
      </Paper>
      <Stack gap="xs">
        <Title order={2}>Oprema</Title>
        <Text style={{ whiteSpace: 'pre-line' }}>
          {vessel.equipment.trim() || 'Oprema nije navedena.'}
        </Text>
        <Title order={2} mt="sm">
          Opis
        </Title>
        <Text style={{ whiteSpace: 'pre-line' }}>
          {vessel.description.trim() || 'Opis nije dostupan.'}
        </Text>
      </Stack>
      <Stack gap="xs">
        <Title order={2}>Tvrtka</Title>
        <Paper withBorder p="md">
          <Stack gap={4}>
            <Text fw={600}>{company.name}</Text>
            <Anchor
              w="fit-content"
              maw="100%"
              display="flex"
              mih={44}
              style={{ alignItems: 'center' }}
              href={`mailto:${company.email}`}
            >
              {company.email}
            </Anchor>
            <Anchor
              w="fit-content"
              maw="100%"
              display="flex"
              mih={44}
              style={{ alignItems: 'center' }}
              href={`tel:${company.phone}`}
            >
              {company.phone}
            </Anchor>
            <Anchor w="fit-content" component={Link} to={`/tvrtke/${company.id}`} py="xs">
              Podaci o tvrtki ›
            </Anchor>
          </Stack>
        </Paper>
      </Stack>
      <Stack gap="xs">
        <Title order={2}>Matična luka</Title>
        <Text>{home_port.name} · mjesto preuzimanja plovila</Text>
        <PortMap key={`${home_port.latitude},${home_port.longitude}`} port={home_port} />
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
          <Anchor component={Link} to={`/tvrtke/${vessel.company.id}${companyPage}`} py="xs">
            ‹ Natrag na tvrtku
          </Anchor>
        ) : (
          <Anchor
            component={Link}
            to={{ pathname: '/', search: results }}
            state={
              fromSearch ? { resultPosition: state?.resultPosition ?? { id: vesselId } } : null
            }
            py="xs"
          >
            {fromSearch ? '‹ Natrag na rezultate' : '‹ Na pretragu'}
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
