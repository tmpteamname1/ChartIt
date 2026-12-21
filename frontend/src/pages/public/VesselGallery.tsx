import {
  ActionIcon,
  Group,
  Modal,
  Stack,
  Text,
  UnstyledButton,
  VisuallyHidden,
} from '@mantine/core'
import {
  IconChevronLeft,
  IconChevronRight,
  IconMaximize,
  IconPhoto,
  IconSailboat,
} from '@tabler/icons-react'
import { useRef, useState } from 'react'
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
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const count = photos.length
  const index = selected < count ? selected : 0
  const photo = photos[index]
  function move(step: number) {
    setSelected((index + step + count) % count)
  }

  const controls = (fullscreen = false) =>
    count > 1 && (
      <Group justify="center" gap="sm" wrap="nowrap">
        <ActionIcon
          size={44}
          variant="light"
          aria-label="Prethodna fotografija"
          onClick={() => move(-1)}
        >
          <IconChevronLeft aria-hidden />
        </ActionIcon>
        <Text size="sm" aria-live="polite">
          {fullscreen ? (
            'Fotografija '
          ) : (
            <>
              <IconPhoto aria-hidden size={18} />
              <VisuallyHidden>Fotografija </VisuallyHidden>
            </>
          )}
          {index + 1} / {count}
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
          <UnstyledButton
            className={styles.expand}
            aria-label="Prikaži cijelu fotografiju"
            onClick={() => setOpened(true)}
          >
            <IconMaximize aria-hidden />
          </UnstyledButton>
        )}
      </div>
      {count > 1 && <div className={styles.photoNav}>{controls()}</div>}
      {photo && (
        <Modal
          opened={opened}
          onClose={() => setOpened(false)}
          fullScreen
          classNames={{
            content: styles.gallery,
            header: styles.galleryHeader,
            body: styles.galleryBody,
            close: styles.galleryClose,
          }}
          title={
            <Text span fw={600} lineClamp={1} style={{ overflowWrap: 'anywhere' }}>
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
          <div className={styles.viewer}>
            <div
              className={styles.preview}
              onTouchStart={({ touches }) => {
                const first = touches[0]
                swipe.current =
                  touches.length === 1 && count > 1 ? { x: first.clientX, y: first.clientY } : null
              }}
              onTouchCancel={() => {
                swipe.current = null
              }}
              onTouchEnd={({ changedTouches }) => {
                const start = swipe.current
                swipe.current = null
                if (!start) return
                const dx = changedTouches[0].clientX - start.x
                const dy = changedTouches[0].clientY - start.y
                if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1)
              }}
            >
              <VesselImage key={photo.image} src={photo.image} name={vessel.name} />
            </div>
            {controls(true)}
          </div>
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
