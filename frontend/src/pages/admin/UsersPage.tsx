import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Divider,
  Group,
  Modal,
  Pagination,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useFocusReturn } from '@mantine/hooks'
import { IconCircleCheck, IconCircleMinus, IconUserCog } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'
import { PAGE_SIZE, type Paginated } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  getPlatformUsers,
  getCompanyOptions,
  platformKeys,
  updatePlatformUser,
  type PlatformAssignableRole,
  type PlatformUser,
  type PlatformUserFilters,
  type UserUpdate,
} from '../../api/platform'
import { useAuth } from '../../auth/AuthContext'
import { ROLE_LABELS, ROLES, type Role } from '../../auth/roles'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import styles from './UsersPage.module.css'

const ROLE_FILTER_OPTIONS = [
  { value: '', label: 'Sve uloge' },
  { value: 'KORISNIK', label: 'Korisnik' },
  { value: 'DJELATNIK', label: 'Djelatnik' },
  { value: 'VLASNIK', label: 'Vlasnik' },
  { value: 'ADMINISTRATOR', label: 'Administrator' },
]

const STATUS_FILTER_OPTIONS = [
  { value: '', label: 'Svi' },
  { value: 'true', label: 'Aktivni' },
  { value: 'false', label: 'Neaktivni' },
]

const ASSIGNABLE_ROLE_OPTIONS: { value: PlatformAssignableRole; label: string }[] = [
  { value: 'KORISNIK', label: 'Korisnik' },
  { value: 'ADMINISTRATOR', label: 'Administrator' },
]

function isRole(value: string | null): value is Role {
  return value !== null && (ROLES as string[]).includes(value)
}

function isAssignableRole(role: Role): role is PlatformAssignableRole {
  return role === 'KORISNIK' || role === 'ADMINISTRATOR'
}

function parsePage(raw: string | null): number {
  const num = Number(raw)
  return Number.isSafeInteger(num) && num > 0 ? num : 1
}

function fullNameOf(user: PlatformUser): string {
  return [user.first_name, user.last_name].join(' ').trim() || 'Ime nije navedeno'
}

function StatusBadge({ active }: { active: boolean }) {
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
      {active ? 'Aktivan' : 'Neaktivan'}
    </Badge>
  )
}

type ModalMode = 'edit' | 'confirm-deactivate'
type FieldErrors = { role?: string; is_active?: string }

