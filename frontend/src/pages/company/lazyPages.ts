import { lazy } from 'react'

// Guests browsing the catalogue do not need the company forms and lists.
export const CompanyReservationsPage = lazy(() => import('./CompanyReservationsPage'))
export const FleetRoute = lazy(() => import('./FleetRoute'))
export const RequestsPage = lazy(() => import('./RequestsPage'))
export const VesselFormPage = lazy(() => import('./VesselFormPage'))
