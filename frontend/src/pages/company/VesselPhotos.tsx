import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  FileButton,
  Group,
  Image,
  Loader,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import {
  IconArrowUp,
  IconArrowDown,
  IconArrowLeft,
  IconArrowRight,
  IconPhotoPlus,
  IconTrash,
} from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { catalogKeys } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  companyKeys,
  deleteVesselPhoto,
  reorderVesselPhotos,
  type CompanyVesselDetail,
  type VesselPhoto,
} from '../../api/company'
import { useAuth } from '../../auth/AuthContext'
import { maxPhotos, photoError, usePhotoUpload, validatePhoto } from './photoUpload'

type Props = {
  busy: boolean
  onBusy: (busy: boolean) => void
} & (
  | { vessel: CompanyVesselDetail }
  | { files: File[]; onChange: (files: File[]) => void; progress: string }
)

function Preview({ item }: { item: File | VesselPhoto }) {
  const [failed, setFailed] = useState<File | VesselPhoto | null>(null)
  const source = item instanceof File ? item : item.thumbnail || item.image
  const attach = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image || typeof source === 'string') return
      const preview = URL.createObjectURL(source)
      image.src = preview
      return () => URL.revokeObjectURL(preview)
    },
    [source],
  )
  if (failed === item)
    return (
      <Box bg="gray.1" style={{ aspectRatio: '3 / 2', display: 'grid', placeItems: 'center' }}>
        <Text size="sm">Pregled nije dostupan</Text>
      </Box>
    )
  return (
    <Image
      onError={(event) => {
        const img = event.currentTarget
        if (!(item instanceof File) && img.getAttribute('src') !== item.image) img.src = item.image
        else setFailed(item)
      }}
      ref={attach}
      src={typeof source === 'string' ? source : undefined}
      alt=""
      radius="sm"
      style={{ aspectRatio: '3 / 2' }}
    />
  )
}

