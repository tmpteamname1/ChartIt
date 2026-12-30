import {
  Button,
  Card,
  Container,
  Divider,
  Group,
  NativeSelect,
  Pagination,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Title,
} from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { IconCalendarEvent, IconChevronRight } from '@tabler/icons-react'
import { useQuery } from '@tanstack/react-query'
import { rememberReservation, useReservationFocus } from '../../components/useReservationFocus'
import { Link, Navigate, useSearchParams } from 'react-router'
import { PAGE_SIZE } from '../../api/catalog'
import { ApiError, toQueryString } from '../../api/client'
import {
  getMyReservations,
  reservationKeys,
  RESERVATION_STATUS_LABELS,
  type MyReservation,
  type ReservationStatus,
} from '../../api/reservations'
import PageLoader from '../../components/PageLoader'
import { formatDateRange, formatPrice } from '../../utils/format'
import { LoadError } from '../../components/LoadError'
import { ReservationBadge } from '../../components/ReservationBadge'

const statuses = Object.entries(RESERVATION_STATUS_LABELS).map(([value, label]) => ({
  value,
  label,
}))

function isStatus(value: string | null): value is ReservationStatus {
  return value !== null && Object.hasOwn(RESERVATION_STATUS_LABELS, value)
}

function ReservationList({ rows, search }: { rows: MyReservation[]; search: string }) {
  const mobile = useMediaQuery('(width < 48em)', undefined, { getInitialValueInEffect: false })
  const items = rows.map(({ id, vessel, start_date, end_date, status, total_price }) => {
    const dates = formatDateRange(start_date, end_date)
    const price = formatPrice(total_price)
    const badge = <ReservationBadge status={status} />
    const link = (
      <Button
        id={'reservation-' + id}
        onClick={() => rememberReservation(id)}
        component={Link}
        to={`/moje-rezervacije/${id}${search}`}
        variant="light"
        c="blue.9"
        px="sm"
        aria-label={`Detalji rezervacije #${id} · ${vessel.name}`}
        rightSection={<IconChevronRight size={16} aria-hidden />}
      >
        {mobile ? 'Detalji rezervacije' : 'Detalji'}
      </Button>
    )
    return mobile ? (
      <Card key={id} component="article" aria-label={`Rezervacija #${id}`}>
        <Stack gap="sm" h="100%">
          <Group justify="space-between" gap="xs">
            {badge}
            <Text size="sm" c="dimmed">
              #{id}
            </Text>
          </Group>
          <Title order={2} size="h3">
            {vessel.name}
          </Title>
          <Group gap="xs" wrap="nowrap" c="blue.9">
            <IconCalendarEvent size={18} aria-hidden style={{ flexShrink: 0 }} />
            <Text size="sm">{dates}</Text>
          </Group>
          <Divider mt="auto" />
          <Group justify="space-between" gap="xs">
            <Text size="sm" c="dimmed">
              Ukupno
            </Text>
            <Text fw={700} style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
              {price}
            </Text>
          </Group>
          {link}
        </Stack>
      </Card>
    ) : (
      <Table.Tr key={id}>
        <Table.Th scope="row">
          <Text fw={600}>{vessel.name}</Text>
          <Text size="sm" c="dimmed" fw={400}>
            #{id}
          </Text>
        </Table.Th>
        <Table.Td style={{ whiteSpace: 'nowrap' }}>{dates}</Table.Td>
        <Table.Td>{badge}</Table.Td>
        <Table.Td
          ta="right"
          fw={600}
          style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
        >
          {price}
        </Table.Td>
        <Table.Td ta="right">{link}</Table.Td>
      </Table.Tr>
    )
  })

  if (mobile) return <SimpleGrid cols={{ base: 1, xs: 2 }}>{items}</SimpleGrid>
  return (
    <Card p={0}>
      <Table
        horizontalSpacing="xs"
        verticalSpacing="xs"
        highlightOnHover
        aria-label="Moje rezervacije"
      >
        <Table.Thead bg="blue.0">
          <Table.Tr>
            <Table.Th>Plovilo</Table.Th>
            <Table.Th>Termin</Table.Th>
            <Table.Th>Status</Table.Th>
            <Table.Th ta="right">Iznos</Table.Th>
            <Table.Th ta="right">Radnje</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>{items}</Table.Tbody>
      </Table>
    </Card>
  )
}

export default function MyReservationsPage() {
  const [params, setParams] = useSearchParams()
  const rawStatus = params.get('status')
  const status = isStatus(rawStatus) ? rawStatus : undefined
  const rawPage = params.get('page') ?? ''
  const page =
    /^[1-9]\d*$/.test(rawPage) && Number.isSafeInteger(Number(rawPage)) ? Number(rawPage) : 1
  const filters = { status }
  const query = useQuery({
    queryKey: reservationKeys.myList(filters, page),
    queryFn: ({ signal }) => getMyReservations(filters, page, signal),
    retry: false,
  })
  const pages = Math.ceil((query.data?.count ?? 0) / PAGE_SIZE)

  useReservationFocus(query.isSuccess)

  // Cancelling the last match can remove the page the customer came from.
  if (page > 1 && query.error instanceof ApiError && query.error.status === 404) {
    return <Navigate replace to={'/moje-rezervacije' + toQueryString(filters)} />
  }

  return (
    <Container size="lg" px={0} style={{ overflowWrap: 'anywhere' }}>
      <Stack gap="lg">
        <Group justify="space-between" gap="sm">
          <Title order={1}>Moje rezervacije</Title>
          {(status || query.data?.count !== 0) && (
            <NativeSelect
              label="Filtriraj prema statusu"
              w={{ base: '100%', sm: 240 }}
              size="md"
              data={[{ value: '', label: 'Svi statusi' }, ...statuses]}
              value={status ?? ''}
              onChange={({ currentTarget }) =>
                setParams(toQueryString({ status: currentTarget.value }))
              }
            />
          )}
        </Group>
        {query.isPending ? (
          <PageLoader />
        ) : query.isError ? (
          <LoadError
            message="Popis rezervacija se nije učitao."
            retry={query.refetch}
            pending={query.isFetching}
          />
        ) : query.data.count === 0 ? (
          <Card p="xl">
            <Stack align="center" ta="center">
              {status ? (
                <>
                  <Text>Nema rezervacija za odabrani status.</Text>
                  <Button mih={44} onClick={() => setParams({})}>
                    Prikaži sve statuse
                  </Button>
                </>
              ) : (
                <>
                  <Text>Još nemate rezervacija. Pronađite plovilo za najam.</Text>
                  <Button component={Link} to="/" mih={44}>
                    Pretraži plovila
                  </Button>
                </>
              )}
            </Stack>
          </Card>
        ) : (
          <>
            <ReservationList
              rows={query.data.results}
              search={toQueryString({ status, page: page > 1 ? page : undefined })}
            />
            {pages > 1 && (
              <Pagination
                role="navigation"
                aria-label="Stranice rezervacija"
                total={pages}
                value={page}
                onChange={(page) => setParams(toQueryString({ status, page }))}
              />
            )}
          </>
        )}
      </Stack>
    </Container>
  )
}
