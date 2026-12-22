import {
  createElement,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
} from 'react'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'

function subscribeOnline(onChange: () => void) {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

function useOnline() {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  )
}

type LoadState =
  | { status: 'loading' }
  | { status: 'paused' }
  | { status: 'error'; retrying: boolean }
  | { status: 'ready'; Component: ComponentType }

// React.lazy permanently caches a rejected import. Keep a small retryable wrapper
// so an offline visit, mid-download drop, or transient chunk error can recover inside
// AppLayout without leaving the route broken or fetching after the user leaves.
function companyPage(load: () => Promise<{ default: ComponentType }>) {
  let cached: ComponentType | null = null
  let inFlight: Promise<ComponentType> | null = null

  function loadModule() {
    if (!inFlight) {
      inFlight = load().then(
        (module) => {
          cached = module.default
          inFlight = null
          return module.default
        },
        (error: unknown) => {
          inFlight = null
          throw error
        },
      )
    }
    return inFlight
  }

  return function LazyCompanyPage() {
    const online = useOnline()
    const [attempt, setAttempt] = useState(0)
    const [state, setState] = useState<LoadState>(() => {
      if (cached) return { status: 'ready', Component: cached }
      return navigator.onLine ? { status: 'loading' } : { status: 'paused' }
    })

    useEffect(() => {
      if (cached) return
      if (!online) return

      let cancelled = false
      void loadModule().then(
        (Component) => {
          if (!cancelled) setState({ status: 'ready', Component })
        },
        () => {
          if (cancelled) return
          if (!navigator.onLine) {
            setState({ status: 'paused' })
          } else {
            setState({ status: 'error', retrying: false })
          }
        },
      )

      return () => {
        cancelled = true
      }
    }, [online, attempt])

    const retry = useCallback(() => {
      if (cached) {
        setState({ status: 'ready', Component: cached })
        return
      }
      if (!navigator.onLine) {
        setState({ status: 'paused' })
        return
      }
      setState({ status: 'error', retrying: true })
      setAttempt((current) => current + 1)
    }, [])

    if (cached) return createElement(cached)
    if (state.status === 'ready') return createElement(state.Component)
    if (!online || state.status === 'paused') return createElement(PausedLoad)
    if (state.status === 'error') {
      return createElement(LoadError, { retry, pending: state.retrying })
    }
    return createElement(PageLoader)
  }
}

// Guests browsing the catalogue do not need the company forms and lists.
export const CompanyReservationsPage = companyPage(() => import('./CompanyReservationsPage'))
export const FleetRoute = companyPage(() => import('./FleetRoute'))
export const RequestsPage = companyPage(() => import('./RequestsPage'))
export const VesselFormPage = companyPage(() => import('./VesselFormPage'))
