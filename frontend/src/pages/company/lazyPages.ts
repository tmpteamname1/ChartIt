import { createElement, useEffect, useState, type ComponentType } from 'react'
import { LoadError } from '../../components/LoadError'
import PageLoader from '../../components/PageLoader'
import { useOnline } from '../../utils/useOnline'

// Share a pending import across mounts, but never cache a failed attempt.
function companyPage(load: () => Promise<{ default: ComponentType }>) {
  let cached: ComponentType | undefined
  let inFlight: Promise<ComponentType> | undefined

  function loadModule() {
    if (cached) return Promise.resolve(cached)
    inFlight ??= load()
      .then((module) => {
        cached = module.default
        return cached
      })
      .finally(() => {
        inFlight = undefined
      })
    return inFlight
  }

  return function LazyCompanyPage() {
    const online = useOnline()
    const [Page, setPage] = useState(() => cached)
    const [failed, setFailed] = useState(false)

    useEffect(() => {
      if (!online) {
        setFailed(false)
        return
      }
      if (Page || failed) return
      let cancelled = false
      void loadModule().then(
        (Component) => {
          if (!cancelled) setPage(() => Component)
        },
        () => {
          if (!cancelled) setFailed(true)
        },
      )
      return () => {
        cancelled = true
      }
    }, [Page, online, failed])

    if (Page) return createElement(Page)
    if (failed && online) {
      return createElement(LoadError, {
        message: 'Stranicu nije moguće učitati. Provjerite vezu i pokušajte ponovno.',
        retry: () => {
          // The retry button unmounts. Main survives both the loader and the new page.
          document.querySelector('main')?.focus({ preventScroll: true })
          setFailed(false)
        },
      })
    }
    return createElement(PageLoader)
  }
}

// Guests browsing the catalogue do not need the company forms and lists.
export const CompanyReservationsPage = companyPage(() => import('./CompanyReservationsPage'))
export const FleetRoute = companyPage(() => import('./FleetRoute'))
export const RequestsPage = companyPage(() => import('./RequestsPage'))
export const StatisticsPage = companyPage(() => import('./StatisticsPage'))
export const VesselFormPage = companyPage(() => import('./VesselFormPage'))
