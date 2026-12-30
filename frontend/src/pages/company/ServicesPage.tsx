import {
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  EmptyState,
  Group,
  Modal,
  NativeSelect,
  Pagination,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core'
import { useFocusReturn } from '@mantine/hooks'
import { IconCircleCheck, IconCircleMinus, IconPlus, IconSparkles } from '@tabler/icons-react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type SubmitEvent } from 'react'
import { Navigate, useSearchParams } from 'react-router'
import { authKeys, type CurrentUser } from '../../api/auth'
import { PAGE_SIZE } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  companyKeys,
  createService,
  getCompanyServices,
  removeCompanyData,
  updateService,
  type CompanyService,
  type ServiceInput,
} from '../../api/company'
import { reservationKeys } from '../../api/reservations'
import { useAuth } from '../../auth/AuthContext'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import { formatPrice } from '../../utils/format'
import ForbiddenPage from '../errors/ForbiddenPage'
import styles from './ServicesPage.module.css'

type FieldErrors = Partial<Record<keyof ServiceInput, string>>

const PRICE_ERROR = 'Unesite cijenu od 0 do 99.999.999,99 € s najviše dvije decimale.'

function pageFromSearch(searchParams: URLSearchParams): number {
  const page = Number(searchParams.get('page') ?? 1)
  return Number.isSafeInteger(page) && page > 0 ? page : 1
}

function hasStatus(error: unknown, status: number) {
  return error instanceof ApiError && error.status === status
}

// Accepts a Croatian decimal comma. The amount stays text all the way to the API.
function readPrice(value: string): string | null {
  const [, whole, fraction = ''] = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value) ?? []
  if (whole === undefined) return null
  const digits = whole.replace(/^0+(?=\d)/, '')
  return digits.length > 8 ? null : `${digits}.${fraction.padEnd(2, '0')}`
}

function readForm(form: HTMLFormElement) {
  const data = new FormData(form)
  const read = (field: keyof ServiceInput) => String(data.get(field) ?? '').trim()
  const errors: FieldErrors = {}
  const price = readPrice(read('price'))

  if (!read('name')) errors.name = 'Ovo je polje obvezno.'
  if (!read('price')) errors.price = 'Ovo je polje obvezno.'
  else if (price === null) errors.price = PRICE_ERROR

  const values = {
    name: read('name'),
    price: price ?? '',
    description: read('description'),
    is_active: read('is_active') === 'true',
  } satisfies ServiceInput
  return { values, errors }
}

// PATCH sends only the changed fields, so it cannot undo someone else's edit of the others.
function changedFields(values: Required<ServiceInput>, service: CompanyService) {
  return Object.fromEntries(
    Object.entries(values).filter(
      ([field, value]) => service[field as keyof ServiceInput] !== value,
    ),
  ) as Partial<ServiceInput>
}

// The server could have saved the service before the response was lost.
function isUncertainOutcome(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500
}

function serverErrors(error: Error): { fields: FieldErrors; message: string } {
  if (isUncertainOutcome(error)) {
    return {
      fields: {},
      message:
        'Ne možemo potvrditi je li usluga spremljena. Zatvorite dijalog i provjerite osvježeni popis prije ponovnog unosa.',
    }
  }
  if (hasStatus(error, 404)) return { fields: {}, message: 'Ova usluga više nije dostupna.' }
  if (!hasStatus(error, 400)) {
    return { fields: {}, message: 'Uslugu nije moguće spremiti. Pokušajte ponovno.' }
  }

  const fields: FieldErrors = {}
  const general: string[] = []
  for (const [field, messages] of Object.entries((error as ApiError).errors ?? {})) {
    if (['name', 'price', 'description', 'is_active'].includes(field)) {
      fields[field as keyof ServiceInput] = messages.join(' ')
    } else {
      general.push(...messages)
    }
  }
  if (general.length === 0 && Object.keys(fields).length === 0) {
    general.push('Provjerite unesene podatke.')
  }
  return { fields, message: general.join(' ') }
}

function ServiceStatus({ active }: { active: boolean }) {
  const Icon = active ? IconCircleCheck : IconCircleMinus
  return (
    <Badge
      variant="light"
      color={active ? 'green' : 'gray'}
      className={active ? styles.active : styles.inactive}
      leftSection={<Icon size={15} aria-hidden />}
      size="lg"
      tt="none"
      miw="max-content"
    >
      {active ? 'Aktivna' : 'Neaktivna'}
    </Badge>
  )
}

