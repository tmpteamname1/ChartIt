import { Alert, Button, Skeleton, Stack } from '@mantine/core'
import leafletStyles from 'leaflet/dist/leaflet.css?url'
import { Component, lazy, Suspense } from 'react'
import type { Port } from '../api/catalog'

// React.lazy caches rejected imports. Give each mount and retry its own loader.
const newAttempt = () => ({
  MapView: lazy(() => import('./PortMapView')),
  stylesReady: false,
  failed: false,
})

interface PortMapProps {
  port: Port
  interactive?: boolean
  hasMarker?: boolean
  defaultZoom?: number
  height?: number | string
  disabled?: boolean
  onSelectLocation?: (coords: { latitude: string; longitude: string }) => void
}

// Keep failures in the lazy module and tile service local to the map.
export default class PortMap extends Component<PortMapProps> {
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

  private startTimeout = () => {
    this.clearTimeout()
    this.timeout = window.setTimeout(this.fail, 6000)
  }

  private fail = () => {
    this.clearTimeout()
    this.setState({ failed: true })
  }

  private retry = () => {
    this.startTimeout()
    this.setState(newAttempt())
  }

  render() {
    const { MapView, stylesReady, failed } = this.state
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

    const placeholder = <Skeleton height={this.props.height ?? 220} radius="md" />
    return (
      <>
        {/* Vite remembers failed CSS preloads. Mount a fresh link for each attempt. */}
        <link
          rel="stylesheet"
          href={leafletStyles}
          onLoad={() => this.setState({ stylesReady: true })}
          onError={this.fail}
        />
        <Suspense fallback={placeholder}>
          <MapView
            port={this.props.port}
            interactive={this.props.interactive}
            hasMarker={this.props.hasMarker}
            defaultZoom={this.props.defaultZoom}
            height={this.props.height}
            disabled={this.props.disabled}
            onSelectLocation={this.props.onSelectLocation}
            stylesReady={stylesReady}
            onTileStart={this.startTimeout}
            onTileLoad={this.clearTimeout}
            onTileError={this.fail}
          >
            {placeholder}
          </MapView>
        </Suspense>
      </>
    )
  }
}
