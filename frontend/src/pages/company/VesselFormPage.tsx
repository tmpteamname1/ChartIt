import {
  Alert,
  Anchor,
  Box,
  Button,
  Card,
  Divider,
  Fieldset,
  Flex,
  Group,
  Loader,
  Modal,
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core'
import { IconArrowLeft } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, type SubmitEvent, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { catalogKeys, getCategories, getPorts, type NamedRef } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  companyKeys,
  createVessel,
  getCompanyVessel,
  updateVessel,
  type CompanyVessel,
  type CompanyVesselDetail,
  type VesselCreate,
  type VesselUpdate,
} from '../../api/company'
import { reservationKeys } from '../../api/reservations'
import { useAuth } from '../../auth/AuthContext'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import PageTitle from '../../layouts/PageTitle'
import VesselPhotos from './VesselPhotos'
import { usePhotoUpload } from './photoUpload'
import { UnsavedChanges } from '../../components/UnsavedChanges'
import { formatPrice } from '../../utils/format'
import styles from './Fleet.module.css'

const fleetPath = '/tvrtka/flota'
const maxSmallInteger = 32_767
const maxTextFieldLength = 100

function isUncertainOutcome(error: unknown) {
  // A lost response or server error can occur after the vessel was saved.
  return !(error instanceof ApiError) || error.status >= 500
}

function normalizeDecimal(value: string): string {
  const trimmed = value.trim()
  const [, whole = '0', fraction = ''] = /^(\d*)(?:\.(\d*))?$/.exec(trimmed) ?? []
  const digits = whole.replace(/^0+/, '') || '0'
  return `${digits}.${fraction.padEnd(2, '0').slice(0, 2)}`
}

function formatDecimalInput(value: string): string {
  return value.replace('.', ',')
}

function readReturnTo(state: unknown): string {
  const target = (state as { returnTo?: unknown } | null)?.returnTo
  return typeof target === 'string' && (target === fleetPath || target.startsWith(`${fleetPath}?`))
    ? target
    : fleetPath
}

function readVesselForm(form: HTMLFormElement) {
  const errors: Partial<Record<keyof VesselCreate, string>> = {}
  // A photo upload temporarily disables the fieldset. FormData would then omit
  // every field, including the values used to check unsaved changes.
  const read = (field: keyof VesselCreate) => {
    const input = form.elements.namedItem(field)
    return input && 'value' in input ? String(input.value).trim() : ''
  }

  function required(field: keyof VesselCreate) {
    const value = read(field)
    if (!value) errors[field] = 'Ovo je polje obvezno.'
    return value
  }

  function optionalMaxLength(field: keyof VesselCreate, max: number) {
    const value = read(field)
    if (value.length > max) {
      errors[field] = `Unesite najviše ${max} znakova.`
    }
    return value
  }

  function integer(field: keyof VesselCreate, min: number, max: number) {
    const value = required(field)
    const number = Number(value)
    if (value && (!/^\d+$/.test(value) || number < min || number > max)) {
      errors[field] = `Unesite cijeli broj od ${min} do ${max}.`
    }
    return number
  }

  function optionalInteger(field: keyof VesselCreate, min: number, max: number): number | null {
    const value = read(field)
    if (!value) return null
    const number = Number(value)
    if (!/^\d+$/.test(value) || number < min || number > max) {
      errors[field] = `Unesite cijeli broj od ${min} do ${max}.`
      return null
    }
    return number
  }

  function decimal(
    field: keyof VesselCreate,
    {
      maxWholeDigits,
      allowZero,
      message,
    }: {
      maxWholeDigits: number
      allowZero: boolean
      message: string
    },
  ) {
    const value = required(field)
    if (!value) return ''

    // Accept a Croatian decimal comma and keep the value as text all the way to the API.
    const [, sign, whole = '', fraction = ''] = /^([+-]?)(\d*)(?:[.,](\d{0,2}))?$/.exec(value) ?? []
    const digits = whole.replace(/^0+/, '') || '0'
    const cents = fraction.padEnd(2, '0')
    const isZero = digits === '0' && cents === '00'
    if (
      (!whole && !fraction) ||
      digits.length > maxWholeDigits ||
      (isZero ? !allowZero : sign === '-')
    ) {
      errors[field] =
        field === 'daily_price' && sign === '-' ? 'Unesite cijenu od 0 € ili više.' : message
    }
    return `${digits}.${cents}`
  }

  const values: VesselCreate = {
    name: required('name'),
    manufacturer: optionalMaxLength('manufacturer', maxTextFieldLength),
    model_name: optionalMaxLength('model_name', maxTextFieldLength),
    category: Number(required('category')),
    home_port: Number(required('home_port')),
    length_m: decimal('length_m', {
      maxWholeDigits: 3,
      allowZero: false,
      message: 'Unesite duljinu od 0,01 do 999,99 m s najviše dvije decimale.',
    }),
    max_people: integer('max_people', 1, maxSmallInteger),
    cabins: integer('cabins', 0, maxSmallInteger),
    berths: optionalInteger('berths', 0, maxSmallInteger),
    year_built: integer('year_built', 1900, new Date().getFullYear()),
    daily_price: decimal('daily_price', {
      maxWholeDigits: 8,
      allowZero: true,
      message: 'Unesite cijenu od 0 do 99.999.999,99 € s najviše dvije decimale.',
    }),
    description: read('description'),
    equipment: read('equipment'),
  }
  if (Array.from(values.name).length > 255) errors.name = 'Unesite najviše 255 znakova.'
  return { values, errors }
}

