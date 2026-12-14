import { Text } from '@mantine/core'
import { CRS, icon, latLng, type TileEvent } from 'leaflet'
import markerUrl from 'leaflet/dist/images/marker-icon.png'
import markerRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png'
import shadowUrl from 'leaflet/dist/images/marker-shadow.png'
import type { ReactNode } from 'react'
import { MapContainer, Marker, TileLayer, Tooltip } from 'react-leaflet'
import type { Port } from '../api/catalog'

const zoom = 13
const tileSize = 256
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
  stylesReady: boolean
  children: ReactNode
  onTileStart: () => void
  onTileLoad: () => void
  onTileError: () => void
}

export default function PortMapView({
  port,
  stylesReady,
  children,
  onTileStart,
  onTileLoad,
  onTileError,
}: Props) {
  if (!stylesReady) return children

  const position = latLng(Number(port.latitude), Number(port.longitude))
  const portTile = CRS.EPSG3857.latLngToPoint(position, zoom).divideBy(tileSize).floor()
  // Only the tile beneath the marker determines whether the map is usable.
  const forPortTile =
    (handle: () => void) =>
    ({ coords }: TileEvent) => {
      if (coords.z === zoom && portTile.equals(coords)) handle()
    }
  return (
    <MapContainer
      center={position}
      zoom={zoom}
      style={{ height: 220, borderRadius: 'var(--mantine-radius-md)', isolation: 'isolate' }}
      dragging={false}
      scrollWheelZoom={false}
      touchZoom={false}
      doubleClickZoom={false}
      boxZoom={false}
      keyboard={false}
      zoomControl={false}
    >
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        referrerPolicy="strict-origin-when-cross-origin"
        attribution='© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
        tileSize={tileSize}
        eventHandlers={{
          tileloadstart: forPortTile(onTileStart),
          tileload: forPortTile(onTileLoad),
          tileerror: forPortTile(onTileError),
        }}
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
