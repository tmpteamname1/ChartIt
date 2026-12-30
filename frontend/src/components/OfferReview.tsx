import { Alert, Stack, Text } from '@mantine/core'
import type { ExpectedOffer } from '../api/reservations'
import { sameServiceTerms } from '../utils/quote'
import { formatPrice } from '../utils/format'

function focusAlert(node: HTMLDivElement | null) {
  node?.focus({ preventScroll: true })
  node?.scrollIntoView({ block: 'center' })
}

export function OfferReview({
  focusOnMount,
  previous,
  current,
}: {
  focusOnMount: boolean
  previous: ExpectedOffer
  current: ExpectedOffer
}) {
  return (
    <Alert
      ref={focusOnMount ? focusAlert : undefined}
      color="orange"
      role="alert"
      tabIndex={-1}
      data-feedback
    >
      <Stack gap={4}>
        <Text fw={700}>Ponuda se promijenila. Prije potvrde provjerite nove uvjete.</Text>
        {current.vessel_name !== previous.vessel_name && (
          <Text>
            Plovilo: {previous.vessel_name} → {current.vessel_name}
          </Text>
        )}
        {(current.pickup_port !== previous.pickup_port ||
          current.port_name !== previous.port_name) && (
          <Text>
            Luka preuzimanja: {previous.port_name} → {current.port_name}
          </Text>
        )}
        {current.daily_price !== previous.daily_price && (
          <Text>
            Cijena po danu: {formatPrice(previous.daily_price)} → {formatPrice(current.daily_price)}
          </Text>
        )}
        {current.services.map((service) => {
          const old = previous.services.find((item) => item.id === service.id)
          if (!old || sameServiceTerms(old, service)) return null
          return (
            <div key={service.id}>
              <Text>
                {old.name} ({formatPrice(old.price)}) → {service.name} ({formatPrice(service.price)}
                )
              </Text>
              {old.description !== service.description && (
                <Text size="sm">Novi opis: {service.description || 'Bez opisa'}</Text>
              )}
            </div>
          )
        })}
      </Stack>
    </Alert>
  )
}
