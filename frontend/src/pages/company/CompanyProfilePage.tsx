import { useCompanyDraft } from '../../components/CompanyConflict'
import { phoneHref } from '../../utils/phone'
import {
  Alert,
  Box,
  Button,
  Card,
  Fieldset,
  Flex,
  Loader,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, type SubmitEvent, useEffect, useRef, useState } from 'react'
import { authKeys, type CurrentUser } from '../../api/auth'
import { catalogKeys } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  companyKeys,
  getCompanyProfile,
  updateCompanyProfile,
  type CompanyProfile,
  type CompanyProfileUpdate,
} from '../../api/company'
import { useAuth } from '../../auth/AuthContext'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import { UnsavedChanges } from '../../components/UnsavedChanges'
import styles from './CompanyProfilePage.module.css'

type EditableField = 'address' | 'email' | 'phone'
type FieldErrors = Partial<Record<EditableField, string>>
type Notice = { kind: 'success' | 'info'; message: string }

const editableFields: EditableField[] = ['address', 'email', 'phone']
const fieldLimits: Record<EditableField, number> = {
  address: 255,
  email: 254,
  phone: 30,
}
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function isUncertainOutcome(error: unknown) {
  return !(error instanceof ApiError) || error.status >= 500
}

function shouldRetryLoad(failureCount: number, error: unknown) {
  return failureCount < 3 && !(error instanceof ApiError && error.status < 500)
}

