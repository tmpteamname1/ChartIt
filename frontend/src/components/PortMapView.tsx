import { Text } from '@mantine/core'
import { icon, type LatLngTuple } from 'leaflet'
import 'leaflet/dist/leaflet.css'
import markerUrl from 'leaflet/dist/images/marker-icon.png'
import markerRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png'
import shadowUrl from 'leaflet/dist/images/marker-shadow.png'
import { useEffect } from 'react'
import { MapContainer, Marker, TileLayer, Tooltip } from 'react-leaflet'
import type { Port } from '../api/catalog'

const portIcon = icon({
  iconUrl: markerUrl,
  iconRetinaUrl: markerRetinaUrl,
  shadowUrl,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  shadowSize: [41, 41],
})

interface Props {
  port: Port
  onReady: () => void
  onTileLoad: () => void
  onLoad: () => void
}

export default function PortMapView({ port, onReady, onTileLoad, onLoad }: Props) {
  useEffect(() => {
    onReady()
  }, [onReady])

  const position: LatLngTuple = [Number(port.latitude), Number(port.longitude)]
  return (
    <MapContainer
      center={position}
      zoom={13}
      style={{ height: 220, borderRadius: 'var(--mantine-radius-md)', isolation: 'isolate' }}
      dragging={false}
      scrollWheelZoom={false}
      touchZoom={false}
      doubleClickZoom={false}
      boxZoom={false}
      keyboard={false}
    >
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        referrerPolicy="strict-origin-when-cross-origin"
        attribution='© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
        eventHandlers={{ tileload: onTileLoad, load: onLoad }}
      />
      <Marker
        position={position}
        icon={portIcon}
        alt={port.name}
        keyboard={false}
        interactive={false}
      >
        <Tooltip permanent direction="bottom" opacity={1}>
          <Text size="xs" w="max-content" maw={240} lineClamp={3} style={{ whiteSpace: 'normal' }}>
            {port.name}
          </Text>
        </Tooltip>
      </Marker>
    </MapContainer>
  )
}