function toVesselFormValues(vessel: CompanyVessel): VesselCreate {
  return {
    name: vessel.name,
    manufacturer: vessel.manufacturer,
    model_name: vessel.model_name,
    category: vessel.category.id,
    home_port: vessel.home_port.id,
    length_m: normalizeDecimal(vessel.length_m),
    max_people: vessel.max_people,
    cabins: vessel.cabins,
    berths: vessel.berths ?? null,
    year_built: vessel.year_built,
    daily_price: normalizeDecimal(vessel.daily_price),
    description: vessel.description,
    equipment: vessel.equipment,
  }
}

function diffVesselUpdate(baseline: VesselCreate, values: VesselCreate): VesselUpdate {
  const patch: VesselUpdate = {}
  for (const key of Object.keys(values) as (keyof VesselCreate)[]) {
    if (values[key] !== baseline[key]) {
      Object.assign(patch, { [key]: values[key] })
    }
  }
  return patch
}

class ReconcileError extends Error {
  cause: unknown

  constructor(cause: unknown) {
    super('Failed to reconcile vessel state before retry.')
    this.cause = cause
  }
}

function mapServerErrors(error: ApiError, values: VesselCreate) {
  const fieldMessages: Partial<Record<keyof VesselCreate, string>> = {}
  const generalMessages: string[] = []
  for (const [field, messages] of Object.entries(error.errors ?? {})) {
    if (messages.length === 0) continue
    if (Object.hasOwn(values, field)) {
      fieldMessages[field as keyof VesselCreate] = messages.join(' ')
    } else {
      generalMessages.push(...messages)
    }
  }
  if (generalMessages.length === 0 && Object.keys(fieldMessages).length === 0) {
    generalMessages.push('Provjerite unesene podatke.')
  }
  return { fieldMessages, generalMessages }
}

function VesselNotFound() {
  return (
    <>
      <PageTitle title="Izmjena plovila" />
      <Stack gap="md" maw={840}>
        <Title order={1}>Izmjena plovila</Title>
        <Alert role="alert" title="Plovilo nije pronađeno">
          Traženi podaci nisu dostupni.
        </Alert>
        <div>
          <Button
            component={Link}
            to={fleetPath}
            variant="light"
            leftSection={<IconArrowLeft size={18} aria-hidden />}
          >
            Povratak na flotu
          </Button>
        </div>
      </Stack>
    </>
  )
}

interface VesselFormFieldsProps {
  title: string
  submitLabel: string
  returnTo: string
  photosBusy: boolean
  photos: ReactNode
  initialVessel?: CompanyVessel
  categories?: NamedRef[]
  ports?: NamedRef[]
  loadingOptions: boolean
  optionsError: boolean
  optionsPaused: boolean
  optionsFetching: boolean
  onRetryOptions: () => void
  isPending: boolean
  fieldErrors: Partial<Record<keyof VesselCreate, string>>
  formError: ReactNode
  formRef: React.RefObject<HTMLFormElement | null>
  formErrorRef: React.RefObject<HTMLDivElement | null>
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void
}

