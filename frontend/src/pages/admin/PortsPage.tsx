import {
  Alert,
  Button,
  Card,
  Fieldset,
  Group,
  Modal,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useFocusReturn } from '@mantine/hooks'
import { IconCircleCheck, IconPlus } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { catalogKeys } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  createPort,
  deletePort,
  getPlatformPorts,
  platformKeys,
  updatePort,
  type PlatformPort,
  type PortInput,
} from '../../api/platform'
import { useAuth } from '../../auth/AuthContext'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import PortMap from '../../components/PortMap'
import { useOnline } from '../../utils/useOnline'
import styles from './PortsPage.module.css'

const MAX_NAME_LENGTH = 100
const DECIMAL_RE = /^-?\d+(?:\.\d+)?$/
const DEFAULT_CENTER = { latitude: '43.800000', longitude: '16.000000' }

type PortField = 'name' | 'latitude' | 'longitude'
type PortDraft = Record<PortField, string>
type FieldErrors = Partial<Record<PortField, string>>

function vesselCountLabel(count: number): string {
  return `${count} ${count % 10 === 1 && count % 100 !== 11 ? 'plovilo' : 'plovila'}`
}

function normalizeCoordinate(raw: string): string {
  return raw.trim().replace(',', '.')
}

function validateCoordinate(
  raw: string,
  min: number,
  max: number,
  label: string,
  rangeMessage: string,
): { value?: string; error?: string } {
  const normalized = normalizeCoordinate(raw)
  if (!normalized) return { error: `Unesite ${label}.` }
  if (!DECIMAL_RE.test(normalized)) return { error: 'Unesite ispravan decimalni broj.' }
  const [, fraction = ''] = normalized.split('.')
  if (fraction.length > 6) return { error: 'Dopušteno je najviše 6 decimalnih mjesta.' }
  const numeric = Number(normalized)
  if (!Number.isFinite(numeric) || numeric < min || numeric > max) {
    return { error: rangeMessage }
  }
  return { value: normalized }
}

function validatePortDraft(draft: PortDraft): { normalized?: PortInput; errors: FieldErrors } {
  const errors: FieldErrors = {}
  const name = draft.name.trim()
  if (!name) errors.name = 'Unesite naziv luke.'
  else if (name.length > MAX_NAME_LENGTH) {
    errors.name = `Naziv luke može imati najviše ${MAX_NAME_LENGTH} znakova.`
  }

  const lat = validateCoordinate(
    draft.latitude,
    -90,
    90,
    'geografsku širinu',
    'Geografska širina mora biti između -90 i 90.',
  )
  if (lat.error) errors.latitude = lat.error

  const lng = validateCoordinate(
    draft.longitude,
    -180,
    180,
    'geografsku dužinu',
    'Geografska dužina mora biti između -180 i 180.',
  )
  if (lng.error) errors.longitude = lng.error

  if (Object.keys(errors).length > 0 || !lat.value || !lng.value) {
    return { errors }
  }
  return { normalized: { name, latitude: lat.value, longitude: lng.value }, errors }
}

function mutationErrorMessage(error: unknown, online: boolean, fallback: string): string {
  if (!online) return 'Nema internetske veze. Pokušajte ponovno kad se veza obnovi.'
  if (error instanceof ApiError && error.status < 500 && error.code !== 'error') {
    return error.message
  }
  return fallback
}

function portToDraft(port: PlatformPort): PortDraft {
  return {
    name: port.name,
    latitude: port.latitude,
    longitude: port.longitude,
  }
}

function emptyDraft(): PortDraft {
  return { name: '', latitude: '', longitude: '' }
}

