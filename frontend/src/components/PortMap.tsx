import { Alert, Button, Skeleton, Stack } from '@mantine/core'
import { Component, lazy, Suspense } from 'react'
import type { Port } from '../api/catalog'

const loadMap = () => lazy(() => import('./PortMapView'))
let MapView = loadMap()

// Keep failures in the lazy module and tile service local to the map.
export default class PortMap extends Component<{ port: Port }> {
  state = { MapView, failed: false }
  private timeout?: number

  static getDerivedStateFromError() {
    return { failed: true }
  }

  componentDidCatch() {
    this.clearTimeout()
    // React.lazy caches rejected imports, so clear the shared loader for future mounts.
    MapView = loadMap()
  }

  componentDidMount() {
    this.startTimeout()
  }

  componentWillUnmount() {
    this.clearTimeout()
  }

  private clearTimeout() {
    window.clearTimeout(this.timeout)
    this.timeout = undefined
  }

  private startTimeout() {
    this.clearTimeout()
    this.timeout = window.setTimeout(this.failIfEmpty, 6000)
  }

  private mapReady = () => {
    if (this.timeout !== undefined) this.startTimeout()
  }

  private tileLoaded = () => {
    this.clearTimeout()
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
    // React.lazy caches rejected imports, so retry with a fresh loader.
    MapView = loadMap()
    this.setState({ MapView, failed: false })
  }

  render() {
    const { MapView: ActiveMapView, failed } = this.state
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
        <ActiveMapView
          port={this.props.port}
          onReady={this.mapReady}
          onTileLoad={this.tileLoaded}
          onLoad={this.failIfEmpty}
        />
      </Suspense>
    )
  }
}