function VesselFormView({
  title,
  submitLabel,
  returnTo,
  photosBusy,
  photos,
  initialVessel,
  categories,
  ports,
  loadingOptions,
  optionsError,
  optionsPaused,
  optionsFetching,
  onRetryOptions,
  isPending,
  fieldErrors,
  formError,
  formRef,
  formErrorRef,
  onSubmit,
}: VesselFormFieldsProps) {
  const navigate = useNavigate()
  const optionsEmpty = !loadingOptions && !optionsError && (!categories?.length || !ports?.length)

  return (
    <Stack maw={840}>
      <Stack gap="xs" style={{ overflowWrap: 'anywhere' }}>
        <Title order={1}>{title}</Title>
        <Text size="sm" c="dimmed">
          Polja označena zvjezdicom (*) obvezna su.
          {initialVessel &&
            ' Fotografije se spremaju odmah. Odustajanjem odbacujete samo nespremljene podatke obrasca.'}
        </Text>
      </Stack>
      {loadingOptions &&
        (optionsPaused ? (
          <PausedLoad />
        ) : (
          <Group gap="xs" role="status">
            <Loader size="sm" />
            Učitavanje kategorija i luka…
          </Group>
        ))}
      {optionsError && (
        <LoadError
          message="Nije moguće učitati sve podatke za odabir kategorije i matične luke."
          pending={optionsFetching}
          retry={onRetryOptions}
        />
      )}
      {optionsEmpty && (
        <Alert color="yellow">Za spremanje plovila potrebne su kategorije i matične luke.</Alert>
      )}
      {formError && (
        <Alert ref={formErrorRef} tabIndex={-1} color="red" role="alert">
          {formError}
        </Alert>
      )}
      <Box component="form" className={styles.form} ref={formRef} onSubmit={onSubmit} noValidate>
        <Fieldset variant="unstyled" disabled={isPending || photosBusy}>
          <Stack>
            <Card>
              <Stack>
                <Title order={2} size="h4" id="basic-info">
                  Osnovni podaci
                </Title>
                <SimpleGrid role="group" aria-labelledby="basic-info" cols={{ base: 1, sm: 2 }}>
                  <TextInput
                    name="name"
                    label="Naziv"
                    required
                    defaultValue={initialVessel?.name ?? ''}
                    error={fieldErrors.name}
                  />
                  <NativeSelect
                    name="category"
                    label="Kategorija"
                    required
                    disabled={!categories?.length}
                    defaultValue={initialVessel ? String(initialVessel.category.id) : ''}
                    data={[
                      { value: '', label: 'Odaberite kategoriju' },
                      ...(categories ?? []).map(({ id, name }) => ({
                        value: String(id),
                        label: name,
                      })),
                    ]}
                    error={fieldErrors.category}
                  />
                  <TextInput
                    name="manufacturer"
                    label="Proizvođač"
                    defaultValue={initialVessel?.manufacturer ?? ''}
                    error={fieldErrors.manufacturer}
                  />
                  <SimpleGrid cols={{ base: 1, md: 2 }}>
                    <TextInput
                      name="model_name"
                      label="Model"
                      defaultValue={initialVessel?.model_name ?? ''}
                      error={fieldErrors.model_name}
                    />
                    <TextInput
                      name="year_built"
                      label="Godina proizvodnje"
                      inputMode="numeric"
                      required
                      defaultValue={initialVessel ? String(initialVessel.year_built) : ''}
                      error={fieldErrors.year_built}
                    />
                  </SimpleGrid>
                  <NativeSelect
                    name="home_port"
                    label="Matična luka"
                    required
                    disabled={!ports?.length}
                    defaultValue={initialVessel ? String(initialVessel.home_port.id) : ''}
                    data={[
                      { value: '', label: 'Odaberite luku' },
                      ...(ports ?? []).map(({ id, name }) => ({
                        value: String(id),
                        label: name,
                      })),
                    ]}
                    error={fieldErrors.home_port}
                  />
                  <TextInput
                    name="daily_price"
                    label="Dnevna cijena (€)"
                    inputMode="decimal"
                    placeholder="npr. 250,00"
                    required
                    defaultValue={
                      initialVessel ? formatDecimalInput(initialVessel.daily_price) : ''
                    }
                    error={fieldErrors.daily_price}
                  />
                </SimpleGrid>
                <Divider />
                <Title order={2} size="h4" id="specifications">
                  Tehnički podaci
                </Title>
                <SimpleGrid role="group" aria-labelledby="specifications" cols={{ base: 1, sm: 2 }}>
                  <TextInput
                    name="length_m"
                    label="Duljina (m)"
                    placeholder="npr. 12,50"
                    inputMode="decimal"
                    required
                    defaultValue={initialVessel ? formatDecimalInput(initialVessel.length_m) : ''}
                    error={fieldErrors.length_m}
                  />
                  <TextInput
                    name="max_people"
                    label="Najveći broj osoba"
                    inputMode="numeric"
                    required
                    defaultValue={initialVessel ? String(initialVessel.max_people) : ''}
                    error={fieldErrors.max_people}
                  />
                  <TextInput
                    name="cabins"
                    label="Broj kabina"
                    inputMode="numeric"
                    required
                    defaultValue={initialVessel ? String(initialVessel.cabins) : ''}
                    error={fieldErrors.cabins}
                  />
                  <TextInput
                    name="berths"
                    label="Broj ležajeva"
                    inputMode="numeric"
                    defaultValue={initialVessel?.berths != null ? String(initialVessel.berths) : ''}
                    error={fieldErrors.berths}
                  />
                </SimpleGrid>
                <Divider />
                <Title order={2} size="h4" id="extra-info">
                  Opis i oprema
                </Title>
                <SimpleGrid role="group" aria-labelledby="extra-info" cols={{ base: 1, sm: 2 }}>
                  <Textarea
                    name="description"
                    label="Opis"
                    rows={3}
                    defaultValue={initialVessel?.description ?? ''}
                    error={fieldErrors.description}
                  />
                  <Textarea
                    name="equipment"
                    label="Oprema"
                    rows={3}
                    defaultValue={initialVessel?.equipment ?? ''}
                    error={fieldErrors.equipment}
                  />
                </SimpleGrid>
              </Stack>
            </Card>
            {photos}
            <Flex direction={{ base: 'column', sm: 'row' }} justify="flex-end" gap="sm">
              <Button type="button" variant="default" onClick={() => void navigate(returnTo)}>
                Odustani
              </Button>
              <Button
                type="submit"
                leftSection={isPending && <Loader size="xs" color="currentColor" />}
                aria-busy={isPending}
                disabled={isPending || loadingOptions || optionsError || optionsEmpty}
              >
                {isPending ? 'Spremanje…' : submitLabel}
              </Button>
            </Flex>
          </Stack>
        </Fieldset>
      </Box>
    </Stack>
  )
}

