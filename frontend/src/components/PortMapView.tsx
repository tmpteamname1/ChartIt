import { ActionIcon, Group, Text } from '@mantine/core'
import { IconMinus, IconPlus, IconMapPin } from '@tabler/icons-react'
import { CRS, type Map as LeafletMap, icon, latLng, type TileEvent, type LatLng } from 'leaflet'
import markerUrl from 'leaflet/dist/images/marker-icon.png'
import markerRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png'
import shadowUrl from 'leaflet/dist/images/marker-shadow.png'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MapContainer, Marker, TileLayer, Tooltip } from 'react-leaflet'
import type { Port } from '../api/catalog'

const zoom = 13
const minZoom = 2
const maxZoom = 19
const tileSize = 256

// Leaflet wraps the URL, but tile events keep the x coordinate of each world copy.
// Project the unwrapped center too, so another copy cannot finish its request.
function centerKey(center: LatLng, z: number) {
  const { x, y } = CRS.EPSG3857.latLngToPoint(center, z).divideBy(tileSize).floor()
  return `${z}/${x}/${y}`
}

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
  const [level, setLevel] = useState(zoom)
  const tileStates = useRef(new Map<string, 'pending' | 'failed'>())
  useEffect(() => {
    if (!map) return
    // A tile already requested at the edge can become the center after a pan.
    const updateCenter = () => {
      const z = map.getZoom()
      setLevel(z)
      const state = tileStates.current.get(centerKey(map.getCenter(), z))
      if (state === 'failed') onTileError()
      else if (state === 'pending') onTileStart()
      else onTileLoad()
    }
    map.on('moveend', updateCenter)
    return () => {
      map.off('moveend', updateCenter)
    }
  }, [map, onTileStart, onTileLoad, onTileError])

  if (!stylesReady) return children
  const position = latLng(Number(port.latitude), Number(port.longitude))
  const trackTile = ({ coords: { x, y, z }, type }: TileEvent) => {
    const key = `${z}/${x}/${y}`
    const starting = type === 'tileloadstart'
    const states = tileStates.current
    if (starting) states.set(key, 'pending')
    else if (type === 'tileerror') {
      if (states.get(key) !== 'pending') return
      states.set(key, 'failed')
    } else if (!states.delete(key)) return
    if (key !== centerKey(map?.getCenter() ?? position, map?.getZoom() ?? zoom)) return
    if (starting) onTileStart()
    else if (type === 'tileerror') onTileError()
    else onTileLoad()
  }
  return (
    <>
      {interactive && (
        <Group gap="xs" mb="xs" justify="center">
          <ActionIcon
            size={44}
            variant="light"
            aria-label="Približi kartu"
            disabled={!map || level >= maxZoom}
            onClick={() => map?.zoomIn()}
          >
            <IconPlus aria-hidden />
          </ActionIcon>
          <ActionIcon
            size={44}
            variant="light"
            aria-label="Udalji kartu"
            disabled={!map || level <= minZoom}
            onClick={() => map?.zoomOut()}
          >
            <IconMinus aria-hidden />
          </ActionIcon>
          <ActionIcon
            size={44}
            variant="light"
            aria-label="Vrati prikaz na luku"
            title="Vrati prikaz na luku"
            disabled={!map}
            onClick={() => map?.setView(position, zoom)}
          >
            <IconMapPin aria-hidden />
          </ActionIcon>
        </Group>
      )}
      <MapContainer
        ref={interactive ? setMap : undefined}
        minZoom={interactive ? minZoom : undefined}
        maxZoom={maxZoom}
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
            tileloadstart: trackTile,
            tileload: trackTile,
            tileerror: trackTile,
            tileabort: trackTile,
            tileunload: trackTile,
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
