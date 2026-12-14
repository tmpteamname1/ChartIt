import { ActionIcon, Group, Stack, Text, UnstyledButton } from '@mantine/core'
import { IconChevronLeft, IconChevronRight, IconSailboat } from '@tabler/icons-react'
import { useState } from 'react'
import type { VesselDetail, VesselPhoto } from '../../api/catalog'
import { VesselImage } from '../../components/VesselImage'
import styles from './VesselDetailsPage.module.css'

function Thumbnail({ photo }: { photo: VesselPhoto }) {
  const [src, setSrc] = useState<string | null>(photo.thumbnail ?? photo.image)
  if (!src) return <IconSailboat aria-hidden="true" size={24} stroke={1.4} />
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setSrc(src === photo.image ? null : photo.image)}
    />
  )
}

export function VesselGallery({ vessel }: { vessel: VesselDetail }) {
  const photos = vessel.photos.toSorted((a, b) => a.sort_order - b.sort_order)
  const [selected, setSelected] = useState(0)
  const count = photos.length
  const index = selected < count ? selected : 0
  const photo = photos[index]
  return (
    <Stack gap="xs">
      <div className={styles.media}>
        <VesselImage key={photo?.image} src={photo?.image ?? null} name={vessel.name} />
      </div>
      {count > 0 && (
        <Group justify="space-between" gap={4}>
          <ActionIcon
            size={44}
            variant="light"
            aria-label="Prethodna fotografija"
            disabled={count === 1}
            onClick={() => setSelected((index + count - 1) % count)}
          >
            <IconChevronLeft />
          </ActionIcon>
          <Text size="sm" aria-live="polite">
            Fotografija {index + 1} / {count}
          </Text>
          <ActionIcon
            size={44}
            variant="light"
            aria-label="Sljedeća fotografija"
            disabled={count === 1}
            onClick={() => setSelected((index + 1) % count)}
          >
            <IconChevronRight />
          </ActionIcon>
        </Group>
      )}
      {count > 1 && (
        <Group gap="xs">
          {photos.map((item, i) => (
            <UnstyledButton
              key={item.id}
              className={styles.thumbnail}
              aria-label={`Prikaži fotografiju ${i + 1}`}
              aria-pressed={i === index}
              onClick={() => setSelected(i)}
            >
              <Thumbnail key={`${item.thumbnail}:${item.image}`} photo={item} />
            </UnstyledButton>
          ))}
        </Group>
      )}
    </Stack>
  )
}