function useFocusFormErrors(
  formRef: React.RefObject<HTMLFormElement | null>,
  formErrorRef: React.RefObject<HTMLDivElement | null>,
  fieldErrors: Partial<Record<keyof VesselCreate, string>>,
  formError: ReactNode,
  errorSeq: number,
  isPending: boolean,
) {
  useEffect(() => {
    if (isPending) return
    if (Object.keys(fieldErrors).length > 0) {
      const firstInvalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
      firstInvalid?.focus({ preventScroll: true })
      firstInvalid?.scrollIntoView({ block: 'center' })
    } else if (formError) {
      formErrorRef.current?.focus({ preventScroll: true })
      formErrorRef.current?.scrollIntoView({ block: 'center' })
    }
  }, [errorSeq, fieldErrors, formError, formErrorRef, formRef, isPending])
}

function NewVesselForm() {
  const uploadPhotos = usePhotoUpload()
  const { user } = useAuth()
  const [files, setFiles] = useState<File[]>([])
  const [progress, setProgress] = useState('')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const formRef = useRef<HTMLFormElement>(null)
  const formErrorRef = useRef<HTMLDivElement>(null)
  const [photosBusy, setPhotosBusy] = useState(false)
  const submitting = useRef(false)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof VesselCreate, string>>>({})
  const [formError, setFormError] = useState<ReactNode>(null)
  const [errorSeq, setErrorSeq] = useState(0)
  const categories = useQuery({
    queryKey: catalogKeys.categories(),
    queryFn: ({ signal }) => getCategories(signal),
  })
  const ports = useQuery({
    queryKey: catalogKeys.ports(),
    queryFn: ({ signal }) => getPorts(signal),
  })
  const { mutate, isPending } = useMutation({
    mutationFn: async (values: VesselCreate) => {
      const vessel = await createVessel(values)
      const { failures } = await uploadPhotos(vessel.id, files, setProgress)
      // The owner may already have opened the edit form while the uploads were in progress.
      void queryClient.invalidateQueries({ queryKey: companyKeys.vessel(vessel.id) })
      return { vessel, failures }
    },
    // Never queue or retry a creation if the connection drops during submission.
    networkMode: 'always',
    retry: false,
    onSettled: (_, error) => {
      submitting.current = false
      if (!error || isUncertainOutcome(error)) {
        void queryClient.invalidateQueries({ queryKey: companyKeys.vesselLists() })
        void queryClient.invalidateQueries({ queryKey: catalogKeys.all })
        void queryClient.invalidateQueries({ queryKey: reservationKeys.companyVessels() })
      }
    },
  })

  const loadingOptions = categories.isPending || ports.isPending
  const optionsError = categories.isError || ports.isError
  const optionsEmpty =
    !loadingOptions && !optionsError && (!categories.data?.length || !ports.data?.length)

  useFocusFormErrors(formRef, formErrorRef, fieldErrors, formError, errorSeq, isPending)

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (
      photosBusy ||
      submitting.current ||
      isPending ||
      loadingOptions ||
      optionsError ||
      optionsEmpty
    )
      return

    const { values, errors } = readVesselForm(event.currentTarget)
    setFieldErrors(errors)
    setFormError(null)
    if (Object.keys(errors).length > 0) {
      setErrorSeq((n) => n + 1)
      return
    }
    if (!navigator.onLine) {
      setFormError(
        'Mrežna veza je prekinuta. Zahtjev nije poslan. Unos je sačuvan u obrascu. Nakon povratka veze pokušajte ponovno.',
      )
      setErrorSeq((n) => n + 1)
      return
    }

    submitting.current = true
    mutate(values, {
      onSuccess: ({ vessel, failures }) => {
        if (failures.length) {
          void navigate(`${fleetPath}/${vessel.id}`, {
            replace: true,
            state: { createdId: vessel.id, ownerId: user?.id, photoFailures: failures },
          })
          return
        }
        void navigate(fleetPath, {
          replace: true,
          state: { fleetNotice: { title: 'Plovilo je dodano u flotu.', body: vessel.name } },
        })
      },
      onError: (error) => {
        if (isUncertainOutcome(error)) {
          setFormError(
            <>
              Ne možemo potvrditi je li plovilo dodano. Unos je sačuvan u obrascu. Prije ponovnog
              slanja{' '}
              <Anchor href={fleetPath} target="_blank" rel="noopener" underline="always" inherit>
                provjerite flotu (nova kartica)
              </Anchor>
              .
            </>,
          )
          setErrorSeq((n) => n + 1)
          return
        }
        if (error instanceof ApiError && error.status === 400) {
          const { fieldMessages, generalMessages } = mapServerErrors(error, values)
          setFieldErrors(fieldMessages)
          setFormError(generalMessages.join(' '))
        } else {
          setFieldErrors({})
          setFormError('Plovilo nije moguće spremiti. Pokušajte ponovno.')
        }
        setErrorSeq((n) => n + 1)
      },
    })
  }

  return (
    <VesselFormView
      title="Novo plovilo"
      photos={
        <VesselPhotos
          files={files}
          onChange={setFiles}
          progress={progress}
          busy={photosBusy}
          onBusy={setPhotosBusy}
        />
      }
      submitLabel="Spremi plovilo"
      returnTo={fleetPath}
      categories={categories.data}
      ports={ports.data}
      loadingOptions={loadingOptions}
      optionsError={optionsError}
      optionsPaused={categories.isPaused || ports.isPaused}
      optionsFetching={categories.isFetching || ports.isFetching}
      onRetryOptions={() => {
        if (categories.isError) void categories.refetch()
        if (ports.isError) void ports.refetch()
      }}
      isPending={isPending}
      photosBusy={photosBusy}
      fieldErrors={fieldErrors}
      formError={formError}
      formRef={formRef}
      formErrorRef={formErrorRef}
      onSubmit={submit}
    />
  )
}

