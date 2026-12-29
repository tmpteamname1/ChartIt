import { useState } from 'react'
import { sameServiceTerms } from '../utils/quote'
import { ApiError } from '../api/client'
import type {
  CompanyReservationVessel,
  ExpectedOffer,
  Quote,
  VesselService,
} from '../api/reservations'

export function offerConflict(error: unknown) {
  return error instanceof ApiError && ['price_changed', 'offer_changed'].includes(error.code)
}

export function reviewedOffer(
  vessel: CompanyReservationVessel,
  quote: Quote | undefined,
  selected: VesselService[],
): ExpectedOffer {
  return {
    vessel_name: vessel.name,
    pickup_port: vessel.home_port.id,
    port_name: vessel.home_port.name,
    daily_price: quote?.daily_price ?? vessel.daily_price,
    services: selected
      .map(({ id, name, description, price }) => ({
        id,
        name,
        description: description ?? '',
        price,
      }))
      .sort((a, b) => a.id - b.id),
  }
}

// Keep the first terms seen for this vessel and each service. Toggling an unrelated
// option during a refresh is not consent to a different port, rate or service.
export function useOfferReview(
  vesselId: number | undefined,
  offer: ExpectedOffer | undefined,
  saved?: ExpectedOffer,
) {
  const [previous, setPrevious] = useState({ vesselId, offer: saved ?? offer })
  const baseline = previous.vesselId === vesselId ? previous.offer : undefined
  if (previous.vesselId !== vesselId || (!baseline && offer)) {
    setPrevious({ vesselId, offer })
  }
  if (!offer || !baseline) return { baseline, changed: false }

  const oldServices = new Map(baseline.services.map((service) => [service.id, service]))
  const additions = offer.services.filter((service) => !oldServices.has(service.id))
  if (additions.length) {
    setPrevious({
      vesselId,
      offer: { ...baseline, services: [...baseline.services, ...additions] },
    })
  }
  const changed =
    baseline.vessel_name !== offer.vessel_name ||
    baseline.pickup_port !== offer.pickup_port ||
    baseline.port_name !== offer.port_name ||
    baseline.daily_price !== offer.daily_price ||
    offer.services.some((service) => {
      const old = oldServices.get(service.id)
      return old && !sameServiceTerms(old, service)
    })
  return { baseline, changed }
}
