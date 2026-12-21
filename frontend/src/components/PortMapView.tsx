import { ActionIcon, Group, Text } from '@mantine/core'
import { IconMinus, IconPlus, IconMapPin } from '@tabler/icons-react'
import { CRS, type Map as LeafletMap, icon, latLng, type TileEvent } from 'leaflet'
import markerUrl from 'leaflet/dist/images/marker-icon.png'
import markerRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png'
import shadowUrl from 'leaflet/dist/images/marker-shadow.png'
import { useState, type ReactNode } from 'react'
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
  interactive?: boolean
  port: Port
  stylesReady: boolean
  children: ReactNode
  onTileStart: () => void
  onTileLoad: () => void
  onTileError: () => void
}

export default function PortMapView({
  port,
  interactive = false,
  stylesReady,
  children,
  onTileStart,
  onTileLoad,
  onTileError,
}: Props) {
  const [map, setMap] = useState<LeafletMap | null>(null)
  if (!stylesReady) return children

  const position = latLng(Number(port.latitude), Number(port.longitude))
  // Ignore failures at the edges of the visible map.
  const forCenterTile =
    (handle: () => void) =>
    ({ coords }: TileEvent) => {
      if (coords.z !== (map?.getZoom() ?? zoom)) return
      const center = map?.getCenter() ?? position
      const tile = CRS.EPSG3857.latLngToPoint(center, coords.z).divideBy(tileSize).floor()
      if (tile.equals(coords)) handle()
    }
  return (
    <>
      {interactive && (
        <Group gap="xs" mb="xs" justify="center">
          <ActionIcon
            size={44}
            variant="light"
            aria-label="Približi kartu"
            onClick={() => map?.zoomIn()}
          >
            <IconPlus aria-hidden />
          </ActionIcon>
          <ActionIcon
            size={44}
            variant="light"
            aria-label="Udalji kartu"
            onClick={() => map?.zoomOut()}
          >
            <IconMinus aria-hidden />
          </ActionIcon>
          <ActionIcon
            size={44}
            variant="light"
            aria-label="Vrati prikaz na luku"
            title="Vrati prikaz na luku"
            onClick={() => map?.setView(position, zoom)}
          >
            <IconMapPin aria-hidden />
          </ActionIcon>
        </Group>
      )}
      <MapContainer
        ref={interactive ? setMap : undefined}
        minZoom={interactive ? 2 : undefined}
        maxZoom={19}
        zoomAnimation={false}
        center={position}
        zoom={zoom}
        style={{
          height: interactive ? 'max(12rem, calc(100dvh - 10rem))' : 220,
          borderRadius: 'var(--mantine-radius-md)',
          isolation: 'isolate',
        }}
        dragging={interactive}
        scrollWheelZoom={interactive}
        touchZoom={interactive}
        doubleClickZoom={interactive}
        boxZoom={false}
        keyboard={interactive}
        zoomControl={false}
      >
        <TileLayer
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          referrerPolicy="strict-origin-when-cross-origin"
          attribution='© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'
          tileSize={tileSize}
          eventHandlers={{
            tileloadstart: forCenterTile(onTileStart),
            tileload: forCenterTile(onTileLoad),
            ...(interactive && { tileabort: onTileLoad, load: onTileLoad }),
            tileerror: forCenterTile(onTileError),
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
            <Text
              size="xs"
              w="max-content"
              maw={240}
              lineClamp={3}
              style={{ whiteSpace: 'normal' }}
            >
              {port.name}
            </Text>
          </Tooltip>
        </Marker>
      </MapContainer>
    </>
  )
}
