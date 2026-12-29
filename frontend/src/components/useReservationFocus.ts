import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router'

// Remember the row on this history entry for browser Back. The detail page also
// passes the ID on its explicit link back to the filtered list.
export function rememberReservation(id: number) {
  const entry = window.history.state
  window.history.replaceState({ ...entry, usr: { ...entry?.usr, focusReservation: id } }, '')
}

export function useReservationFocus(ready: boolean) {
  const { key, state } = useLocation()
  const restored = useRef<string | null>(null)
  useEffect(() => {
    if (!ready || restored.current === key) return
    restored.current = key
    const id = state?.focusReservation
    const link = Number.isSafeInteger(id) ? document.getElementById('reservation-' + id) : null
    if (link) {
      link.focus({ preventScroll: true })
      link.scrollIntoView({ block: 'center' })
    } else {
      window.scrollTo({ top: 0 })
    }
  }, [ready, key, state])
}
