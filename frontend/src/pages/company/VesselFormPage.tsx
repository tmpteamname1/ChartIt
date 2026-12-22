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
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, type SubmitEvent, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { ApiError } from '../../api/client'
import { catalogKeys, getCategories, getPorts } from '../../api/catalog'
import { companyKeys, createVessel, type VesselCreate } from '../../api/company'
import { UnavailablePage } from '../../components/UnavailablePage'
import { LoadError } from '../../components/LoadError'
import { PausedLoad } from '../../components/PageLoader'
import styles from './Fleet.module.css'

const fleetPath = '/tvrtka/flota'
const maxSmallInteger = 32_767

function isUncertainOutcome(error: unknown) {
  // A lost response or server error can occur after the vessel was saved.
  return !(error instanceof ApiError) || error.status >= 500
}

function readVesselForm(form: HTMLFormElement) {
  const data = new FormData(form)
  const errors: Partial<Record<keyof VesselCreate, string>> = {}
  const read = (field: keyof VesselCreate) => String(data.get(field) ?? '').trim()

  function required(field: keyof VesselCreate) {
    const value = read(field)
    if (!value) errors[field] = 'Ovo je polje obvezno.'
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
    category: Number(required('category')),
    home_port: Number(required('home_port')),
    length_m: decimal('length_m', {
      maxWholeDigits: 3,
      allowZero: false,
      message: 'Unesite duljinu od 0,01 do 999,99 m s najviše dvije decimale.',
    }),
    max_people: integer('max_people', 1, maxSmallInteger),
    cabins: integer('cabins', 0, maxSmallInteger),
    year_built: integer('year_built', 1900, new Date().getFullYear()),
    daily_price: decimal('daily_price', {
      maxWholeDigits: 8,
      allowZero: true,
      message: 'Unesite cijenu od 0 do 99.999.999,99 € s najviše dvije decimale.',
    }),
    description: read('description'),
    equipment: read('equipment'),
  }
  return { values, errors }
}

