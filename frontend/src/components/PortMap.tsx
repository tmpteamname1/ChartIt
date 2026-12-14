import { Alert, Button, Skeleton, Stack } from '@mantine/core'
import { Component, lazy, Suspense } from 'react'
import type { Port } from '../api/catalog'

const loadMap = () => lazy(() => import('./PortMapView'))
const MapView = loadMap()

// Keep failures in the lazy module and tile service local to the map.
export default class PortMap extends Component<{ port: Port }> {
  state = { MapView, failed: false }
  private timeout?: number

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidMount() {
    this.startTimeout()
  }

  componentWillUnmount() {
    window.clearTimeout(this.timeout)
  }

  private startTimeout() {
    window.clearTimeout(this.timeout)
    this.timeout = window.setTimeout(this.failIfEmpty, 6000)
  }

  private tileLoaded = () => {
    window.clearTimeout(this.timeout)
    this.timeout = undefined
  }

  // Leaflet emits "load" even when every tile failed.
  private failIfEmpty = () => {
    if (this.timeout !== undefined) {
      window.clearTimeout(this.timeout)
      this.setState({ failed: true })
    }
  }

  private retry = () => {
    this.startTimeout()
    // React.lazy caches rejected imports, so retry with a fresh loader.
    this.setState({ MapView: loadMap(), failed: false })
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
        <MapView port={this.props.port} onTileLoad={this.tileLoaded} onLoad={this.failIfEmpty} />
      </Suspense>
    )
  }
}