function UserDialog({
  user,
  refreshWarning,
  onClose,
  onSuccess,
  onUnconfirmed,
}: {
  user: PlatformUser
  refreshWarning: ReactNode
  onClose: () => void
  onSuccess: (message: string, updated: PlatformUser) => void
  onUnconfirmed: (reason: 'lost' | 'role_changed') => void
}) {
  const queryClient = useQueryClient()
  const roleInputRef = useRef<HTMLInputElement>(null)
  const cancelDeactivateRef = useRef<HTMLButtonElement>(null)

  const assignable = isAssignableRole(user.role)
  const [mode, setMode] = useState<ModalMode>('edit')
  const [roleDraft, setRoleDraft] = useState<PlatformAssignableRole>(
    isAssignableRole(user.role) ? user.role : 'KORISNIK',
  )
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [generalError, setGeneralError] = useState<string | null>(null)
  const [roleErrorSeq, setRoleErrorSeq] = useState(0)
  const handledRoleErrorSeqRef = useRef(0)

  const roleChanged = assignable && roleDraft !== user.role
  const deactivateRef = useRef<HTMLButtonElement>(null)
  const name = fullNameOf(user)

  useEffect(() => {
    if (mode === 'confirm-deactivate') {
      cancelDeactivateRef.current?.focus()
    }
  }, [mode])

  useEffect(() => {
    if (roleErrorSeq === 0 || roleErrorSeq === handledRoleErrorSeqRef.current) return
    handledRoleErrorSeqRef.current = roleErrorSeq
    roleInputRef.current?.focus({ preventScroll: true })
  }, [roleErrorSeq])

  const updateMutation = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: (data: UserUpdate) =>
      updatePlatformUser(user.id, { ...data, expected_role: user.role }),
    onSuccess: (updated, variables) => {
      if (updated.company !== null) {
        void queryClient.invalidateQueries({ queryKey: platformKeys.companyLists() })
        void queryClient.invalidateQueries({ queryKey: platformKeys.company(updated.company.id) })
      } else if (user.company !== null) {
        void queryClient.invalidateQueries({ queryKey: platformKeys.companyLists() })
        void queryClient.invalidateQueries({ queryKey: platformKeys.company(user.company.id) })
      }
      if (variables.is_active === false) {
        onSuccess(`Račun je deaktiviran (${updated.email}).`, updated)
      } else if (variables.is_active === true) {
        onSuccess(`Račun je aktiviran (${updated.email}).`, updated)
      } else {
        onSuccess(`Uloga korisnika je spremljena (${updated.email}).`, updated)
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError) || error.status >= 500 || error.status === 409) {
        onUnconfirmed(
          error instanceof ApiError && error.code === 'role_changed' ? 'role_changed' : 'lost',
        )
        void queryClient.resetQueries({ queryKey: platformKeys.userLists() })
        if (user.company) {
          void queryClient.invalidateQueries({ queryKey: platformKeys.companyLists() })
          void queryClient.invalidateQueries({ queryKey: platformKeys.company(user.company.id) })
        }
        return
      }
      if (error instanceof ApiError && error.status === 400) {
        const nextFields: FieldErrors = {}
        const generalMessages: string[] = []
        for (const [field, messages] of Object.entries(error.errors ?? {})) {
          if (messages.length === 0) continue
          if (field === 'role') nextFields.role = messages.join(' ')
          else if (field === 'is_active') nextFields.is_active = messages.join(' ')
          else generalMessages.push(...messages)
        }
        if (!nextFields.role && !nextFields.is_active && generalMessages.length === 0) {
          generalMessages.push(
            error.code !== 'error' && error.message
              ? error.message
              : 'Promjenu nije moguće spremiti.',
          )
        }
        setFieldErrors(nextFields)
        setGeneralError(generalMessages.join(' ') || null)
        if (nextFields.role) {
          setMode('edit')
          setRoleErrorSeq((n) => n + 1)
        }
        return
      }
      setFieldErrors({})
      setGeneralError(
        error instanceof ApiError && error.status === 403
          ? 'Nemate dopuštenje za izmjenu korisničkog računa.'
          : 'Promjenu nije moguće spremiti. Pokušajte ponovno.',
      )
    },
  })

  const busy = updateMutation.isPending

  function handleSaveRole() {
    if (busy || !assignable) return
    setFieldErrors({})
    setGeneralError(null)
    if (!roleChanged) return
    if (!navigator.onLine) {
      setGeneralError('Mrežna veza je prekinuta. Promjena nije poslana.')
      return
    }
    updateMutation.mutate({ role: roleDraft })
  }

  function handleActivate() {
    if (busy || roleChanged) return
    setFieldErrors({})
    setGeneralError(null)
    if (!navigator.onLine) {
      setGeneralError('Mrežna veza je prekinuta. Promjena nije poslana.')
      return
    }
    updateMutation.mutate({ is_active: true })
  }

  function handleDeactivateConfirm() {
    if (busy || roleChanged) return
    setFieldErrors({})
    setGeneralError(null)
    if (!navigator.onLine) {
      setGeneralError('Mrežna veza je prekinuta. Promjena nije poslana.')
      return
    }
    updateMutation.mutate({ is_active: false })
  }

  return (
    <Modal
      opened
      onClose={() => {
        if (!busy) onClose()
      }}
      title={mode === 'confirm-deactivate' ? 'Deaktivirati račun?' : 'Uređivanje korisnika'}
      classNames={{ title: styles.dialogTitle }}
      closeButtonProps={{ 'aria-label': 'Zatvori dijalog', disabled: busy, miw: 44, mih: 44 }}
      returnFocus={false}
    >
      <div className={styles.form}>
        <Stack gap="md">
          {refreshWarning}
          {mode === 'edit' ? (
            <>
              <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
                <div className={styles.wrap}>
                  <Text fw={600}>{name}</Text>
                  <Text size="sm" c="gray.7">
                    {user.email}
                  </Text>
                </div>
                <StatusBadge active={user.is_active} />
              </Group>

              {assignable ? (
                <>
                  <Select
                    ref={roleInputRef}
                    label="Uloga"
                    data={ASSIGNABLE_ROLE_OPTIONS}
                    value={roleDraft}
                    allowDeselect={false}
                    disabled={busy}
                    error={fieldErrors.role}
                    onChange={(value) => {
                      if (value === 'KORISNIK' || value === 'ADMINISTRATOR') {
                        setRoleDraft(value)
                      }
                      setFieldErrors((prev) => ({ ...prev, role: undefined }))
                      setGeneralError(null)
                    }}
                  />
                  <Text size="sm" c="dimmed">
                    Ovdje se bira uloga Korisnik ili Administrator. Vlasnik se dodjeljuje u obrascu
                    tvrtke, a djelatnike dodaje vlasnik u panelu tvrtke.
                  </Text>
                </>
              ) : (
                <>
                  <div className={styles.wrap}>
                    <Text fw={600}>Uloga: {ROLE_LABELS[user.role]}</Text>
                    {user.company && (
                      <Text>
                        Tvrtka:{' '}
                        <Link to={'/administracija/tvrtke/' + user.company.id}>
                          {user.company.name}
                        </Link>
                      </Text>
                    )}
                  </div>
                  <Text size="sm" c="dimmed">
                    Vlasnik se dodjeljuje u obrascu tvrtke, a djelatnike dodaje vlasnik u panelu
                    tvrtke, pa se te dvije uloge i tvrtka ovdje samo prikazuju.
                  </Text>
                </>
              )}

              {roleChanged && (
                <Alert color="orange" className={styles.wrap}>
                  {user.email} · {ROLE_LABELS[user.role]} → {ROLE_LABELS[roleDraft]}.{' '}
                  {roleDraft === 'ADMINISTRATOR'
                    ? 'Aktivan račun dobiva ovlasti upravljanja cijelom platformom.'
                    : 'Račun gubi administratorske ovlasti.'}{' '}
                  Prvo spremite ulogu.
                </Alert>
              )}
              <Group gap="xs">
                <Button type="button" variant="default" disabled={busy} onClick={onClose}>
                  {assignable ? 'Odustani' : 'Zatvori'}
                </Button>
                {assignable && (
                  <Button
                    type="button"
                    loading={busy && updateMutation.variables?.role !== undefined}
                    disabled={busy || !roleChanged}
                    onClick={handleSaveRole}
                  >
                    Spremi ulogu
                  </Button>
                )}
              </Group>

              <Divider label="Aktivnost računa" />
              {user.is_active ? (
                <Text size="sm" c="dimmed">
                  Deaktivirani korisnik ne može se prijaviti.
                </Text>
              ) : (
                <Text size="sm">Spremljena uloga pri aktivaciji: {ROLE_LABELS[user.role]}</Text>
              )}

              {fieldErrors.is_active && (
                <Alert color="red" role="alert">
                  {fieldErrors.is_active}
                </Alert>
              )}
              {generalError && (
                <Alert color="red" role="alert">
                  {generalError}
                </Alert>
              )}

              <Group justify="space-between" wrap="wrap" gap="sm">
                {user.is_active ? (
                  <Button
                    type="button"
                    color="red"
                    variant="light"
                    ref={deactivateRef}
                    className={styles.deactivate}
                    disabled={busy || roleChanged}
                    onClick={() => {
                      setFieldErrors({})
                      setGeneralError(null)
                      setMode('confirm-deactivate')
                    }}
                  >
                    Deaktiviraj račun
                  </Button>
                ) : (
                  <Button
                    type="button"
                    color="green"
                    variant="light"
                    className={styles.active}
                    loading={busy && updateMutation.variables?.is_active === true}
                    disabled={busy || roleChanged}
                    onClick={handleActivate}
                  >
                    Aktiviraj račun
                  </Button>
                )}
              </Group>
            </>
          ) : (
            <>
              <div className={styles.wrap}>
                <Text fw={600}>{name}</Text>
                <Text size="sm" c="gray.7">
                  {user.email}
                </Text>
              </div>
              <Stack gap="xs">
                <Text>
                  Deaktivirani korisnik ne može se prijaviti u sustav. Postojeće rezervacije i
                  povijest ostaju sačuvani.
                </Text>
                {user.role === 'VLASNIK' && user.company && (
                  <Alert color="orange" className={styles.wrap}>
                    Tvrtka {user.company.name} ostaje bez aktivnog vlasnika.{' '}
                    <Link to={'/administracija/tvrtke/' + user.company.id}>
                      Dodijeli drugog vlasnika
                    </Link>
                  </Alert>
                )}
                {user.company !== null && <Text>Pripadnost tvrtki ostaje sačuvana.</Text>}
              </Stack>
              {fieldErrors.is_active && (
                <Alert color="red" role="alert">
                  {fieldErrors.is_active}
                </Alert>
              )}
              {generalError && (
                <Alert color="red" role="alert">
                  {generalError}
                </Alert>
              )}
              <Group justify="flex-end">
                <Button
                  ref={cancelDeactivateRef}
                  type="button"
                  variant="default"
                  data-autofocus
                  disabled={busy}
                  onClick={() => {
                    setFieldErrors({})
                    setGeneralError(null)
                    setMode('edit')
                    requestAnimationFrame(() => deactivateRef.current?.focus())
                  }}
                >
                  Odustani
                </Button>
                <Button
                  type="button"
                  color="red.8"
                  loading={busy && updateMutation.variables?.is_active === false}
                  disabled={busy}
                  onClick={handleDeactivateConfirm}
                >
                  Deaktiviraj
                </Button>
              </Group>
            </>
          )}
        </Stack>
      </div>
    </Modal>
  )
}

