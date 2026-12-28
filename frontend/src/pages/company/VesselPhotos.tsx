import {
  ActionIcon,
  Alert,
  Button,
  Card,
  FileButton,
  Group,
  Image,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from '@mantine/core'
import { IconArrowLeft, IconArrowRight, IconPhotoPlus, IconTrash } from '@tabler/icons-react'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { catalogKeys } from '../../api/catalog'
import {
  companyKeys,
  deleteVesselPhoto,
  reorderVesselPhotos,
  type CompanyVesselDetail,
} from '../../api/company'
import { maxPhotos, photoError, uploadPhotos, validatePhoto } from './photoUpload'

type Props = {
  onBusy: (busy: boolean) => void
} & (
  | { vessel: CompanyVesselDetail }
  | { files: File[]; onChange: (files: File[]) => void; progress: string }
)

function Preview({ source }: { source: File | string }) {
  const attach = useCallback(
    (image: HTMLImageElement | null) => {
      if (!image || typeof source === 'string') return
      const preview = URL.createObjectURL(source)
      image.src = preview
      return () => URL.revokeObjectURL(preview)
    },
    [source],
  )
  return (
    <Image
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
  const { state } = useLocation()
  const vessel = 'vessel' in props ? props.vessel : undefined
  const [saved, setSaved] = useState(vessel?.photos ?? [])
  const [messages, setMessages] = useState<string[]>(() =>
    vessel && state?.createdId === vessel.id && Array.isArray(state.photoFailures)
      ? state.photoFailures
      : [],
  )
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  const alert = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const items = 'files' in props ? props.files : saved
  const progress = 'progress' in props ? props.progress : ''
  const full = items.length >= maxPhotos

  useEffect(() => {
    if (messages.length) {
      alert.current?.focus({ preventScroll: true })
      alert.current?.scrollIntoView({ block: 'center' })
    }
  }, [messages])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    props.onBusy(true)
    setStatus('')
    setMessages([])
    try {
      await action()
    } catch (error) {
      setMessages([photoError(error)])
      setStatus('')
    } finally {
      setBusy(false)
      props.onBusy(false)
    }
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
      setSaved([...saved, ...uploaded])
      errors.push(...failures)
      setStatus(uploaded.length ? `Broj prenesenih fotografija: ${uploaded.length}.` : '')
      if (valid.length) refresh()
    }
    setMessages(errors)
    if (!errors.length) requestAnimationFrame(() => heading.current?.focus())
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
        setSaved(
          await reorderVesselPhotos(
            props.vessel.id,
            next.map((p) => p.id),
          ),
        )
      } else {
        await deleteVesselPhoto(props.vessel.id, photo.id)
        setSaved(next)
      }
      refresh()
    }
    setStatus(
      offset ? `Fotografija je sada na mjestu ${index + offset + 1}.` : 'Fotografija je uklonjena.',
    )
    requestAnimationFrame(() => {
      if (offset) document.getElementById(`photo-${index + offset}`)?.focus()
      else picker.current?.focus()
    })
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
            ? 'Promjene fotografija spremaju se odmah.'
            : 'Fotografije će se prenijeti kad spremite plovilo.'}
        </Text>
        {messages.length > 0 && (
          <Alert
            color="red"
            role="alert"
            ref={alert}
            id="photo-errors"
            tabIndex={-1}
            title={
              state?.photoFailures === messages
                ? 'Plovilo je spremljeno. Ponovno odaberite neprenesene fotografije.'
                : 'Provjerite fotografije'
            }
          >
            {messages.map((message, index) => (
              <div key={index}>{message}</div>
            ))}
          </Alert>
        )}
        {(status || progress) && (
          <Text role="status" size="sm">
            {progress || status}
          </Text>
        )}
        {!items.length && (
          <Text size="sm">Još nema fotografija. Odaberite datoteke za prijenos.</Text>
        )}
        <SimpleGrid cols={{ base: 1, xs: 2, sm: 3 }} spacing="sm">
          {items.map((item, index) => {
            const name = item instanceof File ? item.name : 'Fotografija'
            return (
              <Stack
                key={item instanceof File ? index : item.id}
                gap="xs"
                justify="space-between"
                miw={0}
              >
                <Preview source={item instanceof File ? item : item.thumbnail || item.image} />
                <Text size="sm" fw={500} id={`photo-${index}`} tabIndex={-1}>
                  {index + 1}. {name}
                </Text>
                <Group gap={6}>
                  {([-1, 1] as const).map((offset) => {
                    const label = offset === -1 ? 'Pomakni lijevo' : 'Pomakni desno'
                    const Icon = offset === -1 ? IconArrowLeft : IconArrowRight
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
                    color="red"
                    variant="light"
                    ml="auto"
                    aria-label={`Ukloni fotografiju ${index + 1}`}
                    title="Ukloni fotografiju"
                    disabled={busy}
                    onClick={() => setRemoving(index)}
                  >
                    <IconTrash aria-hidden size={18} />
                  </ActionIcon>
                </Group>
              </Stack>
            )
          })}
        </SimpleGrid>
      </Stack>
      <Modal
        opened={removing !== null}
        onClose={() => setRemoving(null)}
        title="Ukloniti fotografiju?"
        withCloseButton={false}
        centered
        returnFocus={!busy}
      >
        <Stack>
          <Text>
            Fotografija broj {(removing ?? 0) + 1}{' '}
            {vessel ? 'uklonit će se s plovila odmah.' : 'neće se prenijeti pri spremanju plovila.'}
          </Text>
          <Group justify="flex-end">
            <Button
              type="button"
              data-autofocus
              variant="default"
              onClick={() => setRemoving(null)}
            >
              Odustani
            </Button>
            <Button
              type="button"
              color="red"
              onClick={() => {
                if (removing !== null) void run(() => change(removing, 0))
                setRemoving(null)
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