function validateValues(values: Record<EditableField, string>): FieldErrors {
  const errors: FieldErrors = {}
  for (const field of editableFields) {
    const value = values[field]
    if (!value) {
      errors[field] = 'Ovo polje ne smije biti prazno.'
    } else if (value.length > fieldLimits[field]) {
      errors[field] = `Unesite najviše ${fieldLimits[field]} znakova.`
    } else if (field === 'phone' && !phoneHref(value)) {
      errors.phone = 'Unesite telefonski broj, npr. +385 52 123 456.'
    } else if (field === 'email' && !emailPattern.test(value)) {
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
    if (editableFields.includes(field as EditableField)) {
      fieldErrors[field as EditableField] = messages.join(' ')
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

function CompanyProfileForm({
  userId,
  profile,
  isBackgroundPaused,
  refreshError,
}: {
  userId?: number
  profile: CompanyProfile
  isBackgroundPaused: boolean
  refreshError: ReactNode
}) {
  const queryClient = useQueryClient()
  const formRef = useRef<HTMLFormElement>(null)
  const formErrorRef = useRef<HTMLDivElement>(null)
  const noticeRef = useRef<HTMLDivElement>(null)
  const handledErrorSeqRef = useRef(0)
  const handledNoticeSeqRef = useRef(0)

  const { draft, original, reset, change, dirty, conflict, handleConflict } =
    useCompanyDraft<EditableField>(profile)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [formErrorIsOffline, setFormErrorIsOffline] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [errorSeq, setErrorSeq] = useState(0)
  const [noticeSeq, setNoticeSeq] = useState(0)

  const { mutate, isPending } = useMutation({
    mutationFn: updateCompanyProfile,
    networkMode: 'always',
    retry: false,
    onMutate: () => ({
      expectedUserId: userId,
      expectedCompanyId: profile.id,
    }),
    onSuccess: (updated, _variables, context) => {
      void queryClient.invalidateQueries({ queryKey: catalogKeys.all })
      const currentUser = queryClient.getQueryData<CurrentUser | null>(authKeys.me())
      const currentProfile = queryClient.getQueryData<CompanyProfile>(companyKeys.profile())
      const sameUser =
        context?.expectedUserId !== undefined && currentUser?.id === context.expectedUserId
      const sameCompany =
        context?.expectedCompanyId !== undefined &&
        updated.id === context.expectedCompanyId &&
        currentProfile?.id === context.expectedCompanyId
      if (!sameUser || !sameCompany) {
        setFormError(
          'Ne možemo potvrditi spremanje za ovu tvrtku. Provjerite prijavu i osvježite stranicu.',
        )
        setErrorSeq((n) => n + 1)
        return
      }

      void queryClient.cancelQueries({ queryKey: companyKeys.profile() })
      queryClient.setQueryData(companyKeys.profile(), updated)
      reset()
      setNotice({ kind: 'success', message: 'Promjene su spremljene.' })
      setNoticeSeq((n) => n + 1)
    },
    onError: (error, _variables, context) => {
      if (isUncertainOutcome(error)) {
        void queryClient.invalidateQueries({ queryKey: catalogKeys.all })
        const currentUser = queryClient.getQueryData<CurrentUser | null>(authKeys.me())
        if (context?.expectedUserId !== undefined && currentUser?.id === context.expectedUserId) {
          void queryClient.invalidateQueries({ queryKey: companyKeys.profile() })
        }
      }
    },
  })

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

  const address = draft.address ?? profile.address
  const email = draft.email ?? profile.email
  const phone = draft.phone ?? profile.phone

  function handleChange(field: EditableField, value: string) {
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

    const values: Record<EditableField, string> = {
      address: address.trim(),
      email: email.trim(),
      phone: phone.trim(),
    }

    const errors = validateValues(values)
    setFieldErrors(errors)
    setFormError(null)
    setFormErrorIsOffline(false)
    setNotice(null)

    if (Object.keys(errors).length > 0) {
      setErrorSeq((n) => n + 1)
      return
    }

    const patch: CompanyProfileUpdate = {}
    for (const field of editableFields) {
      if (values[field] !== original[field] && draft[field] !== undefined) {
        patch[field] = values[field]
      }
    }

    if (Object.keys(patch).length === 0) {
      reset()
      setNotice({ kind: 'info', message: 'Nema izmjena za spremanje.' })
      setNoticeSeq((n) => n + 1)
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

    mutate(
      { data: patch, original },
      {
        onError: (error) => {
          if (handleConflict(error)) {
            void queryClient.invalidateQueries({ queryKey: companyKeys.profile() })
            return
          }
          if (error instanceof ApiError && error.status === 400) {
            const mapped = mapServerErrors(error)
            setFieldErrors(mapped.fieldErrors)
            setFormError(mapped.generalError)
          } else if (error instanceof ApiError && error.status === 403) {
            setFieldErrors({})
            setFormError(
              error.code !== 'error' && error.message
                ? error.message
                : 'Nemate dopuštenje za izmjenu podataka tvrtke.',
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
        },
      },
    )
  }

  return (
    <Stack gap="md">
      <Text size="sm" c="dimmed">
        <a href={'/tvrtke/' + profile.id} target="_blank" rel="noopener noreferrer">
          Pogledaj javni profil u novoj kartici
        </a>{' '}
        · Polja označena zvjezdicom (*) obvezna su.
      </Text>
      <UnsavedChanges
        isDirty={() =>
          !isPending &&
          (address !== profile.address || email !== profile.email || phone !== profile.phone)
        }
      />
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
        </Alert>
      )}
      {conflict}
      {formError && (
        <Alert ref={formErrorRef} tabIndex={-1} color="red" role="alert">
          {formError}
        </Alert>
      )}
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
                <SimpleGrid cols={{ base: 1, sm: 2 }}>
                  <TextInput
                    label="Naziv tvrtke"
                    description="Naziv ažurira administrator."
                    inputWrapperOrder={['label', 'input', 'description', 'error']}
                    value={profile.name}
                    readOnly
                  />
                  <TextInput
                    label="OIB"
                    value={profile.oib}
                    readOnly
                    description="OIB ažurira administrator."
                    inputWrapperOrder={['label', 'input', 'description', 'error']}
                  />
                </SimpleGrid>
                <TextInput
                  name="address"
                  label="Adresa"
                  required
                  autoComplete="street-address"
                  value={address}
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
                    value={email}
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
                    value={phone}
                    onChange={(event) => handleChange('phone', event.currentTarget.value)}
                    error={fieldErrors.phone}
                  />
                </SimpleGrid>
              </Stack>
            </Card>
            <Flex direction={{ base: 'column-reverse', sm: 'row' }} justify="flex-end" gap="sm">
              <Button
                variant="default"
                type="button"
                disabled={!dirty && !conflict}
                onClick={() => {
                  reset()
                  setFieldErrors({})
                  setFormError(null)
                  setNotice(null)
                }}
              >
                Odustani
              </Button>
              <Button
                type="submit"
                disabled={Boolean(conflict) || !dirty}
                leftSection={isPending && <Loader size="xs" color="currentColor" />}
                aria-busy={isPending}
              >
                {isPending ? 'Spremanje…' : 'Spremi promjene'}
              </Button>
            </Flex>
          </Stack>
        </Fieldset>
      </Box>
    </Stack>
  )
}

function CompanyProfilePage() {
  const { user } = useAuth()
  const profileQuery = useQuery({
    queryKey: companyKeys.profile(),
    queryFn: ({ signal }) => getCompanyProfile(signal),
    refetchOnWindowFocus: false,
    retry: shouldRetryLoad,
  })

  const isAuthError =
    profileQuery.error instanceof ApiError && [401, 403].includes(profileQuery.error.status)

  let content: ReactNode
  if (isAuthError) {
    const status = (profileQuery.error as ApiError).status
    content = (
      <LoadError
        message={status === 403 ? 'Nemate pristup podacima tvrtke.' : undefined}
        pending={profileQuery.isFetching}
        retry={() => void profileQuery.refetch()}
      />
    )
  } else if (!profileQuery.data) {
    if (profileQuery.isPaused) {
      content = <PausedLoad />
    } else if (profileQuery.isError) {
      content = (
        <LoadError pending={profileQuery.isFetching} retry={() => void profileQuery.refetch()} />
      )
    } else {
      content = <PageLoader />
    }
  } else {
    const refreshError = profileQuery.isError ? (
      <LoadError
        message="Podatke nije moguće osvježiti. Prikazani su posljednji učitani podaci."
        pending={profileQuery.isFetching}
        retry={() => void profileQuery.refetch()}
      />
    ) : null
    content = (
      <CompanyProfileForm
        key={`${user?.id ?? ''}-${profileQuery.data.id}`}
        userId={user?.id}
        profile={profileQuery.data}
        isBackgroundPaused={profileQuery.isPaused}
        refreshError={refreshError}
      />
    )
  }

  return (
    <Stack gap="md" maw={840}>
      <Title order={1}>Podaci o tvrtki</Title>
      {content}
    </Stack>
  )
}

export default CompanyProfilePage