function UsersPage() {
  const queryClient = useQueryClient()
  const { user: currentUser } = useAuth()
  const [params, setParams] = useSearchParams()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const editTrigger = useRef<HTMLButtonElement>(null)
  const noticeRef = useRef<HTMLDivElement>(null)
  const unconfirmedRef = useRef<HTMLDivElement>(null)
  const pendingFocusUserId = useRef<number | null>(null)
  const [returnFocus, setReturnFocus] = useState(true)

  const [selectedUser, setSelectedUser] = useState<PlatformUser | null>(null)
  const [syncingUserIds, setSyncingUserIds] = useState<number[]>([])
  const [loadOptions, setLoadOptions] = useState(false)
  const [unconfirmed, setUnconfirmed] = useState<'lost' | 'role_changed' | null>(null)
  const companies = useQuery({
    queryKey: [...platformKeys.companyLists(), 'options'],
    queryFn: ({ signal }) => getCompanyOptions(signal),
    enabled: loadOptions || params.has('company'),
  })
  const [notice, setNotice] = useState('')

  useFocusReturn({
    opened: selectedUser !== null,
    shouldReturnFocus: returnFocus,
  })

  useEffect(() => {
    if (notice) {
      const target =
        editTrigger.current?.isConnected && !editTrigger.current.disabled
          ? editTrigger.current
          : noticeRef.current
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'nearest' })
    }
  }, [notice])

  useEffect(() => {
    const id = pendingFocusUserId.current
    if (id === null || syncingUserIds.includes(id)) return
    pendingFocusUserId.current = null
    if (
      notice &&
      selectedUser === null &&
      editTrigger.current?.isConnected &&
      !editTrigger.current.disabled &&
      (document.activeElement === noticeRef.current || document.activeElement === document.body)
    ) {
      editTrigger.current.focus({ preventScroll: true })
      editTrigger.current.scrollIntoView({ block: 'nearest' })
    }
  }, [syncingUserIds, notice, selectedUser])

  useEffect(() => {
    if (unconfirmed) {
      unconfirmedRef.current?.focus({ preventScroll: true })
      unconfirmedRef.current?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [unconfirmed])

  const rawSearch = params.get('search') ?? ''
  const trimmedSearch = rawSearch.trim()
  const rawRole = params.get('role')
  const roleParam = isRole(rawRole) ? rawRole : ''
  const rawStatus = params.get('is_active')
  const statusParam = rawStatus === 'true' || rawStatus === 'false' ? rawStatus : ''
  const page = parsePage(params.get('page'))

  const rawCompanyParam = params.get('company') ?? ''
  const parsedCompany = /^\d+$/.test(rawCompanyParam) ? Number(rawCompanyParam) : NaN
  const companyId = Number.isSafeInteger(parsedCompany) && parsedCompany > 0 ? parsedCompany : null
  const companyParam = companyId !== null ? String(companyId) : ''
  const filters: PlatformUserFilters = {}
  if (companyId !== null) filters.company = companyId
  if (trimmedSearch) filters.search = trimmedSearch
  if (roleParam) filters.role = roleParam
  if (statusParam === 'true') filters.is_active = true
  else if (statusParam === 'false') filters.is_active = false
  if (page > 1) filters.page = page

  const hasFilters = Boolean(trimmedSearch || roleParam || statusParam || companyParam)

  const query = useQuery({
    queryKey: platformKeys.users(filters),
    queryFn: ({ signal }) => getPlatformUsers(filters, signal),
    retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500),
  })

  function updateParams(
    next: { company?: string; search?: string; role?: string; is_active?: string; page?: number },
    replace = false,
  ) {
    setParams(
      (prev) => {
        const updated = new URLSearchParams()
        const prevSearch = prev.get('search') ?? ''
        const prevRole = prev.get('role')
        const prevStatus = prev.get('is_active')
        const nextSearch = next.search !== undefined ? next.search : prevSearch
        const nextRole = next.role !== undefined ? next.role : isRole(prevRole) ? prevRole : ''
        const nextStatus =
          next.is_active !== undefined
            ? next.is_active
            : prevStatus === 'true' || prevStatus === 'false'
              ? prevStatus
              : ''
        const nextPage = next.page !== undefined ? next.page : 1
        const company = next.company ?? prev.get('company')
        if (company) updated.set('company', company)
        if (nextSearch) updated.set('search', nextSearch)
        if (isRole(nextRole)) updated.set('role', nextRole)
        if (nextStatus === 'true' || nextStatus === 'false') updated.set('is_active', nextStatus)
        if (nextPage > 1) updated.set('page', String(nextPage))
        return updated
      },
      // Apply the URL before a quick change to another filter reads it.
      { replace, flushSync: true },
    )
  }

  function clearFilters() {
    setParams({}, { flushSync: true })
  }

  if (page > 1 && query.error instanceof ApiError && query.error.status === 404) {
    const fallback = new URLSearchParams()
    if (companyParam) fallback.set('company', companyParam)
    if (trimmedSearch) fallback.set('search', trimmedSearch)
    if (roleParam) fallback.set('role', roleParam)
    if (statusParam) fallback.set('is_active', statusParam)
    const search = fallback.toString()
    return (
      <Navigate
        to={search ? `/administracija/korisnici?${search}` : '/administracija/korisnici'}
        replace
      />
    )
  }

  const isAuthError = query.error instanceof ApiError && [401, 403].includes(query.error.status)
  const users = query.data?.results ?? []
  const totalPages = query.data ? Math.ceil(query.data.count / PAGE_SIZE) : 0

  const refreshBanner =
    query.data && query.isPaused ? (
      <PausedLoad previousResults={query.isPlaceholderData} />
    ) : query.data && query.isError ? (
      <LoadError
        message="Podatke nije moguće osvježiti. Prikazani su posljednji učitani podaci."
        pending={query.isFetching}
        retry={() => void query.refetch()}
      />
    ) : null

  function openEdit(user: PlatformUser, trigger: HTMLButtonElement) {
    if (syncingUserIds.includes(user.id)) return
    editTrigger.current = trigger
    setReturnFocus(true)
    setNotice('')
    setUnconfirmed(null)
    setSelectedUser(user)
  }

  let content: ReactNode
  if (isAuthError) {
    const status = (query.error as ApiError).status
    content = (
      <LoadError
        message={status === 403 ? 'Nemate pristup popisu korisnika.' : undefined}
        pending={query.isFetching}
        retry={() => void query.refetch()}
      />
    )
  } else if (!query.data) {
    if (query.isPaused) {
      content = <PausedLoad />
    } else if (query.isError) {
      content = <LoadError pending={query.isFetching} retry={() => void query.refetch()} />
    } else {
      content = <PageLoader />
    }
  } else {
    content = (
      <>
        {!selectedUser && refreshBanner}
        {users.length === 0 ? (
          hasFilters ? (
            <EmptyState
              icon={<IconUserCog aria-hidden />}
              title="Nema korisnika za odabrane kriterije"
              description="Promijenite pretragu ili filtre uloge i statusa."
            >
              <Button type="button" variant="light" onClick={clearFilters}>
                Ukloni filtre
              </Button>
            </EmptyState>
          ) : (
            <EmptyState
              icon={<IconUserCog aria-hidden />}
              title="Nema korisničkih računa"
              description="Korisnički računi pojavljuju se nakon prve prijave."
            />
          )
        ) : (
          <>
            <Text size="sm">
              Prikaz {(page - 1) * PAGE_SIZE + 1}–{(page - 1) * PAGE_SIZE + users.length} od{' '}
              {query.data.count} · Stranica {page} od {totalPages}
            </Text>
            <Card p={0} visibleFrom="lg">
              <Table aria-label="Korisnici" highlightOnHover highlightOnHoverColor="blue.0">
                <Table.Thead bg="blue.0">
                  <Table.Tr>
                    <Table.Th>Ime i prezime</Table.Th>
                    <Table.Th>E-pošta</Table.Th>
                    <Table.Th>Uloga</Table.Th>
                    <Table.Th>Tvrtka</Table.Th>
                    <Table.Th w="9rem">Status</Table.Th>
                    <Table.Th w="8.5rem">Radnje</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {users.map((user) => {
                    const isSelf = currentUser?.id === user.id
                    return (
                      <Table.Tr key={user.id}>
                        <Table.Td className={styles.wrap} fw={600}>
                          {fullNameOf(user)}
                        </Table.Td>
                        <Table.Td className={styles.wrap} c="gray.7">
                          {user.email}
                        </Table.Td>
                        <Table.Td>
                          {user.role === 'ADMINISTRATOR' ? (
                            <Badge tt="none">Administrator</Badge>
                          ) : (
                            ROLE_LABELS[user.role]
                          )}
                        </Table.Td>
                        <Table.Td className={styles.wrap} c={user.company ? undefined : 'dimmed'}>
                          {user.company?.name ?? '–'}
                        </Table.Td>
                        <Table.Td>
                          <StatusBadge active={user.is_active} />
                        </Table.Td>
                        <Table.Td>
                          {isSelf ? (
                            <Text size="sm" c="dimmed">
                              Vlastiti račun
                            </Text>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="light"
                              disabled={syncingUserIds.includes(user.id)}
                              onClick={(event) => openEdit(user, event.currentTarget)}
                            >
                              Uredi
                            </Button>
                          )}
                        </Table.Td>
                      </Table.Tr>
                    )
                  })}
                </Table.Tbody>
              </Table>
            </Card>
            <SimpleGrid hiddenFrom="lg" cols={{ base: 1, sm: 2 }}>
              {users.map((user) => {
                const isSelf = currentUser?.id === user.id
                const name = fullNameOf(user)
                return (
                  <Card component="article" key={user.id} aria-label={name} className={styles.wrap}>
                    <Stack gap="xs" h="100%">
                      <Group justify="space-between" align="flex-start" gap="xs" wrap="nowrap">
                        <Text fw={600} className={styles.wrap}>
                          {name}
                        </Text>
                        <StatusBadge active={user.is_active} />
                      </Group>
                      <Text size="sm" c="gray.7" className={styles.wrap}>
                        {user.email}
                      </Text>
                      {user.role === 'ADMINISTRATOR' ? (
                        <Badge tt="none">Administrator</Badge>
                      ) : (
                        <Text size="sm">Uloga: {ROLE_LABELS[user.role]}</Text>
                      )}
                      {user.company && (
                        <Text size="sm" c="gray.7">
                          Tvrtka: {user.company.name}
                        </Text>
                      )}
                      <Group justify="flex-end">
                        {isSelf ? (
                          <Text size="sm" c="dimmed">
                            Vlastiti račun
                          </Text>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="light"
                            disabled={syncingUserIds.includes(user.id)}
                            onClick={(event) => openEdit(user, event.currentTarget)}
                          >
                            Uredi
                          </Button>
                        )}
                      </Group>
                    </Stack>
                  </Card>
                )
              })}
            </SimpleGrid>
          </>
        )}
        <Pagination
          role="navigation"
          aria-label="Stranice korisnika"
          total={totalPages}
          value={page}
          hideWithOnePage
          onChange={(nextPage) => {
            updateParams({ page: nextPage })
            window.scrollTo({ top: 0 })
          }}
        />
      </>
    )
  }

  return (
    <Stack gap="md">
      <Title order={1}>Korisnici</Title>
      {notice && (
        <Alert
          ref={noticeRef}
          tabIndex={-1}
          role="status"
          color="green"
          className={styles.success}
          style={{ overflowWrap: 'anywhere', position: 'sticky', top: 72, zIndex: 2 }}
          withCloseButton
          closeButtonLabel="Zatvori potvrdu"
          onClose={() => setNotice('')}
        >
          {notice}
        </Alert>
      )}
      <Card>
        <SimpleGrid cols={{ base: 1, sm: 2, xl: 4 }} spacing="md">
          <TextInput
            ref={searchInputRef}
            label="Pretraga"
            placeholder="Ime, prezime ili e-pošta"
            value={rawSearch}
            rightSectionPointerEvents="auto"
            onChange={(event) => updateParams({ search: event.currentTarget.value, page: 1 }, true)}
            rightSection={
              rawSearch ? (
                <Button
                  type="button"
                  variant="subtle"
                  color="gray"
                  size="xs"
                  px="xs"
                  mih={36}
                  aria-label="Poništi pretragu"
                  onClick={(event) => {
                    updateParams({ search: '', page: 1 }, true)
                    if (event.detail === 0) searchInputRef.current?.focus()
                  }}
                >
                  ×
                </Button>
              ) : undefined
            }
          />
          <Select
            label="Uloga"
            data={ROLE_FILTER_OPTIONS}
            value={roleParam}
            allowDeselect={false}
            onChange={(value) => updateParams({ role: value ?? '', page: 1 })}
          />
          <Select
            label="Status"
            data={STATUS_FILTER_OPTIONS}
            value={statusParam}
            allowDeselect={false}
            onChange={(value) => updateParams({ is_active: value ?? '', page: 1 })}
          />
          <Select
            label="Tvrtka"
            placeholder="Sve tvrtke"
            onDropdownOpen={() => {
              setLoadOptions(true)
              if (companies.isError) void companies.refetch()
            }}
            nothingFoundMessage={companies.isFetching ? 'Učitavanje tvrtki…' : 'Nema rezultata'}
            clearButtonProps={{ 'aria-label': 'Poništi tvrtku' }}
            clearable
            searchable
            data={companies.data ?? []}
            error={companies.isError ? 'Popis tvrtki nije dostupan.' : undefined}
            value={companyParam || null}
            onChange={(value) => updateParams({ company: value ?? '' })}
          />
        </SimpleGrid>
        {hasFilters && users.length > 0 && (
          <Button variant="subtle" mt="xs" w="fit-content" onClick={clearFilters}>
            Ukloni filtre
          </Button>
        )}
      </Card>
      {unconfirmed && (
        <Alert
          ref={unconfirmedRef}
          tabIndex={-1}
          color="orange"
          role="alert"
          withCloseButton
          closeButtonLabel="Zatvori upozorenje"
          onClose={() => setUnconfirmed(null)}
        >
          {unconfirmed === 'role_changed'
            ? 'Uloga računa u međuvremenu se promijenila. Provjerite osvježeni popis prije nove izmjene.'
            : query.data
              ? 'Odgovor nije potvrđen. Provjerite osvježeni popis računa.'
              : 'Uloga i status nisu potvrđeni. Potrebno je učitati popis računa.'}
        </Alert>
      )}
      {content}
      {selectedUser && (
        <UserDialog
          key={selectedUser.id}
          user={selectedUser}
          refreshWarning={refreshBanner}
          onClose={() => {
            setReturnFocus(true)
            setSelectedUser(null)
          }}
          onUnconfirmed={(reason) => {
            setReturnFocus(false)
            setSelectedUser(null)
            setUnconfirmed(reason)
          }}
          onSuccess={(message, updated) => {
            queryClient.setQueriesData<Paginated<PlatformUser>>(
              { queryKey: platformKeys.userLists() },
              (prev) =>
                prev
                  ? {
                      ...prev,
                      results: prev.results.map((item) =>
                        item.id === updated.id ? updated : item,
                      ),
                    }
                  : prev,
            )
            pendingFocusUserId.current = updated.id
            setSyncingUserIds((prev) => (prev.includes(updated.id) ? prev : [...prev, updated.id]))
            setReturnFocus(false)
            setSelectedUser(null)
            setNotice(message)
            void queryClient
              .invalidateQueries({ queryKey: platformKeys.userLists() })
              .finally(() => {
                setSyncingUserIds((prev) => prev.filter((id) => id !== updated.id))
              })
          }}
        />
      )}
    </Stack>
  )
}

export default UsersPage
