import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Group,
  Modal,
  Pagination,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useFocusReturn } from '@mantine/hooks'
import {
  IconCircleCheck,
  IconCircleMinus,
  IconLock,
  IconPlus,
  IconUsers,
} from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Navigate, useSearchParams } from 'react-router'
import { PAGE_SIZE } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  addEmployee,
  companyKeys,
  getCompanyProfile,
  getEmployees,
  updateEmployee,
  type Employee,
  type EmployeeUpdate,
} from '../../api/company'
import { useAuth } from '../../auth/AuthContext'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import styles from './EmployeesPage.module.css'

type Dialog = { kind: 'add' } | { kind: 'edit' | 'deactivate'; employee: Employee }
type Change = { email: string } | { id: number; data: EmployeeUpdate }
const wrap = { overflowWrap: 'anywhere' } as const
const titles = {
  add: 'Dodaj djelatnika',
  edit: 'Uredi ime i prezime',
  deactivate: 'Ukloni pristup tvrtki',
}

function nameOf(employee: Employee) {
  return [employee.first_name, employee.last_name].join(' ').trim() || 'Ime nije navedeno'
}

function Status({ employee }: { employee: Employee }) {
  if (employee.deactivated_by_admin)
    return (
      <Text size="sm" fw={600}>
        Račun je deaktivirao administrator
      </Text>
    )
  const Icon = employee.is_active ? IconCircleCheck : IconCircleMinus
  return (
    <Badge
      variant="light"
      color={employee.is_active ? 'green' : 'gray'}
      className={employee.is_active ? styles.active : styles.inactive}
      leftSection={<Icon size={15} aria-hidden />}
      size="lg"
      tt="none"
      miw="max-content"
    >
      {employee.is_active ? 'Aktivan' : 'Neaktivan · bez pristupa'}
    </Badge>
  )
}