function ServiceDialog({
  service,
  onClose,
  onSaved,
}: {
  // Without a service the dialog adds a new one.
  service?: CompanyService
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const client = useQueryClient()
  const { user } = useAuth()
  // The session may have changed in another tab while the write was in flight.
  const isSameUser = () =>
    user && client.getQueryData<CurrentUser | null>(authKeys.me())?.id === user.id
  const formRef = useRef<HTMLFormElement>(null)
  const alertRef = useRef<HTMLDivElement>(null)
  // State updates only on the next render, so a fast second submit needs a synchronous guard.
  const sending = useRef(false)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState('')
  const [discard, setDiscard] = useState(false)
  const [matches, setMatches] = useState<CompanyService[]>([])
  const [reviewed, setReviewed] = useState(false)
  const review = useRef<HTMLDivElement>(null)

  const save = useMutation({
    mutationFn: (values: Required<ServiceInput>) =>
      service
        ? updateService(service.id, changedFields(values, service))
        : createService({ ...values, reviewed_services: reviewed ? matches : undefined }),
    // Never queue or repeat a write when the connection drops.
    networkMode: 'always',
    retry: false,
    onSuccess: (saved) => {
      if (!isSameUser()) return
      onSaved(
        service
          ? `Promjene usluge „${saved.name}” su spremljene.`
          : `Usluga „${saved.name}” je dodana.`,
      )
    },
    onError: (error) => {
      if (!isSameUser()) return
      if (hasStatus(error, 403)) {
        // Hide the price list at once. Only a successful refresh can bring it back.
        client.setQueriesData({ queryKey: companyKeys.services(), type: 'active' }, () => null)
        removeCompanyData(client)
        onClose()
        return
      }
      if (
        error instanceof ApiError &&
        error.code === 'service_name_exists' &&
        Array.isArray(error.data.matches)
      ) {
        setMatches(error.data.matches as CompanyService[])
        setReviewed(false)
        return
      }
      const { fields, message } = serverErrors(error)
      setFieldErrors(fields)
      setFormError(message)
    },
    onSettled: (_, error) => {
      sending.current = false
      if (!isSameUser()) return
      if (error instanceof ApiError && error.status < 500 && ![403, 404].includes(error.status))
        return
      const services = { queryKey: companyKeys.services() }
      // Keep the 403 marker until access is confirmed. Otherwise, a stale row must not
      // become the basis for another PATCH if the refresh fails.
      if (hasStatus(error, 403)) void client.invalidateQueries(services)
      else void client.resetQueries(services)
      // Public vessel services and quotes use the same price list.
      void client.invalidateQueries({ queryKey: reservationKeys.all })
    },
  })
  const busy = save.isPending
  const uncertain = save.isError && isUncertainOutcome(save.error)

  useEffect(() => {
    if (busy) return
    const invalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
    if (invalid) invalid.focus()
    else if (formError) alertRef.current?.focus()
    else if (matches.length) review.current?.focus()
  }, [fieldErrors, formError, matches, busy])

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current || uncertain || discard || (matches.length && !reviewed) || !isSameUser())
      return
    const { values, errors } = readForm(event.currentTarget)
    setFieldErrors(errors)
    setFormError('')
    if (Object.keys(errors).length > 0) return
    if (service && Object.keys(changedFields(values, service)).length === 0) return onClose()
    if (!navigator.onLine) {
      setFormError('Nema internetske veze. Zahtjev nije poslan, a unos je sačuvan.')
      return
    }
    sending.current = true
    save.mutate(values)
  }

  return (
    <Modal
      opened
      onClose={() => {
        if (busy) return
        if (discard) return setDiscard(false)
        const form = formRef.current
        if (form && !uncertain) {
          const data = new FormData(form)
          const dirty = service
            ? Object.keys(changedFields(readForm(form).values, service)).length > 0
            : !!(
                data.get('name') ||
                data.get('description') ||
                data.get('price') ||
                data.get('is_active') !== 'true'
              )
          if (dirty) return setDiscard(true)
        }
        onClose()
      }}
      size="lg"
      title={service ? 'Izmijeni uslugu' : 'Dodaj uslugu'}
      classNames={{ title: styles.dialogTitle }}
      closeButtonProps={{ 'aria-label': 'Zatvori dijalog', disabled: busy, miw: 44, mih: 44 }}
      returnFocus={false}
    >
      <form ref={formRef} className={styles.form} onSubmit={submit} noValidate>
        <Stack>
          <Text size="sm">
            Usluga vrijedi za sva plovila vaše tvrtke.
            {service && ' Nova cijena vrijedi samo za nove zahtjeve.'}
          </Text>
          {formError && (
            <Alert ref={alertRef} tabIndex={-1} color="red" role="alert">
              {formError}
            </Alert>
          )}
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput
              name="name"
              label="Naziv"
              required
              maxLength={255}
              defaultValue={service?.name}
              onChange={() => {
                setMatches([])
                setReviewed(false)
              }}
              error={fieldErrors.name}
              disabled={busy}
              data-autofocus
            />
            <TextInput
              name="price"
              label="Cijena po najmu (€)"
              required
              inputMode="decimal"
              placeholder="npr. 85,00"
              defaultValue={service?.price.replace('.', ',')}
              error={fieldErrors.price}
              disabled={busy}
            />
            <Textarea
              name="description"
              label="Opis"
              rows={3}
              defaultValue={service?.description}
              error={fieldErrors.description}
              disabled={busy}
            />
            <NativeSelect
              name="is_active"
              label="Status"
              defaultValue={String(service?.is_active ?? true)}
              data={[
                { value: 'true', label: 'Aktivna' },
                { value: 'false', label: 'Neaktivna' },
              ]}
              error={fieldErrors.is_active}
              disabled={busy}
            />
          </SimpleGrid>
          {matches.length > 0 && (
            <Alert color="orange" ref={review} tabIndex={-1} title="Isti naziv već postoji">
              <Stack gap="xs">
                <Text>Provjerite razlike. Korisnik može odabrati i platiti obje usluge.</Text>
                {matches.map((item) => (
                  <Text key={item.id} className={styles.wrap}>
                    {item.name} · {formatPrice(item.price)} ·{' '}
                    {item.is_active ? 'Aktivna' : 'Neaktivna'} · {item.description || 'Bez opisa'}
                  </Text>
                ))}
                <Checkbox
                  checked={reviewed}
                  disabled={busy}
                  onChange={(e) => setReviewed(e.currentTarget.checked)}
                  label="Želim dodati zasebnu uslugu istog naziva"
                />
              </Stack>
            </Alert>
          )}
          <Group justify="flex-end">
            <Button type="button" variant="default" disabled={busy} onClick={onClose}>
              Odustani
            </Button>
            <Button
              type="submit"
              loading={busy}
              disabled={busy || uncertain || (matches.length > 0 && !reviewed)}
            >
              Spremi uslugu
            </Button>
          </Group>
        </Stack>
      </form>
      <Modal
        opened={discard}
        onClose={() => setDiscard(false)}
        title="Odbaciti izmjene usluge?"
        withCloseButton={false}
      >
        <Group justify="flex-end">
          <Button data-autofocus variant="default" onClick={() => setDiscard(false)}>
            Nastavi uređivati
          </Button>
          <Button color="red.9" onClick={onClose}>
            Odbaci izmjene
          </Button>
        </Group>
      </Modal>
    </Modal>
  )
}

