import { Alert, Stack } from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import styles from './Fleet.module.css'
import FleetPage from './FleetPage'

export interface FleetNotice {
  title: string
  body: string
}

interface FleetLocationState {
  fleetNotice?: FleetNotice
  createdVesselName?: string
}

function readLocationNotice(state: unknown): FleetNotice | null {
  const data = state as FleetLocationState | null
  if (data?.fleetNotice) return data.fleetNotice
  if (data?.createdVesselName) {
    return { title: 'Plovilo je dodano u flotu.', body: data.createdVesselName }
  }
  return null
}

function FleetRoute() {
  const { state, pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const [notice, setNotice] = useState<FleetNotice | null>(() => readLocationNotice(state))
  const [lastState, setLastState] = useState<unknown>(state)
  const confirmationRef = useRef<HTMLDivElement>(null)

  if (state !== lastState) {
    setLastState(state)
    const incoming = readLocationNotice(state)
    if (incoming) setNotice(incoming)
  }

  useEffect(() => {
    if (!readLocationNotice(state)) return
    void navigate({ pathname, search, hash }, { replace: true, state: null })
  }, [hash, navigate, pathname, search, state])

  useEffect(() => {
    if (!notice) return
    window.scrollTo({ top: 0 })
    confirmationRef.current?.focus({ preventScroll: true })
  }, [notice])

  return (
    <Stack>
      {notice && (
        <Alert
          ref={confirmationRef}
          tabIndex={-1}
          color="green"
          classNames={{ label: styles.success, closeButton: styles.closeButton }}
          role="status"
          title={notice.title}
          withCloseButton
          closeButtonLabel="Zatvori potvrdu"
          onClose={() => setNotice(null)}
          style={{ overflowWrap: 'anywhere' }}
        >
          {notice.body}
        </Alert>
      )}
      <FleetPage onNotice={setNotice} />
    </Stack>
  )
}

export default FleetRoute
