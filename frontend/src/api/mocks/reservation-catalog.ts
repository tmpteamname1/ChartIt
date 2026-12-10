import { getVessels, type Company, type Paginated, type VesselListItem } from '../catalog'
import { ApiError, apiGet, toQueryString } from '../client'
import type { CompanyReservation, CompanyReservationVessel } from '../reservations'

export type ReservationVessel = CompanyReservationVessel & {
  company: CompanyReservation['company']
}

async function allPages<T>(loadPage: (page: number) => Promise<Paginated<T>>): Promise<T[]> {
  const rows: T[] = []
  for (let page = 1; ; page++) {
    const result = await loadPage(page)
    rows.push(...result.results)
    if (!result.next) return rows
  }
}

export function listCatalogCompanies(signal?: AbortSignal): Promise<Company[]> {
  return allPages((page) =>
    apiGet<Paginated<Company>>(
      `/api/companies/${toQueryString({ page: page === 1 ? undefined : page })}`,
      signal,
    ),
  )
}

export function listCatalogFleet(company: number, signal?: AbortSignal): Promise<VesselListItem[]> {
  return allPages((page) => getVessels({ company, page, ordering: 'name' }, signal))
}

export function vesselOption(vessel: CompanyReservationVessel): CompanyReservationVessel {
  const { id, name, max_people, daily_price, home_port } = vessel
  return {
    id,
    name,
    max_people,
    daily_price,
    home_port: { id: home_port.id, name: home_port.name },
  }
}

export function reservationVessel(
  vessel: CompanyReservationVessel,
  { id, name, email, phone }: CompanyReservation['company'],
): ReservationVessel {
  return { ...vesselOption(vessel), company: { id, name, email, phone } }
}

// Read the public catalogue while reservation endpoints are mocked. The catalogue already
// returns 404 for missing or inactive vessels and vessels of an inactive company.
export async function getActiveReservationVessel(
  id: number,
  signal?: AbortSignal,
): Promise<ReservationVessel | undefined> {
  try {
    const vessel = await apiGet<ReservationVessel>(`/api/vessels/${id}/`, signal)
    return reservationVessel(vessel, vessel.company)
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return undefined
    throw error
  }
}