function Staff({
  employees,
  company,
  refreshWarning,
  onClearSearch,
}: {
  employees: Employee[]
  company: string
  refreshWarning: ReactNode
  onClearSearch: () => void
}) {
  const client = useQueryClient()
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [params] = useSearchParams()
  const [emailDraft, setEmailDraft] = useState('')
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [notice, setNotice] = useState('')
  const [emailError, setEmailError] = useState('')
  const formRef = useRef<HTMLFormElement>(null)
  const confirmation = useRef<HTMLDivElement>(null)
  const unconfirmedRef = useRef<HTMLDivElement>(null)
  useFocusReturn({ opened: dialog !== null, shouldReturnFocus: !notice })
  useEffect(() => {
    if (notice) confirmation.current?.focus()
  }, [notice])
  useEffect(() => {
    if (unconfirmed) {
      unconfirmedRef.current?.focus({ preventScroll: true })
      unconfirmedRef.current?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [unconfirmed])
  const change = useMutation({
    networkMode: 'always',
    mutationFn: (input: Change) =>
      'email' in input ? addEmployee(input.email) : updateEmployee(input.id, input.data),
    onSuccess: async (result, input) => {
      setDialog(null)
      const message =
        'email' in input
          ? 'Djelatnik je dodan'
          : input.data.is_active === undefined
            ? 'Podaci su spremljeni'
            : result.is_active
              ? 'Djelatnik je aktiviran'
              : 'Pristup tvrtki je uklonjen'
      setNotice(message + ' · ' + nameOf(result) + ' (' + result.email + ').')
      await client.invalidateQueries({ queryKey: companyKeys.employees() })
    },
    onError: (err) => {
      if (!(err instanceof ApiError) || err.status >= 500) {
        setDialog(null)
        setUnconfirmed(true)
        void client.resetQueries({ queryKey: companyKeys.employees() })
      }
    },
  })
  const error = change.error
  const fields = error instanceof ApiError ? error.errors : null
  const message =
    fields?.is_active?.[0] ??
    (error instanceof ApiError && error.status < 500 && error.code !== 'error'
      ? error.message
      : 'Promjenu nije moguće spremiti. Pokušajte ponovno.')
  const busy = change.isPending
  useEffect(() => {
    if (error || emailError)
      formRef.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus()
  }, [error, emailError])
  function open(next: Dialog | null) {
    if (busy) return
    change.reset()
    setNotice('')
    setEmailError('')
    setEmailDraft('')
    setUnconfirmed(false)
    setDialog(next)
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!dialog || busy) return
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) ?? '').trim()
    if (dialog.kind === 'add') {
      const email = value('email')
      if (!email) return setEmailError('Unesite adresu e-pošte.')
      change.mutate({ email })
    } else {
      const { employee } = dialog
      const data: EmployeeUpdate = {}
      if (dialog.kind === 'deactivate') data.is_active = false
      else {
        for (const key of ['first_name', 'last_name'] as const) {
          if (value(key) !== employee[key]) data[key] = value(key)
        }
        if (!Object.keys(data).length) return open(null)
      }
      change.mutate({ id: employee.id, data })
    }
  }
  function actions(employee: Employee) {
    const active = employee.is_active
    return (
      <Stack gap="xs">
        <Group gap="xs">
          <Button
            size="sm"
            variant="light"
            disabled={busy}
            onClick={() => open({ kind: 'edit', employee })}
          >
            Uredi ime i prezime
          </Button>
          <Button
            size="sm"
            variant="subtle"
            color={active ? 'red' : 'green'}
            className={active ? styles.deactivate : styles.active}
            loading={
              !active &&
              busy &&
              change.variables &&
              'id' in change.variables &&
              change.variables.id === employee.id
            }
            disabled={busy || employee.deactivated_by_admin}
            onClick={() => {
              if (active) open({ kind: 'deactivate', employee })
              else {
                setNotice('')
                setUnconfirmed(false)
                change.mutate({ id: employee.id, data: { is_active: true } })
              }
            }}
          >
            {active ? 'Ukloni pristup tvrtki' : 'Aktiviraj'}
          </Button>
        </Group>
        {!dialog &&
          error &&
          change.variables &&
          'id' in change.variables &&
          change.variables.id === employee.id && (
            <Text role="alert" c="red.9" size="sm" maw={300}>
              {message}
            </Text>
          )}
      </Stack>
    )
  }
  const addButton = (
    <Button
      disabled={busy}
      leftSection={<IconPlus size={18} aria-hidden />}
      onClick={() => open({ kind: 'add' })}
    >
      Dodaj djelatnika
    </Button>
  )
  const hasSearch = Boolean(params.get('search')?.trim())
  return (
    <>
      {employees.length > 0 && <Group justify="flex-end">{addButton}</Group>}
      {unconfirmed && (
        <Alert
          ref={unconfirmedRef}
          tabIndex={-1}
          role="alert"
          color="orange"
          withCloseButton
          closeButtonLabel="Zatvori upozorenje"
          onClose={() => setUnconfirmed(false)}
        >
          Odgovor nije potvrđen. Provjerite osvježeni popis djelatnika.
        </Alert>
      )}
      {notice && (
        <Alert
          ref={confirmation}
          tabIndex={-1}
          color="green"
          role="status"
          withCloseButton
          closeButtonLabel="Zatvori potvrdu"
          onClose={() => setNotice('')}
          style={wrap}
        >
          {notice}
        </Alert>
      )}
      {!dialog && refreshWarning}
      {!employees.length ? (
        <EmptyState
          icon={<IconUsers aria-hidden />}
          title={hasSearch ? 'Nema djelatnika za tu pretragu' : 'Još nemate djelatnika'}
          description={
            hasSearch
              ? 'Provjerite ime, prezime ili e-poštu.'
              : 'Dodajte prvog djelatnika svoje tvrtke.'
          }
        >
          {hasSearch ? (
            <Group justify="center" gap="xs">
              <Button variant="default" onClick={onClearSearch}>
                Poništi pretragu
              </Button>
              {addButton}
            </Group>
          ) : (
            addButton
          )}
        </EmptyState>
      ) : (
        <>
          <Card p={0} visibleFrom="lg">
            <Table aria-label="Djelatnici" highlightOnHover highlightOnHoverColor="blue.0">
              <Table.Thead bg="blue.0">
                <Table.Tr>
                  <Table.Th>Ime i prezime</Table.Th>
                  <Table.Th>E-pošta</Table.Th>
                  <Table.Th w="20%">Status</Table.Th>
                  <Table.Th w="15rem">Radnje</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {employees.map((employee) => (
                  <Table.Tr key={employee.id}>
                    <Table.Td style={wrap} fw={600}>
                      {nameOf(employee)}
                    </Table.Td>
                    <Table.Td style={wrap} c="gray.7">
                      {employee.email}
                    </Table.Td>
                    <Table.Td>
                      <Status employee={employee} />
                    </Table.Td>
                    <Table.Td miw={235}>{actions(employee)}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Card>
          <SimpleGrid hiddenFrom="lg" cols={{ base: 1, sm: 2 }}>
            {employees.map((employee) => (
              <Card
                component="article"
                key={employee.id}
                aria-label={nameOf(employee)}
                style={wrap}
              >
                <Stack gap="xs" h="100%">
                  <Group justify="space-between" align="flex-start" gap="xs" wrap="nowrap">
                    <Text fw={600}>{nameOf(employee)}</Text>
                    <Status employee={employee} />
                  </Group>
                  <Text size="sm" c="gray.7" mb="auto">
                    {employee.email}
                  </Text>
                  {actions(employee)}
                </Stack>
              </Card>
            ))}
          </SimpleGrid>
        </>
      )}
      {dialog && (
        <Modal
          opened
          onClose={() => open(null)}
          title={titles[dialog.kind]}
          classNames={{ title: styles.dialogTitle }}
          closeButtonProps={{ 'aria-label': 'Zatvori dijalog', disabled: busy, miw: 44, mih: 44 }}
          returnFocus={false}
        >
          <form
            ref={formRef}
            className={styles.form}
            onSubmit={submit}
            noValidate
            onChange={() => {
              setEmailError('')
              if (error) change.reset()
            }}
          >
            <Stack>
              {refreshWarning}
              {dialog.kind === 'add' ? (
                <>
                  <Text size="sm" style={wrap}>
                    Osoba se najprije mora prijaviti Google računom. Dodavanjem dobiva ulogu
                    Djelatnik u tvrtki {company}.
                  </Text>
                  <TextInput
                    value={emailDraft}
                    onChange={(event) => setEmailDraft(event.currentTarget.value)}
                    name="email"
                    label="E-pošta"
                    type="email"
                    autoComplete="email"
                    required
                    data-autofocus
                    error={emailError || fields?.email?.[0]}
                    disabled={busy}
                  />
                  {emailDraft.trim() && (
                    <Text style={wrap}>
                      {emailDraft.trim()} · Djelatnik · {company}
                    </Text>
                  )}
                </>
              ) : dialog.kind === 'edit' ? (
                <>
                  <TextInput
                    name="first_name"
                    label="Ime"
                    defaultValue={dialog.employee.first_name}
                    maxLength={150}
                    error={fields?.first_name?.[0]}
                    disabled={busy}
                    data-autofocus
                  />
                  <TextInput
                    name="last_name"
                    label="Prezime"
                    defaultValue={dialog.employee.last_name}
                    maxLength={150}
                    error={fields?.last_name?.[0]}
                    disabled={busy}
                  />
                  <TextInput
                    label="E-pošta"
                    readOnly
                    value={dialog.employee.email}
                    rightSection={<IconLock size={16} aria-hidden />}
                  />
                </>
              ) : (
                <>
                  <div style={wrap}>
                    <Text fw={600}>{nameOf(dialog.employee)}</Text>
                    <Text size="sm" c="gray.7">
                      {dialog.employee.email}
                    </Text>
                  </div>
                  <Text style={wrap}>Tvrtka: {company}</Text>
                  <Text>
                    Djelatnik gubi pristup panelu i više se ne može prijaviti. Ostaje na popisu
                    tvrtke, a povijest rada ostaje dostupna.
                  </Text>
                </>
              )}
              {error && !fields?.email && !fields?.first_name && !fields?.last_name && (
                <Alert color="red" role="alert">
                  {message}
                </Alert>
              )}
              <Group justify="flex-end">
                <Button
                  type="button"
                  data-autofocus={dialog.kind === 'deactivate' || undefined}
                  variant="default"
                  disabled={busy}
                  onClick={() => open(null)}
                >
                  Odustani
                </Button>
                <Button
                  type="submit"
                  color={dialog.kind === 'deactivate' ? 'red.8' : undefined}
                  loading={busy}
                >
                  {dialog.kind === 'add'
                    ? 'Dodaj'
                    : dialog.kind === 'edit'
                      ? 'Spremi'
                      : 'Ukloni pristup tvrtki'}
                </Button>
              </Group>
            </Stack>
          </form>
        </Modal>
      )}
    </>
  )
}

export default function EmployeesPage() {
  const { user } = useAuth()
  const [params, setParams] = useSearchParams()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const search = params.get('search') ?? ''
  const requested = Number(params.get('page'))
  const page = Number.isSafeInteger(requested) && requested > 0 ? requested : 1
  const profile = useQuery({
    queryKey: companyKeys.profile(),
    queryFn: ({ signal }) => getCompanyProfile(signal),
  })
  const list = useQuery({
    queryKey: companyKeys.employeePage(page, search.trim()),
    queryFn: ({ signal }) => getEmployees(page, signal, search),
    retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500),
  })
  if (page > 1 && list.error instanceof ApiError && list.error.status === 404)
    return (
      <Navigate
        to={{
          pathname: '/tvrtka/djelatnici',
          search: search ? new URLSearchParams({ search }).toString() : '',
        }}
        replace
      />
    )
  const clearSearch = () => {
    setParams({}, { replace: true, flushSync: true })
    searchInputRef.current?.focus()
  }
  const heading = (
    <Stack gap={2}>
      {profile.data?.name && (
        <Text c="dimmed" style={wrap}>
          {profile.data.name}
        </Text>
      )}
      <Title order={1} style={wrap}>
        Djelatnici
      </Title>
    </Stack>
  )
  const searchBox = (
    <Card>
      <TextInput
        ref={searchInputRef}
        label="Pretraga djelatnika"
        placeholder="Ime, prezime ili e-pošta"
        value={search}
        rightSectionPointerEvents="auto"
        onChange={(event) => {
          const value = event.currentTarget.value
          setParams(value ? { search: value } : {}, { replace: true, flushSync: true })
        }}
        rightSection={
          search ? (
            <Button
              type="button"
              variant="subtle"
              color="gray"
              size="xs"
              px="xs"
              mih={36}
              aria-label="Poništi pretragu"
              onClick={(event) => {
                setParams({}, { replace: true, flushSync: true })
                if (event.detail === 0) searchInputRef.current?.focus()
              }}
            >
              ×
            </Button>
          ) : undefined
        }
      />
    </Card>
  )
  const failed = profile.isError || list.isError
  const paused = profile.isPaused || list.isPaused
  const denied = [profile.error, list.error].some(
    (error) => error instanceof ApiError && [401, 403].includes(error.status),
  )
  const warning = paused ? (
    <PausedLoad previousResults={Boolean(list.data && profile.data)} />
  ) : failed ? (
    <LoadError
      title="Djelatnici"
      message={
        profile.data && list.data
          ? 'Podatke nije moguće osvježiti. Prikazani su posljednji učitani podaci.'
          : undefined
      }
      pending={profile.isFetching || list.isFetching}
      retry={() => {
        if (profile.isError) void profile.refetch()
        if (list.isError) void list.refetch()
      }}
    />
  ) : null
  if (!profile.data || !list.data || denied)
    return (
      <Stack>
        {heading}
        {!denied && searchBox}
        {(paused || failed) && !denied && <Text>Status djelatnika nije potvrđen.</Text>}
        {warning ?? <PageLoader />}
      </Stack>
    )
  return (
    <Stack>
      {heading}
      {searchBox}
      <Staff
        key={user?.id}
        refreshWarning={warning}
        company={profile.data.name}
        employees={list.data.results}
        onClearSearch={clearSearch}
      />
      <Pagination
        role="navigation"
        aria-label="Stranice djelatnika"
        total={Math.ceil(list.data.count / PAGE_SIZE)}
        value={page}
        hideWithOnePage
        onChange={(next) => {
          const updated = new URLSearchParams(params)
          if (next === 1) updated.delete('page')
          else updated.set('page', String(next))
          setParams(updated)
          window.scrollTo({ top: 0 })
        }}
      />
    </Stack>
  )
}