type VesselConflict = {
  current: Partial<VesselCreate>
  fields: { key: string; label: string; stored: string; draft: string }[]
}

type CatalogueField = 'category' | 'home_port'

function withCurrentOption(options: NamedRef[], id: number | undefined, name: string | undefined) {
  if (!id || !name) return options
  return [...options.filter((option) => option.id !== id), { id, name }]
}

function describeConflict(
  form: HTMLFormElement,
  current: Partial<VesselCreate>,
  labels: Partial<Record<CatalogueField, string>>,
): VesselConflict {
  const fields = Object.entries(current).flatMap(([key, value]) => {
    const input = form.elements.namedItem(key)
    if (!(
      input instanceof HTMLInputElement ||
      input instanceof HTMLTextAreaElement ||
      input instanceof HTMLSelectElement
    ))
      return []
    function show(raw: unknown) {
      if (input instanceof HTMLSelectElement)
        return Array.from(input.options).find((o) => o.value === String(raw))?.text ?? 'Nova stavka'
      const text = String(raw ?? '')
      if (key === 'daily_price') return formatPrice(text.replace(',', '.'))
      if (key === 'length_m') return formatDecimalInput(text)
      return text || 'Nije uneseno'
    }
    const label = input.labels?.[0]?.textContent?.replace(/\s*\*$/, '') ?? 'Podatak plovila'
    const stored =
      key === 'home_port' || key === 'category' ? (labels[key] ?? show(value)) : show(value)
    return [{ key, label, stored, draft: show(input.value) }]
  })
  return { current, fields }
}

