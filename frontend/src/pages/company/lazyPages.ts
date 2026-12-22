import { lazy, type ComponentType } from 'react'

// React caches a rejected lazy import. Wait for the connection before the first
// download so an offline visit does not leave the route broken after reconnect.
function companyPage(load: () => Promise<{ default: ComponentType }>) {
  return lazy(async () => {
    if (!navigator.onLine) {
      await new Promise<void>((resolve) => {
        window.addEventListener('online', () => resolve(), { once: true })
      })
    }
    return load()
  })
}

// Guests browsing the catalogue do not need the company forms and lists.
export const CompanyReservationsPage = companyPage(() => import('./CompanyReservationsPage'))
export const FleetRoute = companyPage(() => import('./FleetRoute'))
export const RequestsPage = companyPage(() => import('./RequestsPage'))
export const VesselFormPage = companyPage(() => import('./VesselFormPage'))
