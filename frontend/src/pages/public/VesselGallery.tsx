import { ActionIcon, Group, Modal, Stack, Text, UnstyledButton } from '@mantine/core'
import { IconChevronLeft, IconChevronRight, IconMaximize, IconSailboat } from '@tabler/icons-react'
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
  const [opened, setOpened] = useState(false)
  const count = photos.length
  const index = selected < count ? selected : 0
  const photo = photos[index]
  function move(step: number) {
    setSelected((index + step + count) % count)
  }

  const controls = count > 1 && (
    <Group justify="space-between" gap={4}>
      <ActionIcon
        size={44}
        variant="light"
        aria-label="Prethodna fotografija"
        onClick={() => move(-1)}
      >
        <IconChevronLeft aria-hidden />
      </ActionIcon>
      <Text size="sm" aria-live="polite">
        Fotografija {index + 1} / {count}
      </Text>
      <ActionIcon
        size={44}
        variant="light"
        aria-label="Sljedeća fotografija"
        onClick={() => move(1)}
      >
        <IconChevronRight aria-hidden />
      </ActionIcon>
    </Group>
  )

  return (
    <Stack gap="xs">
      <div className={styles.media}>
        <VesselImage key={photo?.image} src={photo?.image ?? null} name={vessel.name} />
        {photo && (
          <ActionIcon
            className={styles.expand}
            color="dark"
            size={44}
            aria-label="Prikaži cijelu fotografiju"
            onClick={() => setOpened(true)}
          >
            <IconMaximize aria-hidden />
          </ActionIcon>
        )}
      </div>
      {controls}
      {photo && (
        <Modal
          opened={opened}
          onClose={() => setOpened(false)}
          fullScreen
          title={
            <Text fw={600} lineClamp={1} style={{ overflowWrap: 'anywhere' }}>
              {vessel.name}
            </Text>
          }
          closeButtonProps={{ 'aria-label': 'Zatvori galeriju', size: 44 }}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return
            if (event.key === 'ArrowLeft') move(-1)
            if (event.key === 'ArrowRight') move(1)
          }}
        >
          <Stack gap="xs">
            <div className={styles.preview}>
              <VesselImage key={photo.image} src={photo.image} name={vessel.name} />
            </div>
            {controls}
          </Stack>
        </Modal>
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