export default function VesselPhotos(props: Props) {
  const client = useQueryClient()
  const { state, pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const uploadPhotos = usePhotoUpload()
  const vessel = 'vessel' in props ? props.vessel : undefined
  const saved = vessel?.photos ?? []
  const [initialFailures] = useState<string[]>(() =>
    vessel &&
    state?.createdId === vessel.id &&
    state.ownerId === user?.id &&
    Array.isArray(state.photoFailures)
      ? state.photoFailures
      : [],
  )
  const [messages, setMessages] = useState(initialFailures)
  useEffect(() => {
    if (initialFailures.length && state?.photoFailures) {
      void navigate({ pathname, search, hash }, { replace: true, state: null })
    }
  }, [initialFailures, state, navigate, pathname, search, hash])
  const [status, setStatus] = useState('')
  const vertical = useMediaQuery('(width < 36em)', false, { getInitialValueInEffect: false })
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const busy = props.busy || needsRefresh
  const [removeTarget, setRemoveTarget] = useState<File | number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  const alert = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const captions = useRef(new Map<number, HTMLParagraphElement>())
  const progressRef = useRef<HTMLParagraphElement>(null)
  const items = 'files' in props ? props.files : saved
  const progress = 'progress' in props ? props.progress : ''
  const full = items.length >= maxPhotos
  // The list can change while the confirmation dialog is open.
  const removing = items.findIndex(
    (item) => (item instanceof File ? item : item.id) === removeTarget,
  )
  const selected = items[removing]
  const removeTrigger = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (progress) progressRef.current?.scrollIntoView({ block: 'nearest' })
  }, [progress])

  useEffect(() => {
    if (messages.length) {
      alert.current?.focus({ preventScroll: true })
      alert.current?.scrollIntoView({ block: 'start' })
    }
  }, [messages])

  async function checkGallery() {
    if (!vessel) return
    const queryKey = companyKeys.vessel(vessel.id)
    void client.invalidateQueries({ queryKey: catalogKeys.all })
    await client.invalidateQueries({ queryKey })
    const state = client.getQueryState(queryKey)
    const verified =
      state?.status === 'success' && !state.isInvalidated && state.fetchStatus === 'idle'
    setNeedsRefresh(!verified)
    return verified
  }

  async function run(action: () => Promise<void>) {
    if (busy) return
    props.onBusy(true)
    setStatus('')
    setMessages([])
    try {
      await action()
    } catch (error) {
      const missing = error instanceof ApiError && error.status === 404
      const checked = await checkGallery()
      setMessages([
        missing && checked
          ? 'Fotografija više nije u galeriji. Popis je osvježen.'
          : photoError(error),
      ])
      setStatus('')
    } finally {
      props.onBusy(false)
    }
  }

  function updatePhotos(photos: VesselPhoto[]) {
    if (!vessel) return
    // Do not overwrite a newer response or recreate the cache after a session change.
    client.setQueryData<CompanyVesselDetail>(companyKeys.vessel(vessel.id), (current) =>
      current?.photos === saved ? { ...current, photos } : undefined,
    )
  }

  function refresh() {
    if (!vessel) return
    void client.invalidateQueries({ queryKey: companyKeys.vessel(vessel.id) })
    void client.invalidateQueries({ queryKey: catalogKeys.all })
  }

  async function add(files: File[]) {
    if (input.current) input.current.value = ''
    if (files.length + items.length > maxPhotos) {
      setMessages(['Plovilo može imati najviše 10 fotografija. Odaberite manji broj datoteka.'])
      return
    }
    const errors: string[] = []
    const valid: File[] = []
    setStatus('Provjera fotografija…')
    for (const file of files) {
      const error = await validatePhoto(file)
      if (error) errors.push(`${file.name} – ${error}`)
      else valid.push(file)
    }
    if ('files' in props) {
      props.onChange([...props.files, ...valid])
      setStatus('')
    } else {
      const { uploaded, failures } = await uploadPhotos(props.vessel.id, valid, setStatus)
      if (uploaded.length) updatePhotos([...saved, ...uploaded])
      errors.push(...failures)
      setStatus(uploaded.length ? `Broj prenesenih fotografija: ${uploaded.length}.` : '')
      if (failures.length) await checkGallery()
      else if (valid.length) refresh()
    }
    setMessages(errors)
    if (!errors.length)
      requestAnimationFrame(() => {
        const target = picker.current?.disabled ? heading.current : picker.current
        target?.focus({ preventScroll: true })
      })
  }

  async function change(index: number, offset: number) {
    if ('files' in props) {
      const next = [...props.files]
      const [file] = next.splice(index, 1)
      if (offset) next.splice(index + offset, 0, file)
      props.onChange(next)
    } else {
      const next = [...saved]
      const [photo] = next.splice(index, 1)
      if (offset) {
        next.splice(index + offset, 0, photo)
        updatePhotos(
          await reorderVesselPhotos(
            props.vessel.id,
            next.map((p) => p.id),
          ),
        )
      } else {
        await deleteVesselPhoto(props.vessel.id, photo.id)
        updatePhotos(next)
      }
      refresh()
    }
    setStatus(
      offset ? `Fotografija je sada na mjestu ${index + offset + 1}.` : 'Fotografija je uklonjena.',
    )
    if (offset) requestAnimationFrame(() => captions.current.get(index + offset)?.focus())
  }

  return (
    <Card style={{ overflowWrap: 'anywhere' }}>
      <Stack gap="sm">
        <Group justify="space-between">
          <Title ref={heading} tabIndex={-1} style={{ scrollMarginTop: 80 }} order={2} size="h4">
            Fotografije ({items.length}/{maxPhotos})
          </Title>
          <FileButton
            multiple
            accept="image/jpeg,image/png,image/webp"
            disabled={busy || full || !!progress}
            ref={input}
            onChange={(files) => {
              if (files.length && !busy) void run(() => add(files))
            }}
          >
            {(buttonProps) => (
              <Button
                {...buttonProps}
                ref={picker}
                type="button"
                disabled={busy || full}
                variant="light"
                leftSection={<IconPhotoPlus aria-hidden size={18} />}
                aria-describedby={messages.length ? 'photo-help photo-errors' : 'photo-help'}
                px="xs"
              >
                Prenesi fotografije
              </Button>
            )}
          </FileButton>
        </Group>
        <Text size="sm" id="photo-help">
          JPG, PNG ili WebP do 5 MB po fotografiji.{' '}
          {vessel
            ? `Plovilo „${vessel.name}”. Fotografije se spremaju odmah, čak i ako odustanete od izmjena obrasca.`
            : 'Fotografije će se prenijeti kad spremite plovilo.'}
        </Text>
        {messages.length > 0 && (
          <Alert
            color="red"
            role="alert"
            ref={alert}
            id="photo-errors"
            style={{ scrollMarginTop: 80 }}
            tabIndex={-1}
            title={
              initialFailures === messages
                ? 'Plovilo je spremljeno. Ponovno odaberite neprenesene fotografije.'
                : 'Provjerite fotografije'
            }
          >
            <Stack gap="xs">
              {messages.map((message, index) => (
                <div key={index}>{message}</div>
              ))}
            </Stack>
          </Alert>
        )}
        {status && !progress && (
          <Group role="status" gap="xs" wrap="nowrap">
            {busy && <Loader size="xs" aria-hidden />}
            <Text size="sm" miw={0}>
              {status}
            </Text>
          </Group>
        )}
        {needsRefresh && (
          <Alert color="orange" title="Galeriju nije moguće provjeriti">
            <Text>Prije nastavka provjerite broj i redoslijed fotografija.</Text>
            <Button
              type="button"
              mt="sm"
              loading={props.busy}
              onClick={async () => {
                props.onBusy(true)
                try {
                  if (await checkGallery()) {
                    setMessages([])
                    setStatus('Galerija je osvježena.')
                  }
                } finally {
                  props.onBusy(false)
                }
              }}
            >
              Osvježi galeriju
            </Button>
          </Alert>
        )}
        {items.length > 0 && (
          <SimpleGrid cols={{ base: 1, xs: 2, lg: 3 }} spacing="md">
            {items.map((item, index) => {
              const name = item instanceof File ? item.name : `Fotografija ${index + 1}`
              return (
                <Stack
                  key={item instanceof File ? index : item.id}
                  gap="xs"
                  justify="space-between"
                  p="xs"
                  bdrs="sm"
                  bd="1px solid gray.3"
                  miw={0}
                >
                  <Box pos="relative">
                    <Preview item={item} />
                    {index === 0 && (
                      <Badge
                        pos="absolute"
                        left={8}
                        top={8}
                        variant="filled"
                        color="blue.9"
                        tt="none"
                      >
                        Naslovna
                      </Badge>
                    )}
                  </Box>
                  <Text
                    size="sm"
                    fw={500}
                    style={{ scrollMarginTop: 80 }}
                    ref={(node) => {
                      if (node) captions.current.set(index, node)
                      else captions.current.delete(index)
                    }}
                    tabIndex={-1}
                  >
                    {item instanceof File ? `${index + 1}. ${name}` : name}
                  </Text>
                  <Group gap={6}>
                    {items.length > 1 &&
                      ([-1, 1] as const).map((offset) => {
                        const direction = offset === -1 ? 'Gore' : 'Dolje'
                        const label = vertical
                          ? direction
                          : offset === -1
                            ? 'Pomakni lijevo'
                            : 'Pomakni desno'
                        const Icon = vertical
                          ? offset === -1
                            ? IconArrowUp
                            : IconArrowDown
                          : offset === -1
                            ? IconArrowLeft
                            : IconArrowRight
                        if (vertical)
                          return (
                            <Button
                              key={offset}
                              type="button"
                              size="compact-sm"
                              variant="default"
                              leftSection={<Icon size={16} aria-hidden />}
                              aria-label={`${direction} – fotografija ${index + 1}`}
                              disabled={busy || !items[index + offset]}
                              onClick={() => void run(() => change(index, offset))}
                            >
                              {direction}
                            </Button>
                          )
                        return (
                          <ActionIcon
                            key={offset}
                            size={44}
                            type="button"
                            variant="default"
                            aria-label={`${label} – fotografija ${index + 1}`}
                            title={label}
                            disabled={busy || !items[index + offset]}
                            onClick={() => void run(() => change(index, offset))}
                          >
                            <Icon size={18} aria-hidden />
                          </ActionIcon>
                        )
                      })}
                    <ActionIcon
                      size={44}
                      type="button"
                      color="red.9"
                      variant="outline"
                      ml="auto"
                      aria-label={`Ukloni fotografiju ${index + 1}`}
                      title="Ukloni fotografiju"
                      disabled={busy}
                      onClick={(event) => {
                        removeTrigger.current = event.currentTarget
                        setRemoveTarget(item instanceof File ? item : item.id)
                      }}
                    >
                      <IconTrash aria-hidden size={18} />
                    </ActionIcon>
                  </Group>
                </Stack>
              )
            })}
          </SimpleGrid>
        )}
        {progress && (
          <Text
            ref={progressRef}
            role="status"
            size="sm"
            fw={500}
            style={{ scrollMarginBlock: 80 }}
          >
            {progress}
          </Text>
        )}
      </Stack>
      <Modal
        opened={removing >= 0}
        onClose={() => {
          if (!busy) setRemoveTarget(null)
        }}
        title="Ukloniti fotografiju?"
        withCloseButton={false}
        centered
        returnFocus={false}
        onExitTransitionEnd={() => {
          requestAnimationFrame(() =>
            (removeTrigger.current ?? alert.current ?? picker.current)?.focus(),
          )
        }}
      >
        <Stack>
          {selected && (
            <Box maw={260} w="100%" mx="auto">
              <Preview item={selected} />
            </Box>
          )}
          <Text style={{ overflowWrap: 'anywhere' }}>
            {selected instanceof File
              ? `„${selected.name}”`
              : selected
                ? `Fotografija broj ${removing + 1}`
                : 'Fotografija'}{' '}
            {vessel ? 'uklonit će se s plovila odmah.' : 'neće se prenijeti pri spremanju plovila.'}
          </Text>
          {removing === 0 &&
            (items[1] ? (
              <Group>
                <Box w={96}>
                  <Preview item={items[1]} />
                </Box>
                <Text>
                  Nova naslovna: {items[1] instanceof File ? items[1].name : 'fotografija 2'}
                </Text>
              </Group>
            ) : (
              <Text>Neće ostati nijedna fotografija.</Text>
            ))}
          <Group justify="flex-end">
            <Button
              type="button"
              disabled={busy}
              data-autofocus
              variant="default"
              onClick={() => setRemoveTarget(null)}
            >
              Odustani
            </Button>
            <Button
              type="button"
              color="red.9"
              loading={props.busy}
              onClick={async () => {
                if (removing < 0 || busy) return
                removeTrigger.current = null
                await run(() => change(removing, 0))
                setRemoveTarget(null)
              }}
            >
              Ukloni
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  )
}