function NewVesselForm() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const formRef = useRef<HTMLFormElement>(null)
  const formErrorRef = useRef<HTMLDivElement>(null)
  const submitting = useRef(false)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof VesselCreate, string>>>({})
  const [formError, setFormError] = useState<ReactNode>(null)
  const categories = useQuery({
    queryKey: catalogKeys.categories(),
    queryFn: ({ signal }) => getCategories(signal),
  })
  const ports = useQuery({
    queryKey: catalogKeys.ports(),
    queryFn: ({ signal }) => getPorts(signal),
  })
  const { mutate, isPending } = useMutation({
    mutationFn: createVessel,
    // Never queue or retry a creation if the connection drops during submission.
    networkMode: 'always',
    retry: false,
    onSettled: (_, error) => {
      submitting.current = false
      if (!error || isUncertainOutcome(error)) {
        return queryClient.invalidateQueries({ queryKey: companyKeys.all })
      }
    },
  })

  const loadingOptions = categories.isPending || ports.isPending
  const optionsError = categories.isError || ports.isError
  const optionsEmpty =
    !loadingOptions && !optionsError && (!categories.data?.length || !ports.data?.length)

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
  }, [fieldErrors, formError, isPending])

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current || isPending || loadingOptions || optionsError || optionsEmpty) return

    const { values, errors } = readVesselForm(event.currentTarget)
    setFieldErrors(errors)
    setFormError(null)
    if (Object.keys(errors).length > 0) return
    if (!navigator.onLine) {
      setFormError(
        'Mrežna veza je prekinuta. Zahtjev nije poslan. Unos je sačuvan u obrascu. Nakon povratka veze pokušajte ponovno.',
      )
      return
    }

    submitting.current = true
    mutate(values, {
      onSuccess: (vessel) => {
        void navigate(fleetPath, { replace: true, state: { createdVesselName: vessel.name } })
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
          return
        }
        const fieldMessages: Partial<Record<keyof VesselCreate, string>> = {}
        const generalMessages: string[] = []
        if (error instanceof ApiError && error.status === 400) {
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
        } else {
          generalMessages.push('Plovilo nije moguće spremiti. Pokušajte ponovno.')
        }
        setFieldErrors(fieldMessages)
        setFormError(generalMessages.join(' '))
      },
    })
  }

  return (
    <Stack maw={840}>
      <Stack gap="xs">
        <Title order={1}>Novo plovilo</Title>
        <Text size="sm" c="dimmed">
          Polja označena zvjezdicom (*) obvezna su.
        </Text>
      </Stack>
      {loadingOptions &&
        (categories.isPaused || ports.isPaused ? (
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
          pending={categories.isFetching || ports.isFetching}
          retry={() => {
            if (categories.isError) void categories.refetch()
            if (ports.isError) void ports.refetch()
          }}
        />
      )}
      {optionsEmpty && (
        <Alert color="yellow">Za dodavanje plovila potrebne su kategorije i matične luke.</Alert>
      )}
      {formError && (
        <Alert ref={formErrorRef} tabIndex={-1} color="red" role="alert">
          {formError}
        </Alert>
      )}
      <Box component="form" className={styles.form} ref={formRef} onSubmit={submit} noValidate>
        <Fieldset variant="unstyled" disabled={isPending} aria-busy={isPending}>
          <Stack>
            <Card>
              <Stack>
                <Title order={2} size="h4" id="basic-info">
                  Osnovni podaci
                </Title>
                <SimpleGrid role="group" aria-labelledby="basic-info" cols={{ base: 1, sm: 2 }}>
                  <TextInput name="name" label="Naziv" required error={fieldErrors.name} />
                  <NativeSelect
                    name="category"
                    label="Kategorija"
                    required
                    disabled={!categories.data?.length}
                    data={[
                      { value: '', label: 'Odaberite kategoriju' },
                      ...(categories.data ?? []).map(({ id, name }) => ({
                        value: String(id),
                        label: name,
                      })),
                    ]}
                    error={fieldErrors.category}
                  />
                  <NativeSelect
                    name="home_port"
                    label="Matična luka"
                    required
                    disabled={!ports.data?.length}
                    data={[
                      { value: '', label: 'Odaberite luku' },
                      ...(ports.data ?? []).map(({ id, name }) => ({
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
                    error={fieldErrors.length_m}
                  />
                  <TextInput
                    name="max_people"
                    label="Najveći broj osoba"
                    inputMode="numeric"
                    required
                    error={fieldErrors.max_people}
                  />
                  <TextInput
                    name="cabins"
                    label="Broj kabina"
                    inputMode="numeric"
                    required
                    error={fieldErrors.cabins}
                  />
                  <TextInput
                    name="year_built"
                    label="Godina izgradnje"
                    inputMode="numeric"
                    required
                    error={fieldErrors.year_built}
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
                    error={fieldErrors.description}
                  />
                  <Textarea
                    name="equipment"
                    label="Oprema"
                    rows={3}
                    error={fieldErrors.equipment}
                  />
                </SimpleGrid>
              </Stack>
            </Card>
            <Flex direction={{ base: 'column', sm: 'row' }} justify="flex-end" gap="sm">
              <Button type="button" variant="default" onClick={() => void navigate(fleetPath)}>
                Odustani
              </Button>
              <Button
                type="submit"
                leftSection={isPending && <Loader size="xs" color="currentColor" />}
                aria-busy={isPending}
                disabled={isPending || loadingOptions || optionsError || optionsEmpty}
              >
                {isPending ? 'Spremanje…' : 'Spremi plovilo'}
              </Button>
            </Flex>
          </Stack>
        </Fieldset>
      </Box>
    </Stack>
  )
}

function VesselFormPage() {
  const { id } = useParams()
  return id ? <UnavailablePage title="Plovilo" back="fleet" /> : <NewVesselForm />
}

export default VesselFormPage