function EditVesselForm({
  vessel,
  categories,
  ports,
  returnTo,
}: {
  vessel: CompanyVesselDetail
  categories: NamedRef[]
  ports: NamedRef[]
  returnTo: string
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const formRef = useRef<HTMLFormElement>(null)
  const formErrorRef = useRef<HTMLDivElement>(null)
  const [photosBusy, setPhotosBusy] = useState(false)
  const submitting = useRef(false)
  const baselineRef = useRef<VesselCreate>(toVesselFormValues(vessel))
  const uncertainFieldsRef = useRef<Partial<VesselCreate>>({})
  const saved = useRef(false)
  const [conflicts, setConflicts] = useState<VesselConflict | null>(null)
  const [portOptions, setPortOptions] = useState(ports)
  const [categoryOptions, setCategoryOptions] = useState(categories)
  function isDirty() {
    if (!formRef.current || saved.current) return false
    const { values, errors } = readVesselForm(formRef.current)
    return (
      Object.keys(errors).length > 0 ||
      Object.keys(diffVesselUpdate(baselineRef.current, values)).length > 0
    )
  }
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof VesselCreate, string>>>({})
  const [formError, setFormError] = useState<ReactNode>(null)
  const [errorSeq, setErrorSeq] = useState(0)

  const { mutate, isPending } = useMutation({
    mutationFn: async (values: VesselCreate) => {
      if (Object.keys(uncertainFieldsRef.current).length > 0) {
        let fresh: CompanyVessel
        try {
          fresh = await getCompanyVessel(vessel.id)
        } catch (error) {
          throw new ReconcileError(error)
        }
        const freshValues = toVesselFormValues(fresh)
        const nextBaseline: VesselCreate = { ...baselineRef.current }
        const conflicts: Partial<VesselCreate> = {}
        // Only reconcile fields from the uncertain PATCH. An intentional return to
        // the original value would otherwise disappear from the next diff.
        for (const key of Object.keys(uncertainFieldsRef.current) as (keyof VesselCreate)[]) {
          if (freshValues[key] === uncertainFieldsRef.current[key]) {
            Object.assign(nextBaseline, { [key]: freshValues[key] })
          } else if (
            freshValues[key] !== baselineRef.current[key] &&
            freshValues[key] !== values[key]
          ) {
            Object.assign(conflicts, { [key]: freshValues[key] })
          }
        }
        baselineRef.current = nextBaseline
        queryClient.setQueryData(companyKeys.vessel(fresh.id), fresh)
        if (Object.keys(conflicts).length) {
          // Keep the uncertain fields until the owner actually makes a choice.
          throw new ApiError(409, 'Podaci plovila su promijenjeni.', 'vessel_changed', null, {
            current: conflicts,
            current_labels: { home_port: fresh.home_port.name, category: fresh.category.name },
          })
        }
        uncertainFieldsRef.current = {}
      }

      const patch = diffVesselUpdate(baselineRef.current, values)
      try {
        const expected = Object.fromEntries(
          (Object.keys(patch) as (keyof VesselCreate)[]).map((key) => [
            key,
            baselineRef.current[key],
          ]),
        )
        return await updateVessel(vessel.id, patch, expected)
      } catch (error) {
        if (isUncertainOutcome(error)) {
          uncertainFieldsRef.current = patch
        }
        throw error
      }
    },
    networkMode: 'always',
    retry: false,
    onSettled: (_, error) => {
      submitting.current = false
      const actualError = error instanceof ReconcileError ? error.cause : error
      if (!actualError || isUncertainOutcome(actualError)) {
        void queryClient.invalidateQueries({ queryKey: companyKeys.vesselLists() })
        void queryClient.invalidateQueries({ queryKey: companyKeys.vessel(vessel.id) })
        void queryClient.invalidateQueries({ queryKey: catalogKeys.all })
        void queryClient.invalidateQueries({ queryKey: reservationKeys.companyVessels() })
      }
    },
  })

  useFocusFormErrors(formRef, formErrorRef, fieldErrors, formError, errorSeq, isPending)

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (photosBusy || submitting.current || isPending) return

    const { values, errors } = readVesselForm(event.currentTarget)
    setFieldErrors(errors)
    setFormError(null)
    if (Object.keys(errors).length > 0) {
      setErrorSeq((n) => n + 1)
      return
    }
    if (!navigator.onLine) {
      setFormError(
        'Mrežna veza je prekinuta. Promjene nisu poslane. Unos je sačuvan u obrascu. Nakon povratka veze pokušajte ponovno.',
      )
      setErrorSeq((n) => n + 1)
      return
    }

    submitting.current = true
    mutate(values, {
      onSuccess: (updated) => {
        saved.current = true
        baselineRef.current = toVesselFormValues(updated)
        uncertainFieldsRef.current = {}
        queryClient.setQueryData(companyKeys.vessel(updated.id), (current: unknown) =>
          current && typeof current === 'object' ? { ...current, ...updated } : updated,
        )
        void navigate(returnTo, {
          replace: true,
          state: { fleetNotice: { title: 'Promjene su spremljene.', body: updated.name } },
        })
      },
      onError: (error) => {
        const isReconcileError = error instanceof ReconcileError
        const actualError = isReconcileError ? error.cause : error
        if (isUncertainOutcome(actualError)) {
          setFormError(
            <>
              Ne možemo potvrditi jesu li promjene spremljene. Unos je sačuvan u obrascu. Prije
              ponovnog slanja{' '}
              <Anchor href={returnTo} target="_blank" rel="noopener" underline="always" inherit>
                provjerite flotu (nova kartica)
              </Anchor>
              .
            </>,
          )
          setErrorSeq((n) => n + 1)
          return
        }
        if (actualError instanceof ApiError && actualError.status === 404) {
          void queryClient.invalidateQueries({ queryKey: companyKeys.vesselLists() })
          setFieldErrors({})
          setFormError('Traženo plovilo više nije dostupno.')
          setErrorSeq((n) => n + 1)
          return
        }
        if (
          actualError instanceof ApiError &&
          actualError.code === 'vessel_changed' &&
          actualError.data.current &&
          formRef.current
        ) {
          const current = actualError.data.current as Partial<VesselCreate>
          const labels = (actualError.data.current_labels ?? {}) as Partial<
            Record<CatalogueField, string>
          >
          // A port or category created in another tab may not be among the frozen options.
          setPortOptions((previous) =>
            withCurrentOption(previous, current.home_port, labels.home_port),
          )
          setCategoryOptions((previous) =>
            withCurrentOption(previous, current.category, labels.category),
          )
          setConflicts(describeConflict(formRef.current, current, labels))
          return
        }
        if (!isReconcileError && actualError instanceof ApiError && actualError.status === 400) {
          const { fieldMessages, generalMessages } = mapServerErrors(actualError, values)
          setFieldErrors(fieldMessages)
          setFormError(generalMessages.join(' '))
        } else {
          setFieldErrors({})
          setFormError('Promjene nije moguće spremiti. Pokušajte ponovno.')
        }
        setErrorSeq((n) => n + 1)
      },
    })
  }

  function resolveConflict(keepMine: boolean) {
    if (!conflicts || !formRef.current) return
    const form = formRef.current
    if (!keepMine) {
      for (const [key, value] of Object.entries(conflicts.current)) {
        const input = form.elements.namedItem(key)
        if (
          input instanceof HTMLInputElement ||
          input instanceof HTMLTextAreaElement ||
          input instanceof HTMLSelectElement
        ) {
          input.value =
            key === 'daily_price' || key === 'length_m'
              ? formatDecimalInput(String(value))
              : String(value ?? '')
          input.dispatchEvent(new Event('input', { bubbles: true }))
        }
      }
    }
    uncertainFieldsRef.current = {}
    baselineRef.current = { ...baselineRef.current, ...conflicts.current }
    setConflicts(null)
    if (keepMine) form.requestSubmit()
  }

  return (
    <>
      <UnsavedChanges isDirty={isDirty} photos />
      <Modal
        opened={!!conflicts}
        onClose={() => setConflicts(null)}
        title="Podaci plovila u međuvremenu su promijenjeni"
        classNames={{ title: styles.dialogTitle }}
        closeButtonProps={{ 'aria-label': 'Nastavi uređivati' }}
      >
        <Stack>
          <Text>Provjerite što je trenutačno spremljeno prije zamjene.</Text>
          {conflicts?.fields.map(({ key, label, stored, draft }) => (
            <div key={key} style={{ overflowWrap: 'anywhere' }}>
              <Text fw={700}>{label}</Text>
              <Text>Spremljeno: {stored}</Text>
              <Text>Vaš unos: {draft}</Text>
            </div>
          ))}
          <Button data-autofocus variant="default" onClick={() => resolveConflict(false)}>
            Preuzmi spremljeno
          </Button>
          <Button onClick={() => resolveConflict(true)}>Spremi moje vrijednosti</Button>
        </Stack>
      </Modal>
      <VesselFormView
        title={`Izmjena plovila – ${vessel.name}`}
        submitLabel="Spremi promjene"
        returnTo={returnTo}
        photos={<VesselPhotos vessel={vessel} busy={photosBusy} onBusy={setPhotosBusy} />}
        initialVessel={vessel}
        categories={categoryOptions}
        ports={portOptions}
        loadingOptions={false}
        optionsError={false}
        optionsPaused={false}
        optionsFetching={false}
        onRetryOptions={() => {}}
        isPending={isPending}
        photosBusy={photosBusy}
        fieldErrors={fieldErrors}
        formError={formError}
        formRef={formRef}
        formErrorRef={formErrorRef}
        onSubmit={submit}
      />
    </>
  )
}

