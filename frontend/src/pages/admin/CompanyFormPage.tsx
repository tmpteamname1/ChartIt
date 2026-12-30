import { useCompanyDraft } from '../../components/CompanyConflict'
import { phoneHref } from '../../utils/phone'
import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Fieldset,
  Flex,
  Group,
  Loader,
  Modal,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useDocumentTitle, useFocusReturn } from '@mantine/hooks'
import { IconArrowLeft, IconCircleCheck, IconCircleMinus, IconSearch } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  type FormEvent,
  type ReactNode,
  type SubmitEvent,
  useEffect,
  useRef,
  useState,
} from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { catalogKeys } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  activateCompany,
  assignOwner,
  createCompany,
  deactivateCompany,
  findOwnerCandidate,
  getPlatformCompany,
  getPlatformCompanies,
  platformKeys,
  updateCompany,
  type CompanyInput,
  type CompanyUpdate,
  type PlatformCompany,
  type PlatformCompanyDetail,
  type PlatformUser,
} from '../../api/platform'
import { ROLE_LABELS } from '../../auth/roles'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import styles from './CompanyFormPage.module.css'

type CompanyField = keyof CompanyInput
type FieldErrors = Partial<Record<CompanyField, string>>
type Notice = { kind: 'success' | 'info'; message: string }
type LocationState = { notice?: string } | null

const COMPANY_FIELDS: CompanyField[] = ['name', 'oib', 'address', 'email', 'phone']
const FIELD_LIMITS: Record<Exclude<CompanyField, 'oib'>, number> = {
  name: 255,
  address: 255,
  email: 254,
  phone: 30,
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const OIB_RE = /^[0-9]{11}$/

function isValidOibChecksum(value: string): boolean {
  if (!OIB_RE.test(value)) return false
  let remainder = 10
  for (let i = 0; i < 10; i++) {
    remainder = (remainder + Number(value[i])) % 10
    if (remainder === 0) remainder = 10
    remainder = (remainder * 2) % 11
  }
  const check = 11 - remainder
  return (check === 10 ? 0 : check) === Number(value[10])
}

function isUncertainOutcome(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500
}

function shouldRetryLoad(failureCount: number, error: unknown) {
  return failureCount < 2 && !(error instanceof ApiError && error.status < 500)
}

function validateCompanyValues(values: CompanyInput): FieldErrors {
  const errors: FieldErrors = {}
  for (const field of COMPANY_FIELDS) {
    const value = values[field]
    if (!value) {
      errors[field] = 'Ovo polje ne smije biti prazno.'
      continue
    }
    if (field === 'oib') {
      if (!OIB_RE.test(value)) {
        errors.oib = 'OIB mora sadržavati točno 11 znamenki.'
      } else if (!isValidOibChecksum(value)) {
        errors.oib = 'OIB nije ispravan (neispravna kontrolna znamenka).'
      }
    } else if (value.length > FIELD_LIMITS[field]) {
      errors[field] = `Unesite najviše ${FIELD_LIMITS[field]} znakova.`
    } else if (field === 'phone' && !phoneHref(value)) {
      errors.phone = 'Unesite telefonski broj, npr. +385 52 123 456.'
    } else if (field === 'email' && !EMAIL_RE.test(value)) {
      errors.email = 'Unesite valjanu adresu e-pošte.'
    }
  }
  return errors
}

function mapServerErrors(error: ApiError) {
  const fieldErrors: FieldErrors = {}
  const generalMessages: string[] = []
  for (const [field, messages] of Object.entries(error.errors ?? {})) {
    if (messages.length === 0) continue
    if (COMPANY_FIELDS.includes(field as CompanyField)) {
      fieldErrors[field as CompanyField] = messages.join(' ')
    } else {
      generalMessages.push(...messages)
    }
  }
  if (generalMessages.length === 0 && Object.keys(fieldErrors).length === 0) {
    generalMessages.push(
      error.code !== 'error' && error.message ? error.message : 'Provjerite unesene podatke.',
    )
  }
  return { fieldErrors, generalError: generalMessages.join(' ') || null }
}

function userFullName(user: { first_name: string; last_name: string; email: string }): string {
  return [user.first_name, user.last_name].join(' ').trim() || user.email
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
      {active ? 'Aktivna' : 'Neaktivna'}
    </Badge>
  )
}