function PortsContent({
  ports,
  refreshWarning,
}: {
  ports: PlatformPort[]
  refreshWarning: ReactNode
}) {
  const queryClient = useQueryClient()
  const online = useOnline()

  const [selection, setSelection] = useState<'create' | number | null>(null)
  const [edit, setEdit] = useState<{ base: PlatformPort | undefined; draft: PortDraft } | null>(
    null,
  )
  const [pendingSelection, setPendingSelection] = useState<number | 'create' | null>(null)
  const [clientErrors, setClientErrors] = useState<FieldErrors>({})
  const [serverErrors, setServerErrors] = useState<FieldErrors>({})
  const [errorSeq, setErrorSeq] = useState(0)
  const handledErrorSeq = useRef(0)

  const [deleteTarget, setDeleteTarget] = useState<PlatformPort | null>(null)
  const [notice, setNotice] = useState<{ text: string; seq: number } | null>(null)
  const handledNoticeSeq = useRef(0)
  const noticeRef = useRef<HTMLDivElement>(null)
  const formHeadingRef = useRef<HTMLHeadingElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const latitudeRef = useRef<HTMLInputElement>(null)
  const longitudeRef = useRef<HTMLInputElement>(null)
  const generalErrorRef = useRef<HTMLDivElement>(null)

  const selectedPort = selection === null ? ports[0] : ports.find((port) => port.id === selection)

  const missing = typeof selection === 'number' && !selectedPort
  const mode = selectedPort || missing ? 'edit' : 'create'
  const values: PortDraft = edit?.draft ?? (selectedPort ? portToDraft(selectedPort) : emptyDraft())

  useFocusReturn({ opened: deleteTarget !== null, shouldReturnFocus: !notice })

  useEffect(() => {
    if (notice && notice.seq !== handledNoticeSeq.current) {
      handledNoticeSeq.current = notice.seq
      noticeRef.current?.focus()
    }
  }, [notice])

  const showNotice = (text: string) => {
    setNotice((prev) => ({ text, seq: (prev?.seq ?? 0) + 1 }))
  }

  const createMutation = useMutation({
    networkMode: 'always',
    mutationFn: (input: PortInput) => createPort(input),
    onSuccess: async (created) => {
      queryClient.setQueryData<PlatformPort[]>(platformKeys.ports(), (current) => {
        if (!current || current.some((port) => port.id === created.id)) return current
        return [...current, created]
      })
      setEdit(null)
      setClientErrors({})
      setServerErrors({})
      setSelection(created.id)
      showNotice(`Luka „${created.name}” je dodana.`)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: platformKeys.ports() }),
        queryClient.invalidateQueries({ queryKey: catalogKeys.ports() }),
      ])
    },
    onError: (error) => {
      if (error instanceof ApiError && error.errors) {
        setServerErrors({
          name: error.errors.name?.[0],
          latitude: error.errors.latitude?.[0],
          longitude: error.errors.longitude?.[0],
        })
      } else {
        setServerErrors({})
      }
      setErrorSeq((seq) => seq + 1)
    },
  })

  const updateMutation = useMutation({
    networkMode: 'always',
    mutationFn: ({ id, data }: { id: number; data: Partial<PortInput> }) => updatePort(id, data),
    onSuccess: async (updated) => {
      setEdit(null)
      setClientErrors({})
      setServerErrors({})
      setSelection(updated.id)
      showNotice(`Luka „${updated.name}” je ažurirana.`)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: platformKeys.ports() }),
        queryClient.invalidateQueries({ queryKey: catalogKeys.all }),
      ])
    },
    onError: (error) => {
      if (error instanceof ApiError && error.errors) {
        setServerErrors({
          name: error.errors.name?.[0],
          latitude: error.errors.latitude?.[0],
          longitude: error.errors.longitude?.[0],
        })
      } else {
        setServerErrors({})
      }
      setErrorSeq((seq) => seq + 1)
    },
  })

  const deleteMutation = useMutation({
    networkMode: 'always',
    mutationFn: (port: PlatformPort) => deletePort(port.id),
    onSuccess: async (_, deleted) => {
      setDeleteTarget(null)
      setEdit(null)
      setClientErrors({})
      setServerErrors({})
      const remaining = ports.filter((port) => port.id !== deleted.id)
      setSelection(remaining[0]?.id ?? 'create')
      showNotice(`Luka „${deleted.name}” je obrisana.`)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: platformKeys.ports() }),
        queryClient.invalidateQueries({ queryKey: catalogKeys.ports() }),
      ])
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === 'in_use') {
        await queryClient.invalidateQueries({ queryKey: platformKeys.ports() })
      }
    },
  })

  const activeSaveError = mode === 'create' ? createMutation.error : updateMutation.error
  const fieldErrors: FieldErrors = {
    name: clientErrors.name ?? serverErrors.name,
    latitude: clientErrors.latitude ?? serverErrors.latitude,
    longitude: clientErrors.longitude ?? serverErrors.longitude,
  }

  const hasRawServerFieldErrors = Boolean(
    activeSaveError instanceof ApiError &&
    (activeSaveError.errors?.name?.[0] ||
      activeSaveError.errors?.latitude?.[0] ||
      activeSaveError.errors?.longitude?.[0]),
  )
  const nonFieldError =
    activeSaveError instanceof ApiError ? activeSaveError.errors?.non_field_errors?.[0] : undefined
  const generalSaveError =
    activeSaveError && (nonFieldError || !hasRawServerFieldErrors)
      ? (nonFieldError ??
        mutationErrorMessage(
          activeSaveError,
          online,
          mode === 'create'
            ? 'Luku nije moguće dodati. Pokušajte ponovno.'
            : 'Promjenu nije moguće spremiti. Pokušajte ponovno.',
        ))
      : null

  useEffect(() => {
    if (errorSeq === 0 || errorSeq === handledErrorSeq.current) return
    handledErrorSeq.current = errorSeq
    if (fieldErrors.name) nameRef.current?.focus()
    else if (fieldErrors.latitude) latitudeRef.current?.focus()
    else if (fieldErrors.longitude) longitudeRef.current?.focus()
    else if (generalSaveError) generalErrorRef.current?.focus()
  }, [errorSeq, fieldErrors.name, fieldErrors.latitude, fieldErrors.longitude, generalSaveError])

  const saveBusy = createMutation.isPending || updateMutation.isPending
  const deleteError = deleteMutation.error
    ? mutationErrorMessage(
        deleteMutation.error,
        online,
        'Luku nije moguće obrisati. Pokušajte ponovno.',
      )
    : null

  const latValid = validateCoordinate(
    values.latitude,
    -90,
    90,
    'geografsku širinu',
    'Geografska širina mora biti između -90 i 90.',
  )
  const lngValid = validateCoordinate(
    values.longitude,
    -180,
    180,
    'geografsku dužinu',
    'Geografska dužina mora biti između -180 i 180.',
  )
  const hasValidCoords = Boolean(latValid.value && lngValid.value)
  const mapPort = {
    id: selectedPort?.id ?? 0,
    name: values.name.trim(),
    latitude: hasValidCoords ? latValid.value! : DEFAULT_CENTER.latitude,
    longitude: hasValidCoords ? lngValid.value! : DEFAULT_CENTER.longitude,
  }
  const baseLat = edit?.base?.latitude ?? ''
  const baseLng = edit?.base?.longitude ?? ''
  const locationChanged =
    edit !== null && (values.latitude !== baseLat || values.longitude !== baseLng)
  const mapKey = selectedPort ? `edit-${selectedPort.id}` : 'create'

  function selectMode(next: 'create' | number) {
    if (edit) {
      setPendingSelection(next)
      return
    }
    switchTo(next)
  }

  function switchTo(next: 'create' | number, focusForm = true) {
    if (saveBusy || deleteMutation.isPending) return
    createMutation.reset()
    updateMutation.reset()
    deleteMutation.reset()
    setEdit(null)
    setClientErrors({})
    setServerErrors({})
    setNotice(null)
    setSelection(next)
    if (focusForm) {
      window.setTimeout(() => {
        formHeadingRef.current?.scrollIntoView?.({ block: 'nearest' })
        nameRef.current?.focus()
      }, 0)
    }
  }

  function setDraft(draft: PortDraft) {
    setSelection(selectedPort?.id ?? 'create')
    setEdit({ base: edit ? edit.base : selectedPort, draft })
  }

  function updateField(field: PortField, value: string) {
    setDraft({ ...values, [field]: value })
    if (clientErrors[field]) {
      setClientErrors((prev) => ({ ...prev, [field]: undefined }))
    }
    if (serverErrors[field]) {
      setServerErrors((prev) => ({ ...prev, [field]: undefined }))
    }
  }

  function handleSelectLocation(coords: { latitude: string; longitude: string }) {
    if (saveBusy) return
    setDraft({
      ...values,
      latitude: coords.latitude,
      longitude: coords.longitude,
    })
    setClientErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }))
    setServerErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }))
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saveBusy || missing) return
    setNotice(null)
    createMutation.reset()
    updateMutation.reset()
    setServerErrors({})
    const { normalized, errors } = validatePortDraft(values)
    if (!normalized) {
      setClientErrors(errors)
      setErrorSeq((seq) => seq + 1)
      return
    }
    setClientErrors({})
    if (mode === 'create') {
      createMutation.mutate(normalized)
      return
    }
    if (!selectedPort) return
    const base = edit?.base ?? selectedPort
    const patch: Partial<PortInput> = {}
    if (normalized.name !== base.name) patch.name = normalized.name
    if (Number(normalized.latitude) !== Number(base.latitude)) {
      patch.latitude = normalized.latitude
    }
    if (Number(normalized.longitude) !== Number(base.longitude)) {
      patch.longitude = normalized.longitude
    }
    if (Object.keys(patch).length === 0) {
      setEdit(null)
      showNotice('Nema izmjena za spremanje.')
      return
    }
    updateMutation.mutate({ id: base.id, data: patch })
  }

  function openDeleteDialog(port: PlatformPort) {
    if (saveBusy || deleteMutation.isPending) return
    deleteMutation.reset()
    setNotice(null)
    setDeleteTarget(port)
  }

  function closeDeleteDialog() {
    if (deleteMutation.isPending) return
    deleteMutation.reset()
    setDeleteTarget(null)
  }

  function handleDeleteConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!deleteTarget || deleteMutation.isPending) return
    deleteMutation.reset()
    deleteMutation.mutate(deleteTarget)
  }

  const selectedInUse = (selectedPort?.vessel_count ?? 0) > 0

  return (
    <Stack gap="lg">
      <div className={styles.header}>
        <Title order={1}>Luke</Title>
        <Button
          type="button"
          mih={44}
          leftSection={<IconPlus size={18} aria-hidden />}
          disabled={saveBusy}
          onClick={() => selectMode('create')}
        >
          Nova luka
        </Button>
      </div>

      {refreshWarning}
      <Modal
        opened={pendingSelection !== null}
        onClose={() => setPendingSelection(null)}
        title="Odbaciti nespremljeni unos?"
        closeButtonProps={{ 'aria-label': 'Zatvori dijalog', size: 44 }}
      >
        <Stack gap="md">
          <Text>Imate nespremljene izmjene na trenutačnoj luci.</Text>
          <Group justify="flex-end">
            <Button mih={44} data-autofocus onClick={() => setPendingSelection(null)}>
              Zadrži unos
            </Button>
            <Button
              mih={44}
              color="red"
              variant="light"
              onClick={() => {
                if (pendingSelection !== null) switchTo(pendingSelection)
                setPendingSelection(null)
              }}
            >
              Odbaci unos
            </Button>
          </Group>
        </Stack>
      </Modal>

      {notice && (
        <Alert
          ref={noticeRef}
          tabIndex={-1}
          role="status"
          color="green"
          icon={<IconCircleCheck size={18} aria-hidden />}
          className={styles.success}
          withCloseButton
          closeButtonLabel="Zatvori obavijest"
          onClose={() => setNotice(null)}
        >
          {notice.text}
        </Alert>
      )}

      <div className={styles.layout}>
        <Stack gap="sm">
          {ports.length === 0 ? (
            <Card>
              <Text c="gray.7">Nema dodanih luka. Unesite prvu luku u obrascu.</Text>
            </Card>
          ) : (
            <>
              <Card p={0} visibleFrom="sm">
                <Table verticalSpacing="sm" horizontalSpacing="md" highlightOnHover>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Naziv</Table.Th>
                      <Table.Th>Broj plovila</Table.Th>
                      <Table.Th ta="right">Radnja</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {ports.map((port) => {
                      const isSelected = selectedPort?.id === port.id
                      return (
                        <Table.Tr
                          key={port.id}
                          className={isSelected ? styles.selectedRow : undefined}
                        >
                          <Table.Td className={styles.wrap}>
                            <Text fw={isSelected ? 700 : 500}>{port.name}</Text>
                          </Table.Td>
                          <Table.Td>{port.vessel_count}</Table.Td>
                          <Table.Td ta="right">
                            <Button
                              type="button"
                              variant="light"
                              mih={44}
                              aria-current={isSelected ? 'true' : undefined}
                              disabled={saveBusy || isSelected}
                              onClick={() => selectMode(port.id)}
                            >
                              {isSelected ? 'Odabrano' : 'Uredi'}
                            </Button>
                          </Table.Td>
                        </Table.Tr>
                      )
                    })}
                  </Table.Tbody>
                </Table>
              </Card>

              <Stack gap="sm" hiddenFrom="sm">
                {ports.map((port) => {
                  const isSelected = selectedPort?.id === port.id
                  return (
                    <Card key={port.id} className={isSelected ? styles.selectedCard : undefined}>
                      <Stack gap="xs">
                        <Text fw={600} className={styles.wrap}>
                          {port.name}
                        </Text>
                        <Text size="sm" c="gray.7">
                          {port.latitude}, {port.longitude}
                        </Text>
                        <Text size="sm" c="gray.7">
                          Plovila: {port.vessel_count}
                        </Text>
                        <Button
                          type="button"
                          variant="light"
                          mih={44}
                          aria-current={isSelected ? 'true' : undefined}
                          disabled={saveBusy || isSelected}
                          onClick={() => selectMode(port.id)}
                        >
                          {isSelected ? 'Odabrano' : 'Uredi'}
                        </Button>
                      </Stack>
                    </Card>
                  )
                })}
              </Stack>
            </>
          )}
        </Stack>

        <Card>
          {missing && (
            <Alert color="orange" role="alert">
              <Stack gap="xs">
                <Text>Odabrana luka više nije dostupna. Spremanje je zaustavljeno.</Text>
                <Button
                  type="button"
                  w="fit-content"
                  mih={44}
                  onClick={() => switchTo(ports[0]?.id ?? 'create')}
                >
                  Vrati se na popis
                </Button>
              </Stack>
            </Alert>
          )}
          <form onSubmit={handleSubmit} noValidate className={styles.form}>
            <Fieldset variant="unstyled" disabled={saveBusy || missing}>
              <Stack gap="md">
                <Title ref={formHeadingRef} order={2} size="h4">
                  {mode === 'create' ? 'Nova luka' : 'Izmjena luke'}
                </Title>

                <TextInput
                  ref={nameRef}
                  name="name"
                  label="Naziv"
                  placeholder="npr. Zadar"
                  required
                  maxLength={MAX_NAME_LENGTH}
                  value={values.name}
                  onChange={(event) => updateField('name', event.currentTarget.value)}
                  error={fieldErrors.name}
                />

                {selectedPort && (
                  <Text size="sm" className={styles.wrap}>
                    Luka „{selectedPort.name}” · Povezanih plovila: {selectedPort.vessel_count}.
                    Promjena naziva vidjet će se na svim povezanim plovilima.
                  </Text>
                )}
                <Stack gap="xs">
                  <Text size="sm" fw={500}>
                    Klikom postavljate lokaciju luke.
                  </Text>
                  <PortMap
                    key={mapKey}
                    port={mapPort}
                    interactive
                    hasMarker={hasValidCoords}
                    defaultZoom={hasValidCoords ? 13 : 7}
                    height={260}
                    disabled={saveBusy || missing}
                    onSelectLocation={handleSelectLocation}
                  />
                  <Button
                    variant="subtle"
                    type="button"
                    disabled={!locationChanged || saveBusy || missing}
                    onClick={() => handleSelectLocation(edit?.base ?? emptyDraft())}
                  >
                    Vrati početnu lokaciju
                  </Button>
                </Stack>

                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  <TextInput
                    ref={latitudeRef}
                    name="latitude"
                    label="Geografska širina"
                    placeholder="npr. 43,5081"
                    inputMode="decimal"
                    required
                    value={values.latitude}
                    onChange={(event) => updateField('latitude', event.currentTarget.value)}
                    error={fieldErrors.latitude}
                  />
                  <TextInput
                    ref={longitudeRef}
                    name="longitude"
                    label="Geografska dužina"
                    placeholder="npr. 16,4402"
                    inputMode="decimal"
                    required
                    value={values.longitude}
                    onChange={(event) => updateField('longitude', event.currentTarget.value)}
                    error={fieldErrors.longitude}
                  />
                </SimpleGrid>

                {generalSaveError && (
                  <Alert ref={generalErrorRef} tabIndex={-1} color="red" role="alert">
                    {generalSaveError}
                  </Alert>
                )}

                {selectedPort && selectedInUse && (
                  <Text id="port-in-use-hint" size="sm" c="gray.7">
                    Luku koristi {vesselCountLabel(selectedPort.vessel_count)} pa se ne može
                    obrisati.
                  </Text>
                )}

                <Group justify="space-between" gap="xs" wrap="wrap">
                  {selectedPort ? (
                    <Button
                      type="button"
                      variant="light"
                      color="red"
                      mih={44}
                      disabled={selectedInUse || saveBusy}
                      aria-describedby={selectedInUse ? 'port-in-use-hint' : undefined}
                      className={selectedInUse ? undefined : styles.deleteButton}
                      onClick={() => openDeleteDialog(selectedPort)}
                    >
                      Obriši luku
                    </Button>
                  ) : (
                    <span />
                  )}
                  <Button type="submit" mih={44} loading={saveBusy}>
                    {saveBusy ? 'Spremanje…' : mode === 'create' ? 'Dodaj luku' : 'Spremi luku'}
                  </Button>
                </Group>
              </Stack>
            </Fieldset>
          </form>
        </Card>
      </div>

      {deleteTarget && (
        <Modal
          opened
          onClose={closeDeleteDialog}
          title="Brisanje luke"
          classNames={{ title: styles.dialogTitle }}
          closeOnClickOutside={!deleteMutation.isPending}
          closeOnEscape={!deleteMutation.isPending}
          withCloseButton={!deleteMutation.isPending}
          closeButtonProps={{ 'aria-label': 'Zatvori dijalog', size: 44 }}
          returnFocus={false}
        >
          <form onSubmit={handleDeleteConfirm}>
            <Stack gap="md">
              <Text className={styles.wrap}>
                Obrisati luku <strong>„{deleteTarget.name}”</strong>?
              </Text>
              <Text size="sm" c="gray.7">
                Brisanje je trajno i ne može se poništiti.
              </Text>
              {deleteError && (
                <Alert color="red" role="alert">
                  {deleteError}
                </Alert>
              )}
              <Group justify="flex-end" gap="xs">
                <Button
                  type="button"
                  variant="default"
                  mih={44}
                  data-autofocus
                  disabled={deleteMutation.isPending}
                  onClick={closeDeleteDialog}
                >
                  Odustani
                </Button>
                <Button type="submit" color="red.8" mih={44} loading={deleteMutation.isPending}>
                  {deleteMutation.isPending ? 'Brisanje…' : 'Obriši'}
                </Button>
              </Group>
            </Stack>
          </form>
        </Modal>
      )}
    </Stack>
  )
}

function PortsPage() {
  const { user } = useAuth()
  const portsQuery = useQuery({
    queryKey: platformKeys.ports(),
    queryFn: ({ signal }) => getPlatformPorts(signal),
    refetchOnWindowFocus: false,
    retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500),
  })

  const denied =
    portsQuery.error instanceof ApiError && [401, 403].includes(portsQuery.error.status)

  const warning = portsQuery.isPaused ? (
    <PausedLoad previousResults={Boolean(portsQuery.data)} />
  ) : portsQuery.isError ? (
    <LoadError
      title="Luke"
      message={
        portsQuery.data && !denied
          ? 'Podatke nije moguće osvježiti. Prikazani su posljednji učitani podaci.'
          : undefined
      }
      pending={portsQuery.isFetching}
      retry={() => void portsQuery.refetch()}
    />
  ) : null

  if (!portsQuery.data || denied) {
    return warning ?? <PageLoader />
  }

  return <PortsContent key={user?.id} ports={portsQuery.data} refreshWarning={warning} />
}

export default PortsPage