function shouldRetryLoad(failureCount: number, err: unknown) {
  return failureCount < 3 && !(err instanceof ApiError && err.status < 500)
}

function EditVesselPage({ vesselId }: { vesselId: number }) {
  const { state } = useLocation()
  const returnTo = readReturnTo(state)
  const vesselQuery = useQuery({
    queryKey: companyKeys.vessel(vesselId),
    queryFn: ({ signal }) => getCompanyVessel(vesselId, signal),
    refetchOnWindowFocus: false,
    retry: shouldRetryLoad,
  })
  const categories = useQuery({
    queryKey: catalogKeys.categories(),
    queryFn: ({ signal }) => getCategories(signal),
    refetchOnWindowFocus: false,
    retry: shouldRetryLoad,
  })
  const ports = useQuery({
    queryKey: catalogKeys.ports(),
    queryFn: ({ signal }) => getPorts(signal),
    refetchOnWindowFocus: false,
    retry: shouldRetryLoad,
  })

  // Freeze the initial snapshot once all three resources have loaded so a background
  // refetch never remounts the form or clears unsaved user input.
  const [snapshot, setSnapshot] = useState<{
    vessel: CompanyVesselDetail
    categories: NamedRef[]
    ports: NamedRef[]
  } | null>(null)

  const isInitialFetching = vesselQuery.isFetching || categories.isFetching || ports.isFetching
  const isInitialPaused = vesselQuery.isPaused || categories.isPaused || ports.isPaused
  const isReady =
    vesselQuery.isSuccess &&
    categories.isSuccess &&
    ports.isSuccess &&
    !isInitialFetching &&
    !isInitialPaused

  if (!snapshot && isReady) {
    setSnapshot({
      vessel: vesselQuery.data,
      categories: categories.data,
      ports: ports.data,
    })
  }

  if (vesselQuery.error instanceof ApiError) {
    // Drop the frozen form on loss of access. A retry must load a fresh snapshot.
    if (snapshot && [403, 404].includes(vesselQuery.error.status)) setSnapshot(null)
    if (vesselQuery.error.status === 404) return <VesselNotFound />
  }

  const pageTitle = snapshot ? `Izmjena plovila – ${snapshot.vessel.name}` : 'Izmjena plovila'

  if (snapshot) {
    return (
      <>
        <PageTitle title={pageTitle} />
        <EditVesselForm
          // Keep the text fields frozen, but include uploads completed after this form opened.
          vessel={{
            ...snapshot.vessel,
            photos: vesselQuery.data?.photos ?? snapshot.vessel.photos,
          }}
          categories={snapshot.categories}
          ports={snapshot.ports}
          returnTo={returnTo}
        />
      </>
    )
  }

  if (isInitialPaused) {
    return (
      <>
        <PageTitle title="Izmjena plovila" />
        <Stack gap="md" maw={840}>
          <Title order={1}>Izmjena plovila</Title>
          <PausedLoad />
        </Stack>
      </>
    )
  }

  if (vesselQuery.isError || categories.isError || ports.isError) {
    return (
      <>
        <PageTitle title="Izmjena plovila" />
        <Stack gap="md" maw={840}>
          <Title order={1}>Izmjena plovila</Title>
          <LoadError
            message="Podatke o plovilu nije moguće učitati."
            pending={isInitialFetching}
            retry={() => {
              if (vesselQuery.isError) void vesselQuery.refetch()
              if (categories.isError) void categories.refetch()
              if (ports.isError) void ports.refetch()
            }}
          />
        </Stack>
      </>
    )
  }

  return (
    <>
      <PageTitle title="Izmjena plovila" />
      <Stack gap="md" maw={840}>
        <Title order={1}>Izmjena plovila</Title>
        <PageLoader />
      </Stack>
    </>
  )
}

function VesselFormPage() {
  const { id } = useParams()
  const { user } = useAuth()
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [id])
  if (!id) return <NewVesselForm key={user?.id} />
  const vesselId = Number(id)
  const validId = /^[1-9]\d*$/.test(id) && Number.isSafeInteger(vesselId)
  if (!validId) return <VesselNotFound />
  return <EditVesselPage key={`${user?.id}-${vesselId}`} vesselId={vesselId} />
}

export default VesselFormPage