function EditButton({ service, onEdit }: { service: CompanyService; onEdit: () => void }) {
  return (
    <Button
      variant="light"
      size="sm"
      aria-label={`Izmijeni uslugu ${service.name}`}
      onClick={onEdit}
    >
      Izmijeni
    </Button>
  )
}

function ServiceList({
  services,
  onEdit,
}: {
  services: CompanyService[]
  onEdit: (service: CompanyService) => void
}) {
  return (
    <>
      <Card visibleFrom="md" p={0}>
        <Table
          tabularNums
          aria-label={
            services[0]?.is_active ? 'Aktivne dodatne usluge' : 'Isključene dodatne usluge'
          }
        >
          <Table.Thead bg="blue.0">
            <Table.Tr>
              <Table.Th>Usluga</Table.Th>
              <Table.Th>Opis</Table.Th>
              <Table.Th ta="right">Cijena po najmu</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Radnja</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {services.map((service) => (
              <Table.Tr key={service.id}>
                <Table.Td miw="8rem" fw={600} className={styles.wrap}>
                  {service.name}
                </Table.Td>
                <Table.Td miw="8rem" className={styles.wrap}>
                  {service.description || '–'}
                </Table.Td>
                <Table.Td ta="right" style={{ whiteSpace: 'nowrap' }}>
                  {formatPrice(service.price)}
                </Table.Td>
                <Table.Td>
                  <ServiceStatus active={service.is_active} />
                </Table.Td>
                <Table.Td>
                  <EditButton service={service} onEdit={() => onEdit(service)} />
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Card>
      <SimpleGrid hiddenFrom="md" cols={{ base: 1, sm: 2 }}>
        {services.map((service) => (
          <Card key={service.id} component="article" aria-label={service.name}>
            <Stack gap="xs" h="100%">
              <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                <Text
                  fw={600}
                  className={styles.wrap}
                  style={{ flex: '1 1 max-content', minWidth: 0 }}
                >
                  {service.name}
                </Text>
                <ServiceStatus active={service.is_active} />
              </Group>
              {service.description && (
                <Text size="sm" c="dimmed" className={styles.wrap}>
                  {service.description}
                </Text>
              )}
              <Group justify="space-between" gap="xs" mt="auto">
                <div>
                  <Text size="xs" c="dimmed">
                    Cijena po najmu
                  </Text>
                  <Text fw={600}>{formatPrice(service.price)}</Text>
                </div>
                <EditButton service={service} onEdit={() => onEdit(service)} />
              </Group>
            </Stack>
          </Card>
        ))}
      </SimpleGrid>
    </>
  )
}

function Services() {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const page = pageFromSearch(searchParams)
  const [dialog, setDialog] = useState<{ service?: CompanyService } | null>(null)
  const [notice, setNotice] = useState('')
  const noticeRef = useRef<HTMLDivElement>(null)
  const query = useQuery({
    queryKey: companyKeys.servicePage(page),
    queryFn: ({ signal }) =>
      getCompanyServices(page, signal).catch((error: unknown) => {
        if (signal.aborted || !hasStatus(error, 403)) throw error
        removeCompanyData(queryClient)
        return null
      }),
    placeholderData: keepPreviousData,
    // A 4xx answer, such as a page past the end, would not change on retry.
    retry: (count, error) => count < 3 && !(error instanceof ApiError && error.status < 500),
  })
  const { data, error } = query

  // After a save the confirmation takes focus; after a cancel the button that opened the dialog.
  useFocusReturn({ opened: dialog !== null, shouldReturnFocus: !notice })
  useEffect(() => {
    if (notice) noticeRef.current?.focus()
  }, [notice])

  function open(service?: CompanyService) {
    setNotice('')
    setDialog({ service })
  }

  // A 403 must also discard the old edit target if the same user later regains access.
  if (data === null) {
    if (dialog) setDialog(null)
    if (notice) setNotice('')
    return <ForbiddenPage />
  }
  // An edited or outdated link can point past the last page.
  if (hasStatus(error, 404) && page > 1) return <Navigate to="." replace />

  const addButton = (
    <Button leftSection={<IconPlus size={18} aria-hidden />} onClick={() => open()}>
      Dodaj uslugu
    </Button>
  )

  return (
    <Stack>
      <Group justify="space-between" align="flex-end" gap="xs">
        <div>
          <Title order={1}>Dodatne usluge</Title>
          <Text>Katalog vrijedi za sva plovila vaše tvrtke.</Text>
        </div>
        {data && data.count > 0 && addButton}
      </Group>

      {notice && (
        <Alert
          ref={noticeRef}
          tabIndex={-1}
          color="green"
          role="status"
          className={styles.wrap}
          withCloseButton
          closeButtonLabel="Zatvori potvrdu"
          onClose={() => setNotice('')}
        >
          {notice}
        </Alert>
      )}

      {query.isPaused && <PausedLoad previousResults={data !== undefined} />}
      {query.isPending && !query.isPaused && <PageLoader />}
      {error && (
        <LoadError
          message={
            data
              ? 'Usluge nije moguće osvježiti. Prikazani su posljednji učitani podaci.'
              : 'Usluge nije moguće učitati.'
          }
          retry={() => void query.refetch()}
          pending={query.isFetching}
        />
      )}
      {query.isPlaceholderData && !query.isPaused && (
        <Text role="status">Učitavanje stranice…</Text>
      )}

      {data?.count === 0 && (
        <EmptyState
          icon={<IconSparkles aria-hidden />}
          title="Još nemate dodatnih usluga"
          description="Dodajte prvu uslugu koju korisnici mogu odabrati uz najam."
        >
          {addButton}
        </EmptyState>
      )}
      {data && data.count > 0 && (
        <>
          <Box aria-busy={query.isPlaceholderData} inert={query.isPlaceholderData}>
            <Stack>
              {[true, false].map((active) => {
                const services = data.results.filter((item) => item.is_active === active)
                if (!services.length) return null
                return (
                  <Stack key={String(active)} gap="xs">
                    <Title order={2} size="h3">
                      {active ? 'U ponudi za najam' : 'Isključeno iz ponude'}
                    </Title>
                    <ServiceList services={services} onEdit={open} />
                  </Stack>
                )
              })}
            </Stack>
          </Box>
          <Pagination
            role="navigation"
            aria-label="Stranice usluga"
            total={Math.ceil(data.count / PAGE_SIZE)}
            value={page}
            hideWithOnePage
            onChange={(next) => {
              setSearchParams(next === 1 ? {} : { page: String(next) })
              window.scrollTo({ top: 0 })
            }}
          />
        </>
      )}

      {dialog && (
        <ServiceDialog
          service={dialog.service}
          onClose={() => setDialog(null)}
          onSaved={(message) => {
            setDialog(null)
            setNotice(message)
          }}
        />
      )}
    </Stack>
  )
}

// A login from another tab must not leave the previous user's dialog or message on the screen.
function ServicesPage() {
  const { user } = useAuth()
  return <Services key={user?.id} />
}

export default ServicesPage
