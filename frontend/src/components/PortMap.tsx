import { Alert, Button, Skeleton, Stack } from '@mantine/core'
import { Component, lazy, Suspense } from 'react'
import type { Port } from '../api/catalog'

// React.lazy caches rejected imports. Give each mount and retry its own loader.
const newAttempt = () => ({ MapView: lazy(() => import('./PortMapView')), failed: false })

// Keep failures in the lazy module and tile service local to the map.
export default class PortMap extends Component<{ port: Port }> {
  state = newAttempt()
  private timeout?: number

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch() {
    this.clearTimeout()
  }

  componentDidMount() {
    this.startTimeout()
  }

  componentWillUnmount() {
    this.clearTimeout()
  }

  private clearTimeout = () => {
    window.clearTimeout(this.timeout)
    this.timeout = undefined
  }

  private startTimeout() {
    this.clearTimeout()
    this.timeout = window.setTimeout(this.failIfEmpty, 6000)
  }

  // Give tiles their own time budget after the lazy module has loaded.
  private tilesStarted = () => {
    if (this.timeout !== undefined) this.startTimeout()
  }

  // Leaflet emits "load" even when every tile failed.
  private failIfEmpty = () => {
    if (this.timeout !== undefined) {
      this.clearTimeout()
      this.setState({ failed: true })
    }
  }

  private retry = () => {
    this.startTimeout()
    this.setState(newAttempt())
  }

  render() {
    const { MapView, failed } = this.state
    if (failed) {
      return (
        <Alert role="alert" color="red">
          <Stack gap="xs" align="start">
            Karta trenutačno nije dostupna.
            <Button size="md" mih={44} variant="light" onClick={this.retry}>
              Pokušaj ponovno
            </Button>
          </Stack>
        </Alert>
      )
    }

    return (
      <Suspense fallback={<Skeleton height={220} radius="md" />}>
        <MapView
          port={this.props.port}
          eventHandlers={{
            loading: this.tilesStarted,
            tileload: this.clearTimeout,
            load: this.failIfEmpty,
          }}
        />
      </Suspense>
    )
  }
}