function OwnerSection({
  company,
  onNotice,
}: {
  company: PlatformCompanyDetail
  onNotice: (message: string) => void
}) {
  const queryClient = useQueryClient()
  const emailInputRef = useRef<HTMLInputElement>(null)
  const [searchOpen, setSearchOpen] = useState(company.owner === null)
  const [searchEmail, setSearchEmail] = useState('')
  const [emailError, setEmailError] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [candidate, setCandidate] = useState<PlatformUser | null>(null)
  const [candidateNotFound, setCandidateNotFound] = useState(false)
  const [ownerAtConfirmation, setOwnerAtConfirmation] = useState(company.owner)
  const [reloadRequired, setReloadRequired] = useState(false)
  const [reloadContext, setReloadContext] = useState<{
    mode: 'conflict' | 'lost'
    email?: string
  } | null>(null)
  const [refreshingOwner, setRefreshingOwner] = useState(false)
  const [replaceModalOpen, setReplaceModalOpen] = useState(false)
  const [pendingReplaceEmail, setPendingReplaceEmail] = useState<string | null>(null)
  const [generalError, setGeneralError] = useState<string | null>(null)
  const [emailErrorSeq, setEmailErrorSeq] = useState(0)
  const handledEmailErrorSeqRef = useRef(0)

  const [replaceReturnFocus, setReplaceReturnFocus] = useState(true)
  useFocusReturn({
    opened: replaceModalOpen,
    shouldReturnFocus: replaceReturnFocus,
  })

  useEffect(() => {
    if (emailErrorSeq === 0 || emailErrorSeq === handledEmailErrorSeqRef.current) return
    handledEmailErrorSeqRef.current = emailErrorSeq
    emailInputRef.current?.focus({ preventScroll: true })
    emailInputRef.current?.scrollIntoView({ block: 'center' })
  }, [emailErrorSeq])

  function focusEmailError(message: string) {
    setEmailError(message)
    setEmailErrorSeq((n) => n + 1)
  }

  function mergeOwnerUpdate(updated: PlatformCompany) {
    queryClient.setQueryData<PlatformCompanyDetail>(platformKeys.company(company.id), (prev) =>
      prev
        ? { ...prev, ...updated, future_confirmed_count: prev.future_confirmed_count }
        : { ...company, ...updated },
    )
    void queryClient.invalidateQueries({ queryKey: platformKeys.companyLists() })
    void queryClient.invalidateQueries({ queryKey: platformKeys.company(company.id) })
    void queryClient.invalidateQueries({ queryKey: platformKeys.userLists() })
  }

  async function verifyOwner(context: { mode: 'conflict' | 'lost'; email?: string }) {
    if (refreshingOwner) return
    setReloadContext(context)
    setReloadRequired(true)
    setRefreshingOwner(true)
    try {
      const key = platformKeys.company(company.id)
      await queryClient.cancelQueries({ queryKey: key })
      const fresh = await queryClient.fetchQuery({
        queryKey: key,
        queryFn: ({ signal }) => getPlatformCompany(company.id, signal),
        networkMode: 'always',
        retry: false,
      })
      void queryClient.invalidateQueries({ queryKey: platformKeys.companyLists() })
      void queryClient.invalidateQueries({ queryKey: platformKeys.userLists() })
      setReloadRequired(false)
      setReloadContext(null)
      if (
        context.mode === 'lost' &&
        context.email &&
        fresh.owner?.email.toLowerCase() === context.email.toLowerCase()
      ) {
        setCandidate(null)
        setCandidateNotFound(false)
        setSearchEmail('')
        setEmailError(null)
        setGeneralError(null)
        setSearchOpen(false)
        onNotice(
          'Provjera potvrđuje da je vlasnik tvrtke spremljen: ' +
            fresh.owner.email +
            (fresh.is_active ? '' : ' · Pristup je moguć tek nakon aktivacije tvrtke.'),
        )
      } else if (context.mode === 'lost') {
        setGeneralError(
          'Ishod dodjele vlasnika nije potvrđen. Provjerite trenutačnog vlasnika prije novog pokušaja.',
        )
      } else if (
        generalError === 'Vlasnika nije moguće provjeriti. Osvježite podatke prije nove dodjele.'
      ) {
        setGeneralError(null)
      }
    } catch {
      setReloadRequired(true)
      setReloadContext(context)
      setGeneralError('Vlasnika nije moguće provjeriti. Osvježite podatke prije nove dodjele.')
    } finally {
      setRefreshingOwner(false)
    }
  }

  const assignMutation = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: ({ email, ownerId }: { email: string; ownerId?: number }) =>
      assignOwner(company.id, email, ownerId),
    onSuccess: (updated, variables) => {
      setReplaceReturnFocus(false)
      setReplaceModalOpen(false)
      setPendingReplaceEmail(null)
      setCandidate(null)
      setCandidateNotFound(false)
      setSearchEmail('')
      setEmailError(null)
      setGeneralError(null)
      setSearchOpen(false)
      mergeOwnerUpdate(updated)
      onNotice(
        (variables.ownerId ? 'Vlasnik tvrtke je promijenjen. ' : 'Vlasnik tvrtke je dodijeljen. ') +
          variables.email +
          (updated.is_active ? '' : ' · Pristup je moguć tek nakon aktivacije tvrtke.'),
      )
    },
    onError: async (error, variables) => {
      if (error instanceof ApiError && ['owner_changed', 'owner_exists'].includes(error.code)) {
        setReplaceModalOpen(false)
        setPendingReplaceEmail(null)
        setGeneralError(
          'Dodjela za ' +
            variables.email +
            ' nije spremljena. Provjerite trenutačnog vlasnika i ponovno potvrdite.',
        )
        await verifyOwner({ mode: 'conflict', email: variables.email })
        return
      }
      if (error instanceof ApiError && error.status === 400) {
        const message =
          error.errors?.email?.join(' ') ??
          (error.code !== 'error' && error.message
            ? error.message
            : 'Dodjela vlasnika nije uspjela.')
        if (replaceModalOpen) {
          setReplaceReturnFocus(false)
          setReplaceModalOpen(false)
        }
        setPendingReplaceEmail(null)
        setCandidate(null)
        setSearchOpen(true)
        focusEmailError(variables.email + ' · ' + message)
        return
      }
      if (!(error instanceof ApiError) || error.status >= 500) {
        if (replaceModalOpen) {
          setReplaceReturnFocus(false)
          setReplaceModalOpen(false)
        }
        setPendingReplaceEmail(null)
        setGeneralError(
          'Ishod dodjele vlasnika nije potvrđen. Provjerite trenutačnog vlasnika prije novog pokušaja.',
        )
        await verifyOwner({ mode: 'lost', email: variables.email })
        return
      }
      setGeneralError(
        error instanceof ApiError && error.status === 403
          ? 'Nemate dopuštenje za dodjelu vlasnika.'
          : 'Dodjelu vlasnika nije moguće spremiti. Pokušajte ponovno.',
      )
    },
  })

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (searching || assignMutation.isPending) return
    const trimmed = searchEmail.trim()
    setGeneralError(null)
    setCandidate(null)
    setCandidateNotFound(false)
    setEmailError(null)

    if (!trimmed) {
      focusEmailError('Ovo polje ne smije biti prazno.')
      return
    }
    if (!EMAIL_RE.test(trimmed)) {
      focusEmailError('Unesite valjanu adresu e-pošte.')
      return
    }

    setSearching(true)
    try {
      const found = await findOwnerCandidate(trimmed)
      if (!found) {
        setCandidateNotFound(true)
        focusEmailError('Nije pronađen aktivan korisnik s tom adresom.')
        return
      }
      setCandidate(found)
      if (found.role === 'ADMINISTRATOR') {
        focusEmailError('Administrator ne može biti vlasnik tvrtke.')
      } else if (found.company !== null && found.company.id !== company.id) {
        focusEmailError('Korisnik već pripada drugoj tvrtki.')
      }
    } catch {
      setGeneralError('Pretraga korisnika nije uspjela. Pokušajte ponovno.')
    } finally {
      setSearching(false)
    }
  }

  function closeReplaceModal() {
    if (assignMutation.isPending) return
    setReplaceReturnFocus(true)
    setReplaceModalOpen(false)
    setPendingReplaceEmail(null)
  }

  const candidateIsAdmin = candidate?.role === 'ADMINISTRATOR'
  const candidateOtherCompany =
    candidate !== null && candidate.company !== null && candidate.company.id !== company.id
  const candidateAlreadyOwner =
    candidate !== null &&
    company.owner !== null &&
    candidate.email.toLowerCase() === company.owner.email.toLowerCase()
  const candidateEligible =
    !reloadRequired &&
    !refreshingOwner &&
    candidate !== null &&
    !candidateIsAdmin &&
    !candidateOtherCompany &&
    !candidateAlreadyOwner

  const isReplacing = company.owner !== null
  const modalBusy = assignMutation.isPending

  return (
    <Card>
      <Stack gap="md">
        <div>
          <Title order={2} size="h3">
            Vlasnik
          </Title>
          <Text size="sm" c="dimmed">
            Tvrtka može imati najviše jednog aktivnog vlasnika.
          </Text>
        </div>

        {company.owner ? (
          <Group justify="space-between" align="center" wrap="wrap" gap="sm">
            <div className={styles.wrap}>
              <Text fw={600}>{userFullName(company.owner)}</Text>
              <Text size="sm" c="gray.7">
                {company.owner.email} · uloga: Vlasnik
              </Text>
            </div>
            {!searchOpen && (
              <Button
                type="button"
                variant="light"
                disabled={refreshingOwner || assignMutation.isPending}
                onClick={() => {
                  setSearchOpen(true)
                  setEmailError(null)
                  setGeneralError(null)
                  setCandidate(null)
                  setCandidateNotFound(false)
                }}
              >
                Promijeni vlasnika
              </Button>
            )}
          </Group>
        ) : (
          <Text c="dimmed">Vlasnik nije dodijeljen.</Text>
        )}

        {!searchOpen && company.owner !== null && (
          <>
            {reloadRequired && !assignMutation.isPending && (
              <Button
                type="button"
                w="fit-content"
                loading={refreshingOwner}
                onClick={() => void verifyOwner(reloadContext ?? { mode: 'lost' })}
              >
                Učitaj ponovno
              </Button>
            )}
            {generalError && !replaceModalOpen && (
              <Alert color="red" role="alert">
                {generalError}
              </Alert>
            )}
          </>
        )}

        {(searchOpen || company.owner === null) && (
          <Box component="form" className={styles.form} onSubmit={handleSearch} noValidate>
            <Stack gap="sm">
              <Flex
                direction={{ base: 'column', sm: 'row' }}
                align={{ base: 'stretch', sm: 'flex-start' }}
                gap="sm"
              >
                <TextInput
                  ref={emailInputRef}
                  name="owner_email"
                  type="email"
                  inputMode="email"
                  label="E-pošta korisnika"
                  placeholder="korisnik@example.com"
                  value={searchEmail}
                  style={{ flex: 1 }}
                  disabled={searching || assignMutation.isPending}
                  error={emailError}
                  onChange={(event) => {
                    setSearchEmail(event.currentTarget.value)
                    setEmailError(null)
                    setGeneralError(null)
                    setCandidate(null)
                    setCandidateNotFound(false)
                  }}
                />
                <Group gap="xs" mt={{ base: 0, sm: 25 }} wrap="wrap">
                  <Button
                    type="submit"
                    variant="light"
                    leftSection={<IconSearch size={16} aria-hidden />}
                    loading={searching}
                    disabled={assignMutation.isPending || refreshingOwner}
                  >
                    Traži
                  </Button>
                  {company.owner !== null && (
                    <Button
                      type="button"
                      variant="subtle"
                      color="gray"
                      disabled={searching || assignMutation.isPending || refreshingOwner}
                      onClick={() => {
                        setSearchOpen(false)
                        setSearchEmail('')
                        setEmailError(null)
                        setGeneralError(null)
                        setCandidate(null)
                        setCandidateNotFound(false)
                      }}
                    >
                      Odustani od zamjene
                    </Button>
                  )}
                </Group>
              </Flex>

              {reloadRequired && !assignMutation.isPending && (
                <Button
                  type="button"
                  w="fit-content"
                  loading={refreshingOwner}
                  onClick={() => void verifyOwner(reloadContext ?? { mode: 'lost' })}
                >
                  Učitaj ponovno
                </Button>
              )}
              {generalError && !replaceModalOpen && (
                <Alert color="red" role="alert">
                  {generalError}
                </Alert>
              )}

              {candidateNotFound && (
                <Text size="sm" c="dimmed">
                  Provjerite je li korisnik registriran i aktivan u sustavu.
                </Text>
              )}

              {candidate && (
                <Card p="sm" withBorder shadow="none" className={styles.candidateCard}>
                  <Stack gap="xs">
                    <Group justify="space-between" align="flex-start" wrap="wrap" gap="sm">
                      <div className={styles.wrap}>
                        <Text fw={600}>{userFullName(candidate)}</Text>
                        <Text size="sm" c="gray.7">
                          {candidate.email} · {ROLE_LABELS[candidate.role]}
                          {candidate.company ? ` · ${candidate.company.name}` : ''}
                        </Text>
                      </div>
                      {candidateEligible && (
                        <Button
                          type="button"
                          loading={assignMutation.isPending && !replaceModalOpen}
                          disabled={assignMutation.isPending}
                          onClick={() => {
                            setGeneralError(null)
                            if (isReplacing) {
                              setReplaceReturnFocus(true)
                              setOwnerAtConfirmation(company.owner)
                              setPendingReplaceEmail(candidate.email)
                              setReplaceModalOpen(true)
                            } else {
                              assignMutation.mutate({ email: candidate.email })
                            }
                          }}
                        >
                          {isReplacing ? 'Promijeni vlasnika' : 'Dodijeli kao vlasnika'}
                        </Button>
                      )}
                    </Group>
                    {candidateOtherCompany && (
                      <Text size="sm" c="dimmed">
                        Vlasnik i djelatnik povezani su s jednom tvrtkom, pa dodjela nije moguća.
                      </Text>
                    )}
                    {candidateAlreadyOwner && (
                      <Text size="sm" c="dimmed">
                        Ovaj korisnik je već vlasnik ove tvrtke.
                      </Text>
                    )}
                    {candidateEligible && (
                      <Text size="sm" c="dimmed">
                        {!company.is_active
                          ? 'Uloga vrijedi odmah, ali pristup panelu moguć je tek nakon aktivacije tvrtke.'
                          : isReplacing
                            ? 'Novi vlasnik zamjenjuje dosadašnjeg, koji gubi pristup panelu tvrtke. Promjena traži potvrdu.'
                            : 'Korisnik dobiva ulogu Vlasnik i pristup panelu ove tvrtke.'}
                      </Text>
                    )}
                  </Stack>
                </Card>
              )}
            </Stack>
          </Box>
        )}
      </Stack>

      <Modal
        opened={replaceModalOpen}
        onClose={closeReplaceModal}
        title="Promijeniti vlasnika tvrtke?"
        classNames={{ title: styles.dialogTitle }}
        closeButtonProps={{
          'aria-label': 'Zatvori dijalog',
          disabled: modalBusy,
          miw: 44,
          mih: 44,
        }}
        returnFocus={false}
      >
        <Stack gap="md">
          <Text fw={700} className={styles.wrap}>
            {company.name}
          </Text>
          {ownerAtConfirmation && (
            <div className={styles.wrap}>
              <Text size="sm" c="dimmed">
                Dosadašnji vlasnik:
              </Text>
              <Text fw={600}>
                {userFullName(ownerAtConfirmation)} ({ownerAtConfirmation.email})
              </Text>
            </div>
          )}
          {pendingReplaceEmail && (
            <div className={styles.wrap}>
              <Text size="sm" c="dimmed">
                Novi vlasnik:
              </Text>
              <Text fw={600}>
                {candidate
                  ? `${userFullName(candidate)} (${pendingReplaceEmail})`
                  : pendingReplaceEmail}
              </Text>
            </div>
          )}
          <Text>Novi vlasnik zamjenjuje dosadašnjeg, koji gubi pristup panelu tvrtke.</Text>
          {generalError && (
            <Alert color="red" role="alert">
              {generalError}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button
              type="button"
              variant="default"
              data-autofocus
              disabled={modalBusy}
              onClick={closeReplaceModal}
            >
              Odustani
            </Button>
            <Button
              type="button"
              loading={modalBusy}
              disabled={!pendingReplaceEmail || !ownerAtConfirmation}
              onClick={() => {
                if (!pendingReplaceEmail || !ownerAtConfirmation || modalBusy) return
                setGeneralError(null)
                assignMutation.mutate({
                  email: pendingReplaceEmail,
                  ownerId: ownerAtConfirmation.id,
                })
              }}
            >
              Promijeni vlasnika
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  )
}

function StatusSection({
  company,
  onNotice,
}: {
  company: PlatformCompanyDetail
  onNotice: (message: string) => void
}) {
  const queryClient = useQueryClient()
  const [pendingCount, setPendingCount] = useState(0)
  const [refreshingStatus, setRefreshingStatus] = useState(false)
  const [statusReloadReason, setStatusReloadReason] = useState<
    'deactivate' | 'activate' | 'pending' | null
  >(null)
  const [deactivateOpen, setDeactivateOpen] = useState(false)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [deactivateReturnFocus, setDeactivateReturnFocus] = useState(true)

  useFocusReturn({
    opened: deactivateOpen,
    shouldReturnFocus: deactivateReturnFocus,
  })

  function syncCompanyState(updated: PlatformCompany, resetPending = false) {
    queryClient.setQueryData<PlatformCompanyDetail>(platformKeys.company(company.id), (prev) =>
      prev
        ? {
            ...prev,
            ...updated,
            future_confirmed_count: prev.future_confirmed_count,
            ...(resetPending ? { pending_requests_count: 0 } : {}),
          }
        : { ...company, ...updated, ...(resetPending ? { pending_requests_count: 0 } : {}) },
    )
    void queryClient.invalidateQueries({ queryKey: platformKeys.companyLists() })
    void queryClient.invalidateQueries({ queryKey: platformKeys.company(company.id) })
    void queryClient.invalidateQueries({ queryKey: catalogKeys.all })
  }

  async function verifyStatus(reason: 'deactivate' | 'activate' | 'pending') {
    if (refreshingStatus) return
    setStatusReloadReason(reason)
    setRefreshingStatus(true)
    try {
      const key = platformKeys.company(company.id)
      await queryClient.cancelQueries({ queryKey: key })
      await queryClient.fetchQuery({
        queryKey: key,
        queryFn: ({ signal }) => getPlatformCompany(company.id, signal),
        networkMode: 'always',
        retry: false,
      })
      void queryClient.invalidateQueries({ queryKey: platformKeys.companyLists() })
      void queryClient.invalidateQueries({ queryKey: catalogKeys.all })
      setStatusReloadReason(null)
      if (reason === 'deactivate') {
        setStatusError('Ishod deaktivacije nije potvrđen. Provjerite osvježeni status tvrtke.')
      } else if (reason === 'activate') {
        setStatusError('Ishod aktivacije nije potvrđen. Provjerite osvježeni status tvrtke.')
      }
    } catch {
      setStatusReloadReason(reason)
      setStatusError(
        reason === 'pending'
          ? 'Broj zahtjeva nije moguće provjeriti. Provjerite status prije ponavljanja radnje.'
          : 'Status tvrtke nije moguće provjeriti. Provjerite status prije ponavljanja radnje.',
      )
    } finally {
      setRefreshingStatus(false)
    }
  }

  const deactivateMutation = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: () => deactivateCompany(company.id, pendingCount),
    onSuccess: (result) => {
      setDeactivateReturnFocus(false)
      setDeactivateOpen(false)
      setStatusError(null)
      setStatusReloadReason(null)
      syncCompanyState(result, true)
      const extra =
        result.rejected_requests_count > 0
          ? ` Odbijeno zahtjeva na čekanju: ${result.rejected_requests_count}.`
          : ''
      onNotice(`Tvrtka je deaktivirana.${extra}`)
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === 'pending_changed') {
        setDeactivateOpen(false)
        setStatusError(error.message)
        await verifyStatus('pending')
        return
      }
      if (!(error instanceof ApiError) || error.status >= 500) {
        setDeactivateReturnFocus(false)
        setDeactivateOpen(false)
        setStatusError('Ishod deaktivacije nije potvrđen. Provjerite osvježeni status tvrtke.')
        await verifyStatus('deactivate')
        return
      }
      setStatusError(
        error instanceof ApiError && error.status === 403
          ? 'Nemate dopuštenje za deaktivaciju tvrtke.'
          : 'Deaktivacija tvrtke nije uspjela. Pokušajte ponovno.',
      )
    },
  })

  const activateMutation = useMutation({
    networkMode: 'always',
    retry: false,
    mutationFn: () => activateCompany(company.id),
    onSuccess: (result) => {
      setStatusError(null)
      setStatusReloadReason(null)
      syncCompanyState(result)
      onNotice('Tvrtka je aktivirana.')
    },
    onError: async (error) => {
      if (!(error instanceof ApiError) || error.status >= 500) {
        setStatusError('Ishod aktivacije nije potvrđen. Provjerite osvježeni status tvrtke.')
        await verifyStatus('activate')
        return
      }
      setStatusError(
        error instanceof ApiError && error.status === 403
          ? 'Nemate dopuštenje za aktivaciju tvrtke.'
          : 'Aktivacija tvrtke nije uspjela. Pokušajte ponovno.',
      )
    },
  })

  const busy =
    deactivateMutation.isPending ||
    activateMutation.isPending ||
    refreshingStatus ||
    statusReloadReason !== null

  return (
    <Card>
      <Stack gap="md">
        <Title order={2} size="h3">
          Status
        </Title>
        <Group justify="space-between" align="center" wrap="wrap" gap="sm">
          <Stack gap={4}>
            <StatusBadge active={company.is_active} />
            <Text size="sm" c="dimmed">
              {company.is_active
                ? 'Ako deaktivirate tvrtku, ona i njezina plovila nestaju iz javne pretrage.'
                : 'Tvrtka se u popisu prikazuje sa statusom Neaktivna. Aktivacija je vraća u javnu pretragu. Odbijeni zahtjevi neće se vratiti.'}
            </Text>
          </Stack>
          {company.is_active ? (
            <Button
              type="button"
              color="red"
              variant="light"
              className={styles.deactivate}
              disabled={busy}
              onClick={() => {
                setDeactivateReturnFocus(true)
                setStatusError(null)
                setPendingCount(company.pending_requests_count)
                setDeactivateOpen(true)
              }}
            >
              Deaktiviraj tvrtku
            </Button>
          ) : (
            <Button
              type="button"
              loading={activateMutation.isPending}
              disabled={busy}
              onClick={() => {
                setStatusError(null)
                activateMutation.mutate()
              }}
            >
              Aktiviraj tvrtku
            </Button>
          )}
        </Group>
        {statusError && !deactivateOpen && (
          <Alert color="red" role="alert">
            {statusError}
          </Alert>
        )}
        {statusReloadReason !== null &&
          !deactivateOpen &&
          !deactivateMutation.isPending &&
          !activateMutation.isPending && (
            <Button
              type="button"
              w="fit-content"
              loading={refreshingStatus}
              onClick={() => void verifyStatus(statusReloadReason)}
            >
              Provjeri status
            </Button>
          )}
      </Stack>

      <Modal
        opened={deactivateOpen}
        onClose={() => {
          if (deactivateMutation.isPending) return
          setDeactivateReturnFocus(true)
          setDeactivateOpen(false)
        }}
        title="Deaktivirati tvrtku?"
        classNames={{ title: styles.dialogTitle }}
        closeButtonProps={{
          'aria-label': 'Zatvori dijalog',
          disabled: deactivateMutation.isPending,
          miw: 44,
          mih: 44,
        }}
        returnFocus={false}
      >
        <Stack gap="md">
          <Text fw={700} className={styles.wrap}>
            {company.name}
          </Text>
          <Text fw={600}>Zahtjevi na čekanju: {pendingCount}</Text>
          <Text>Svi zahtjevi na čekanju bit će odbijeni. Ponovna aktivacija neće ih vratiti.</Text>
          <Text fw={600}>Buduće potvrđene rezervacije: {company.future_confirmed_count}</Text>
          <Stack gap="xs">
            <Text>Tvrtka i njezina plovila nestaju iz javne pretrage.</Text>
            {company.future_confirmed_count > 0 && (
              <Text>Potvrđene rezervacije ostaju važeće.</Text>
            )}
            <Text>Postojeće rezervacije i povijest ostaju sačuvani.</Text>
          </Stack>
          {statusError && (
            <Alert color="red" role="alert">
              {statusError}
            </Alert>
          )}
          <Group justify="flex-end">
            <Button
              type="button"
              variant="default"
              data-autofocus
              disabled={deactivateMutation.isPending}
              onClick={() => {
                setDeactivateReturnFocus(true)
                setDeactivateOpen(false)
              }}
            >
              Odustani
            </Button>
            <Button
              type="button"
              color="red.8"
              loading={deactivateMutation.isPending}
              onClick={() => {
                setStatusError(null)
                deactivateMutation.mutate()
              }}
            >
              Deaktiviraj
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  )
}

