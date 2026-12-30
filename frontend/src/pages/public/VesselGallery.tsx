import {
  ActionIcon,
  Button,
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
  IconRefresh,
  IconSailboat,
} from '@tabler/icons-react'
import { useRef, useState } from 'react'
import type { VesselDetail, VesselPhoto } from '../../api/catalog'
import { VesselImage } from '../../components/VesselImage'
import styles from './VesselDetailsPage.module.css'

function Thumbnail({ photo, onError }: { photo: VesselPhoto; onError?: () => void }) {
  const [src, setSrc] = useState<string | null>(photo.thumbnail ?? photo.image)
  if (!src) return <IconSailboat aria-hidden="true" size={24} stroke={1.4} />
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => {
        if (src !== photo.image) {
          setSrc(photo.image)
        } else {
          setSrc(null)
          onError?.()
        }
      }}
    />
  )
}

export function VesselGallery({ vessel }: { vessel: VesselDetail }) {
  const photos = vessel.photos.toSorted((a, b) => a.sort_order - b.sort_order)
  const [selected, setSelected] = useState(0)
  const [opened, setOpened] = useState(false)
  const [failedIds, setFailedIds] = useState<number[]>([])
  const [retryCount, setRetryCount] = useState(0)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const count = photos.length
  const index = selected < count ? selected : 0
  const photo = photos[index]
  const allFailed = count > 0 && photos.every(({ id }) => failedIds.includes(id))

  function markFailed(id: number) {
    setFailedIds((current) => (current.includes(id) ? current : [...current, id]))
  }

  function retryPhotos() {
    setOpened(false)
    setFailedIds([])
    setRetryCount((current) => current + 1)
  }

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

  if (allFailed) {
    return (
      <div className={styles.media}>
        <div className={styles.photoFallback} role="status">
          <IconPhoto size={36} stroke={1.4} aria-hidden />
          <Text size="sm">Fotografije se nisu mogle učitati.</Text>
          <Button
            variant="light"
            size="sm"
            mih={44}
            leftSection={<IconRefresh size={16} aria-hidden />}
            onClick={retryPhotos}
          >
            Ponovno učitaj fotografije
          </Button>
        </div>
      </div>
    )
  }

  return (
    <Stack gap="xs">
      <div className={styles.media}>
        <VesselImage
          key={`${retryCount}:${photo?.image ?? ''}`}
          src={photo?.image ?? null}
          name={vessel.name}
          onError={photo ? () => markFailed(photo.id) : undefined}
        />
        {photo && !failedIds.includes(photo.id) && (
          <UnstyledButton
            className={styles.expand}
            aria-label="Prikaži cijelu fotografiju"
            onClick={() => setOpened(true)}
          >
            <IconMaximize aria-hidden />
          </UnstyledButton>
        )}
      </div>
      {count > 1 && (
        <div className={styles.galleryStrip}>
          <div className={styles.photoNav}>{controls()}</div>
          <div className={styles.thumbnails}>
            {photos.map((item, i) => (
              <UnstyledButton
                key={item.id}
                className={styles.thumbnail}
                aria-label={`Prikaži fotografiju ${i + 1}`}
                aria-pressed={i === index}
                onClick={() => setSelected(i)}
              >
                <Thumbnail
                  key={`${retryCount}:${item.thumbnail}:${item.image}`}
                  photo={item}
                  onError={() => markFailed(item.id)}
                />
              </UnstyledButton>
            ))}
          </div>
        </div>
      )}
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
              <VesselImage
                key={`${retryCount}:full:${photo.image}`}
                src={photo.image}
                name={vessel.name}
                onError={() => markFailed(photo.id)}
              />
            </div>
            {count > 1 && <div className={styles.galleryControls}>{controls(true)}</div>}
          </div>
        </Modal>
      )}
    </Stack>
  )
}
