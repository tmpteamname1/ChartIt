import { Button, Card, Divider, Group, Stack, Text, ThemeIcon, Title } from '@mantine/core'
import { IconCalendarEvent, IconClock, IconSailboat } from '@tabler/icons-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { type MyReservation, type Quote, type VesselService } from '../../api/reservations'
import { formatDateRange, formatPrice } from '../../utils/format'
import { rentalAmount, rentalDays } from '../../utils/quote'
import styles from './ReservationRequestPage.module.css'

export function PriceBreakdown({
  quote,
  services,
  itemize,
}: {
  quote: Quote | null
  services: VesselService[]
  itemize: boolean
}) {
  return (
    <>
      <dl className={styles.breakdown} aria-label="Stavke iznosa">
        <div>
          <dt>
            Najam
            {quote && (
              <>
                {' '}
                · {rentalDays(quote.days)} × <span>{formatPrice(quote.daily_price)}</span>
              </>
            )}
          </dt>
          <dd>{quote ? formatPrice(rentalAmount(quote)) : '—'}</dd>
        </div>
        {!quote || itemize ? (
          services.map((service) => (
            <div key={service.id}>
              <dt>{service.name}</dt>
              <dd>{quote ? formatPrice(service.price) : '—'}</dd>
            </div>
          ))
        ) : (
          <div>
            <dt>{services.map((service) => service.name).join(', ') || 'Dodatne usluge'}</dt>
            <dd>{formatPrice(quote.services_total)}</dd>
          </div>
        )}
      </dl>
      <Divider color="blue.2" />
    </>
  )
}

export function Confirmation({ reservation }: { reservation: MyReservation }) {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    title.current?.focus()
    window.scrollTo({ top: 0 })
  }, [])
  return (
    <Stack maw={520} mx="auto" py="xl" gap="lg" align="center">
      <ThemeIcon size={64} radius="50%" variant="light" color="blue">
        <IconClock size={36} stroke={2.25} aria-hidden />
      </ThemeIcon>
      <Stack gap="xs" align="center" ta="center">
        <Title ref={title} tabIndex={-1}>
          Čeka odluku tvrtke
        </Title>
        <Text>Zahtjev je poslan. Čeka se odgovor tvrtke.</Text>
      </Stack>
      <Card w="100%">
        <Stack gap="sm">
          <Text size="sm" c="dimmed">
            Zahtjev #{reservation.id}
          </Text>
          <Group wrap="nowrap" gap="xs" fw={600}>
            <IconSailboat className={styles.icon} aria-hidden />
            {reservation.vessel.name}
          </Group>
          <Group wrap="nowrap" gap="xs">
            <IconCalendarEvent className={styles.icon} aria-hidden />
            {formatDateRange(reservation.start_date, reservation.end_date)}
          </Group>
          <Text>Luka preuzimanja: {reservation.pickup_port.name}</Text>
          <Text>Broj putnika: {reservation.number_of_people}</Text>
          <Text>
            Usluge:{' '}
            {reservation.services.map((service) => service.name).join(', ') ||
              'Bez dodatnih usluga'}
          </Text>
          <Divider />
          <Text className={styles.total} size="xl" fw={700} c="blue.9">
            Ukupno <span>{formatPrice(reservation.total_price)}</span>
          </Text>
        </Stack>
      </Card>
      <Button
        component={Link}
        to={`/moje-rezervacije/${reservation.id}`}
        size="md"
        className={styles.submit}
      >
        Otvori zahtjev #{reservation.id}
      </Button>
      <Button component={Link} to="/moje-rezervacije" variant="subtle">
        Moje rezervacije
      </Button>
    </Stack>
  )
}