function CompanyFormContent({
  company,
  isBackgroundPaused,
  refreshError,
}: {
  company: PlatformCompanyDetail | null
  isBackgroundPaused: boolean
  refreshError: ReactNode
}) {
  const isEdit = company !== null
  const navigate = useNavigate()
  const { pathname, search, hash, state } = useLocation()
  const initialNotice = isEdit ? (state as LocationState)?.notice : null
  const queryClient = useQueryClient()
  const formRef = useRef<HTMLFormElement>(null)
  const formErrorRef = useRef<HTMLDivElement>(null)
  const noticeRef = useRef<HTMLDivElement>(null)
  const handledErrorSeqRef = useRef(0)
  const handledNoticeSeqRef = useRef(0)

  const { draft, original, reset, change, dirty, conflict, handleConflict } =
    useCompanyDraft<CompanyField>(company)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [duplicateOib, setDuplicateOib] = useState('')
  const duplicate = useQuery({
    queryKey: platformKeys.companies({ search: duplicateOib }),
    queryFn: ({ signal }) => getPlatformCompanies({ search: duplicateOib }, signal),
    enabled: !!duplicateOib,
  })
  const existing = duplicate.data?.results.find((row) => row.oib === duplicateOib)
  const [formError, setFormError] = useState<string | null>(null)
  const [formErrorIsOffline, setFormErrorIsOffline] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(
    initialNotice ? { kind: 'success', message: initialNotice } : null,
  )
  const [errorSeq, setErrorSeq] = useState(0)
  const [noticeSeq, setNoticeSeq] = useState(initialNotice ? 1 : 0)

  // Keep the confirmation in this form, but consume it from the history entry.
  useEffect(() => {
    if (initialNotice) void navigate({ pathname, search, hash }, { replace: true, state: null })
  }, [initialNotice, navigate, pathname, search, hash])

  const values: CompanyInput = {
    name: draft.name ?? company?.name ?? '',
    oib: draft.oib ?? company?.oib ?? '',
    address: draft.address ?? company?.address ?? '',
    email: draft.email ?? company?.email ?? '',
    phone: draft.phone ?? company?.phone ?? '',
  }

  function showNotice(kind: Notice['kind'], message: string) {
    setFormError(null)
    setFormErrorIsOffline(false)
    setNotice({ kind, message })
    setNoticeSeq((n) => n + 1)
  }

  const createMutation = useMutation({
    mutationFn: createCompany,
    networkMode: 'always',
    retry: false,
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: platformKeys.companyLists() })
      void queryClient.invalidateQueries({ queryKey: catalogKeys.all })
      navigate(`/administracija/tvrtke/${created.id}`, {
        replace: true,
        state: { notice: 'Tvrtka je spremljena. Sada možete dodijeliti vlasnika.' },
      })
    },
    onError: handleSaveError,
  })

  const updateMutation = useMutation({
    mutationFn: (patch: CompanyUpdate) => updateCompany(company!.id, patch, original),
    networkMode: 'always',
    retry: false,
    onSuccess: (updated) => {
      void queryClient.cancelQueries({ queryKey: platformKeys.company(updated.id) })
      queryClient.setQueryData(platformKeys.company(updated.id), updated)
      void queryClient.invalidateQueries({ queryKey: platformKeys.companyLists() })
      void queryClient.invalidateQueries({ queryKey: platformKeys.company(updated.id) })
      void queryClient.invalidateQueries({ queryKey: catalogKeys.all })
      reset()
      showNotice('success', 'Podaci tvrtke su spremljeni. Vlasnik i status mijenjaju se zasebno.')
    },
    onError: (error) => {
      if (isUncertainOutcome(error) && company) {
        void queryClient.invalidateQueries({ queryKey: platformKeys.company(company.id) })
        void queryClient.invalidateQueries({ queryKey: platformKeys.companyLists() })
      }
      handleSaveError(error)
    },
  })

  function handleSaveError(error: unknown) {
    if (handleConflict(error) && company) {
      void queryClient.invalidateQueries({ queryKey: platformKeys.company(company.id) })
      return
    }
    if (error instanceof ApiError && error.status === 400) {
      const mapped = mapServerErrors(error)
      if (mapped.fieldErrors.oib && isValidOibChecksum(values.oib)) setDuplicateOib(values.oib)
      setFieldErrors(mapped.fieldErrors)
      setFormError(mapped.generalError)
    } else if (error instanceof ApiError && error.status === 403) {
      setFieldErrors({})
      setFormError(
        error.code !== 'error' && error.message
          ? error.message
          : 'Nemate dopuštenje za spremanje podataka tvrtke.',
      )
    } else if (isUncertainOutcome(error)) {
      setFieldErrors({})
      setFormError(
        'Ne možemo potvrditi jesu li promjene spremljene. Unos je sačuvan u obrascu. Osvježite stranicu ili pokušajte ponovno.',
      )
    } else {
      setFieldErrors({})
      setFormError('Promjene nije moguće spremiti. Pokušajte ponovno.')
    }
    setFormErrorIsOffline(false)
    setErrorSeq((n) => n + 1)
  }

  const isPending = createMutation.isPending || updateMutation.isPending

  useEffect(() => {
    if (isPending || errorSeq === 0 || errorSeq === handledErrorSeqRef.current) return
    handledErrorSeqRef.current = errorSeq
    if (Object.keys(fieldErrors).length > 0) {
      const firstInvalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')
      firstInvalid?.focus({ preventScroll: true })
      firstInvalid?.scrollIntoView({ block: 'center' })
    } else if (formError) {
      formErrorRef.current?.focus({ preventScroll: true })
      formErrorRef.current?.scrollIntoView({ block: 'center' })
    }
  }, [errorSeq, fieldErrors, formError, isPending])

  useEffect(() => {
    if (isPending || noticeSeq === 0 || noticeSeq === handledNoticeSeqRef.current || !notice) {
      return
    }
    handledNoticeSeqRef.current = noticeSeq
    noticeRef.current?.focus({ preventScroll: true })
    noticeRef.current?.scrollIntoView({ block: 'center' })
  }, [isPending, notice, noticeSeq])

  function handleChange(field: CompanyField, value: string) {
    if (field === 'oib') setDuplicateOib('')
    change(field, value)
    setNotice(null)
    if (fieldErrors[field]) {
      setFieldErrors((prev) => {
        const next = { ...prev }
        delete next[field]
        return next
      })
    }
  }

  function handleSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isPending || conflict) return

    const trimmed: CompanyInput = {
      name: values.name.trim(),
      oib: values.oib.trim(),
      address: values.address.trim(),
      email: values.email.trim(),
      phone: values.phone.trim(),
    }

    const errors = validateCompanyValues(trimmed)
    setFieldErrors(errors)
    setFormError(null)
    setFormErrorIsOffline(false)
    setNotice(null)

    if (Object.keys(errors).length > 0) {
      setErrorSeq((n) => n + 1)
      return
    }

    if (isEdit) {
      const patch: CompanyUpdate = {}
      for (const field of COMPANY_FIELDS) {
        if (trimmed[field] !== original[field] && draft[field] !== undefined) {
          patch[field] = trimmed[field]
        }
      }
      if (Object.keys(patch).length === 0) {
        reset()
        showNotice('info', 'Nema izmjena za spremanje.')
        return
      }
      if (!navigator.onLine) {
        setFormError(
          'Mrežna veza je prekinuta. Promjene nisu poslane. Unos je sačuvan u obrascu. Nakon povratka veze pokušajte ponovno.',
        )
        setFormErrorIsOffline(true)
        setErrorSeq((n) => n + 1)
        return
      }
      updateMutation.mutate(patch)
    } else {
      if (!navigator.onLine) {
        setFormError(
          'Mrežna veza je prekinuta. Tvrtka nije spremljena. Unos je sačuvan u obrascu. Nakon povratka veze pokušajte ponovno.',
        )
        setFormErrorIsOffline(true)
        setErrorSeq((n) => n + 1)
        return
      }
      createMutation.mutate(trimmed)
    }
  }

  return (
    <Stack gap="lg">
      {isBackgroundPaused && !formErrorIsOffline && <PausedLoad previousResults />}
      {!isBackgroundPaused && refreshError}
      {notice && (
        <Alert
          ref={noticeRef}
          tabIndex={-1}
          role="status"
          color={notice.kind === 'success' ? 'green' : 'blue'}
          className={notice.kind === 'success' ? styles.success : undefined}
        >
          {notice.message}
          {isEdit && !company.owner && (
            <Button
              ml="xs"
              variant="light"
              onClick={() =>
                document.querySelector<HTMLInputElement>('input[name="owner_email"]')?.focus()
              }
            >
              Dodijeli vlasnika
            </Button>
          )}
        </Alert>
      )}
      {conflict}
      {formError && (
        <Alert ref={formErrorRef} tabIndex={-1} color="red" role="alert">
          {formError}
        </Alert>
      )}

      <SimpleGrid cols={{ base: 1, xl: isEdit ? 2 : 1 }} style={{ alignItems: 'start' }}>
        <Box
          component="form"
          className={styles.form}
          ref={formRef}
          onSubmit={handleSubmit}
          noValidate
        >
          <Fieldset variant="unstyled" disabled={isPending} aria-busy={isPending}>
            <Stack gap="md">
              <Card>
                <Stack gap="md">
                  <Title order={2} size="h3">
                    Podaci tvrtke
                  </Title>
                  <SimpleGrid cols={{ base: 1, sm: 2 }}>
                    <TextInput
                      name="name"
                      label="Naziv"
                      required
                      value={values.name}
                      onChange={(event) => handleChange('name', event.currentTarget.value)}
                      inputWrapperOrder={['label', 'input', 'description', 'error']}
                      description={'Preostalo znakova: ' + Math.max(0, 255 - values.name.length)}
                      error={
                        values.name.length > 255 ? 'Unesite najviše 255 znakova.' : fieldErrors.name
                      }
                    />
                    <TextInput
                      name="oib"
                      label="OIB"
                      required
                      inputMode="numeric"
                      description="OIB ima 11 znamenki i jedinstven je u sustavu."
                      inputWrapperOrder={['label', 'input', 'description', 'error']}
                      value={values.oib}
                      onChange={(event) =>
                        handleChange(
                          'oib',
                          event.currentTarget.value.replace(/\s/g, '').slice(0, 11),
                        )
                      }
                      error={
                        existing ? (
                          <>
                            {fieldErrors.oib}{' '}
                            <Link to={'/administracija/tvrtke/' + existing.id}>
                              Otvori tvrtku {existing.name}
                            </Link>
                          </>
                        ) : (
                          fieldErrors.oib
                        )
                      }
                    />
                  </SimpleGrid>
                  <TextInput
                    name="address"
                    label="Adresa"
                    required
                    autoComplete="street-address"
                    value={values.address}
                    onChange={(event) => handleChange('address', event.currentTarget.value)}
                    error={fieldErrors.address}
                  />
                  <SimpleGrid cols={{ base: 1, sm: 2 }}>
                    <TextInput
                      name="email"
                      type="email"
                      inputMode="email"
                      label="E-pošta"
                      required
                      autoComplete="email"
                      value={values.email}
                      onChange={(event) => handleChange('email', event.currentTarget.value)}
                      error={fieldErrors.email}
                    />
                    <TextInput
                      name="phone"
                      type="tel"
                      inputMode="tel"
                      label="Telefon"
                      required
                      autoComplete="tel"
                      value={values.phone}
                      onChange={(event) => handleChange('phone', event.currentTarget.value)}
                      error={fieldErrors.phone}
                    />
                  </SimpleGrid>
                </Stack>
              </Card>
              <Flex direction={{ base: 'column-reverse', sm: 'row' }} justify="flex-end" gap="sm">
                {isEdit ? (
                  <Button
                    variant="default"
                    type="button"
                    disabled={!dirty && !conflict}
                    onClick={() => {
                      reset()
                      setFieldErrors({})
                      setFormError(null)
                      setDuplicateOib('')
                      setNotice(null)
                    }}
                  >
                    Odustani od izmjena
                  </Button>
                ) : (
                  <Button
                    component={Link}
                    to="/administracija/tvrtke"
                    variant="default"
                    disabled={isPending}
                  >
                    Odustani
                  </Button>
                )}
                <Button
                  type="submit"
                  disabled={Boolean(conflict) || (isEdit && !dirty)}
                  leftSection={isPending && <Loader size="xs" color="currentColor" />}
                  aria-busy={isPending}
                >
                  {isPending ? 'Spremanje…' : isEdit ? 'Spremi podatke tvrtke' : 'Spremi tvrtku'}
                </Button>
              </Flex>
            </Stack>
          </Fieldset>
        </Box>

        {isEdit ? (
          <Stack>
            <OwnerSection company={company} onNotice={(msg) => showNotice('success', msg)} />
            <StatusSection company={company} onNotice={(msg) => showNotice('success', msg)} />
          </Stack>
        ) : (
          <Text c="dimmed">Vlasnika možete dodijeliti nakon spremanja tvrtke.</Text>
        )}
      </SimpleGrid>
    </Stack>
  )
}

function CompanyFormPage() {
  const { id } = useParams()

  const isEdit = id !== undefined
  const validId = isEdit && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))
  const numericId = validId ? Number(id) : 0

  const companyQuery = useQuery({
    queryKey: platformKeys.company(numericId),
    queryFn: ({ signal }) => getPlatformCompany(numericId, signal),
    enabled: validId,
    refetchOnWindowFocus: false,
    retry: shouldRetryLoad,
  })

  const pageTitle = isEdit
    ? validId &&
      companyQuery.data &&
      !(companyQuery.error instanceof ApiError && companyQuery.error.status === 404)
      ? companyQuery.data.name
      : 'Tvrtka'
    : 'Nova tvrtka'
  useDocumentTitle(`${pageTitle} – ChartIt`)

  const backLink = (
    <Anchor
      component={Link}
      to="/administracija/tvrtke"
      size="sm"
      w="fit-content"
      py="sm"
      px="xs"
      mih={44}
    >
      <Group gap={4} wrap="nowrap">
        <IconArrowLeft size={16} aria-hidden />
        <span>Natrag na tvrtke</span>
      </Group>
    </Anchor>
  )

  if (!isEdit) {
    return (
      <Stack gap="md" maw={840}>
        {backLink}
        <Title order={1}>Nova tvrtka</Title>
        <CompanyFormContent
          key="new"
          company={null}
          isBackgroundPaused={false}
          refreshError={null}
        />
      </Stack>
    )
  }

  if (!validId || (companyQuery.error instanceof ApiError && companyQuery.error.status === 404)) {
    return (
      <Stack gap="md" maw={840}>
        {backLink}
        <Title order={1}>Tvrtka</Title>
        <Alert color="red" role="alert">
          <Stack gap="xs" align="start">
            <Text>Traženi podaci nisu dostupni.</Text>
            <Button component={Link} to="/administracija/tvrtke" variant="light">
              Natrag na tvrtke
            </Button>
          </Stack>
        </Alert>
      </Stack>
    )
  }

  const isAuthError =
    companyQuery.error instanceof ApiError && [401, 403].includes(companyQuery.error.status)

  if (isAuthError) {
    const status = (companyQuery.error as ApiError).status
    return (
      <Stack gap="md" maw={840}>
        {backLink}
        <Title order={1}>Tvrtka</Title>
        <LoadError
          message={status === 403 ? 'Nemate pristup podacima tvrtke.' : undefined}
          pending={companyQuery.isFetching}
          retry={() => void companyQuery.refetch()}
        />
      </Stack>
    )
  }

  if (!companyQuery.data) {
    return (
      <Stack gap="md" maw={840}>
        {backLink}
        <Title order={1}>Tvrtka</Title>
        {companyQuery.isPaused ? (
          <PausedLoad />
        ) : companyQuery.isError ? (
          <LoadError pending={companyQuery.isFetching} retry={() => void companyQuery.refetch()} />
        ) : (
          <PageLoader />
        )}
      </Stack>
    )
  }

  const refreshError = companyQuery.isError ? (
    <LoadError
      message="Podatke nije moguće osvježiti. Prikazani su posljednji učitani podaci."
      pending={companyQuery.isFetching}
      retry={() => void companyQuery.refetch()}
    />
  ) : null

  return (
    <Stack gap="md">
      {backLink}
      <Title order={1} className={styles.wrap}>
        {companyQuery.data.name}
      </Title>
      <CompanyFormContent
        key={companyQuery.data.id}
        company={companyQuery.data}
        isBackgroundPaused={companyQuery.isPaused}
        refreshError={refreshError}
      />
    </Stack>
  )
}

export default CompanyFormPage
