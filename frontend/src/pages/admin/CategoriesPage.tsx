import {
  Alert,
  Button,
  Card,
  Fieldset,
  Group,
  Modal,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from '@mantine/core'
import { useFocusReturn } from '@mantine/hooks'
import { IconCircleCheck } from '@tabler/icons-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { catalogKeys } from '../../api/catalog'
import { ApiError } from '../../api/client'
import {
  createCategory,
  deleteCategory,
  getPlatformCategories,
  platformKeys,
  updateCategory,
  type PlatformCategory,
} from '../../api/platform'
import { useAuth } from '../../auth/AuthContext'
import { LoadError } from '../../components/LoadError'
import PageLoader, { PausedLoad } from '../../components/PageLoader'
import { useOnline } from '../../utils/useOnline'
import styles from './CategoriesPage.module.css'

const MAX_NAME_LENGTH = 100

type Dialog = { kind: 'add' } | { kind: 'edit' | 'delete'; category: PlatformCategory }

function validateCategoryName(value: string): string | null {
  if (!value) return 'Unesite naziv kategorije.'
  if (value.length > MAX_NAME_LENGTH) {
    return `Naziv kategorije može imati najviše ${MAX_NAME_LENGTH} znakova.`
  }
  return null
}

function mutationErrorMessage(error: unknown, online: boolean, fallback: string): string {
  if (!online) return 'Nema internetske veze. Pokušajte ponovno kad se veza obnovi.'
  if (error instanceof ApiError && error.status < 500 && error.code !== 'error') {
    return error.message
  }
  return fallback
}

function CategoriesContent({
  categories,
  refreshWarning,
}: {
  categories: PlatformCategory[]
  refreshWarning: ReactNode
}) {
  const queryClient = useQueryClient()
  const online = useOnline()

  const [dialog, setDialog] = useState<Dialog | null>(null)
  const dialogRef = useRef<Dialog | null>(null)
  useEffect(() => {
    dialogRef.current = dialog
  }, [dialog])
  const [editName, setEditName] = useState('')
  const [editClientError, setEditClientError] = useState<string | null>(null)
  const [editErrorSeq, setEditErrorSeq] = useState(0)
  const handledEditErrorSeq = useRef(0)
  const editInputRef = useRef<HTMLInputElement>(null)

  const [notice, setNotice] = useState<{ text: string; seq: number } | null>(null)
  const handledNoticeSeq = useRef(0)
  const noticeRef = useRef<HTMLDivElement>(null)
  const [checkNotFound, setCheckNotFound] = useState<string | null>(null)
  const checkNotFoundRef = useRef<HTMLDivElement>(null)

  useFocusReturn({ opened: dialog !== null, shouldReturnFocus: !notice })

  useEffect(() => {
    if (notice && notice.seq !== handledNoticeSeq.current) {
      handledNoticeSeq.current = notice.seq
      noticeRef.current?.focus()
    }
  }, [notice])

  useEffect(() => {
    if (checkNotFound) {
      checkNotFoundRef.current?.focus({ preventScroll: true })
    }
  }, [checkNotFound])

  useEffect(() => {
    if (editErrorSeq > 0 && editErrorSeq !== handledEditErrorSeq.current) {
      handledEditErrorSeq.current = editErrorSeq
      editInputRef.current?.focus()
    }
  }, [editErrorSeq])

  const showNotice = (text: string) => {
    setNotice((prev) => ({ text, seq: (prev?.seq ?? 0) + 1 }))
  }

  const [uncertain, setUncertain] = useState('')
  const [checking, setChecking] = useState(false)
  async function checkSaved(name: string) {
    if (checking) return
    setChecking(true)
    const key = platformKeys.categories()
    await queryClient.cancelQueries({ queryKey: key })
    try {
      const rows = await queryClient.fetchQuery({
        queryKey: key,
        queryFn: ({ signal }) => getPlatformCategories(signal),
        retry: false,
        networkMode: 'always',
      })
      const found = rows.find((row) => row.name.toLowerCase() === name.toLowerCase())
      if (found) {
        if (dialogRef.current?.kind === 'add') setDialog(null)
        setCheckNotFound(null)
        showNotice('Kategorija „' + found.name + '” nalazi se na popisu.')
        void queryClient.invalidateQueries({ queryKey: catalogKeys.categories() })
      } else if (dialogRef.current?.kind === 'add') {
        setEditClientError(
          'Kategorija nije pronađena na osvježenom popisu. Možete pokušati ponovno.',
        )
        setEditErrorSeq((seq) => seq + 1)
      } else {
        setCheckNotFound(name)
      }
      setUncertain('')
    } catch {
      setUncertain(name)
    } finally {
      setChecking(false)
    }
  }

  const updateMutation = useMutation({
    networkMode: 'always',
    mutationFn: ({ id, name }: { id?: number; name: string }) =>
      id === undefined ? createCategory({ name }) : updateCategory(id, { name }),
    onSuccess: async (updated, input) => {
      setDialog(null)
      setEditClientError(null)
      showNotice(
        input.id === undefined
          ? 'Kategorija je dodana („' + updated.name + '”).'
          : `Kategorija je ažurirana („${updated.name}”).`,
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: platformKeys.categories() }),
        queryClient.invalidateQueries({ queryKey: catalogKeys.all }),
      ])
    },
    onError: async (error, input) => {
      if (input.id === undefined && (!(error instanceof ApiError) || error.status >= 500)) {
        await checkSaved(input.name)
        return
      }
      if (error instanceof ApiError && error.errors?.name?.[0]) {
        setEditErrorSeq((seq) => seq + 1)
      }
    },
  })

  const deleteMutation = useMutation({
    networkMode: 'always',
    mutationFn: (category: PlatformCategory) => deleteCategory(category.id),
    onSuccess: async (_, deleted) => {
      setDialog(null)
      showNotice(`Kategorija „${deleted.name}” je obrisana.`)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: platformKeys.categories() }),
        queryClient.invalidateQueries({ queryKey: catalogKeys.categories() }),
      ])
    },
    onError: async (error) => {
      if (error instanceof ApiError && error.code === 'in_use') {
        await queryClient.invalidateQueries({ queryKey: platformKeys.categories() })
      }
    },
  })

  const dialogBusy = updateMutation.isPending || deleteMutation.isPending || checking

  const editServerFieldError =
    updateMutation.error instanceof ApiError
      ? (updateMutation.error.errors?.name?.[0] ?? null)
      : null
  const editGeneralError =
    updateMutation.error && !editServerFieldError
      ? mutationErrorMessage(
          updateMutation.error,
          online,
          'Promjenu nije moguće spremiti. Pokušajte ponovno.',
        )
      : null

  const deleteError = deleteMutation.error
    ? mutationErrorMessage(
        deleteMutation.error,
        online,
        'Kategoriju nije moguće obrisati. Pokušajte ponovno.',
      )
    : null

  function openDialog(next: Dialog | null) {
    if (dialogBusy) return
    updateMutation.reset()
    deleteMutation.reset()
    setEditClientError(null)
    if (next !== null) {
      setNotice(null)
      setCheckNotFound(null)
    }
    if (next?.kind === 'add') setEditName(uncertain)
    if (next?.kind === 'edit') {
      setEditName(next.category.name)
    }
    setDialog(next)
  }

  function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (
      !dialog ||
      dialog.kind === 'delete' ||
      updateMutation.isPending ||
      checking ||
      (dialog.kind === 'add' && uncertain)
    )
      return
    updateMutation.reset()
    const trimmed = editName.trim()
    const validationError = validateCategoryName(trimmed)
    if (validationError) {
      setEditClientError(validationError)
      setEditErrorSeq((seq) => seq + 1)
      return
    }
    setEditClientError(null)
    if (dialog.kind === 'add') {
      updateMutation.mutate({ name: trimmed })
      return
    }
    if (trimmed === dialog.category.name) {
      openDialog(null)
      return
    }
    updateMutation.mutate({ id: dialog.category.id, name: trimmed })
  }

  function handleDeleteConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!dialog || dialog.kind !== 'delete' || deleteMutation.isPending) return
    deleteMutation.reset()
    deleteMutation.mutate(dialog.category)
  }

  return (
    <Stack gap="lg">
      <Title order={1}>Kategorije plovila</Title>

      {refreshWarning}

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

      <Button
        w="fit-content"
        mih={44}
        disabled={checking}
        onClick={() => openDialog({ kind: 'add' })}
      >
        Nova kategorija
      </Button>
      {checkNotFound && !dialog && (
        <Alert
          ref={checkNotFoundRef}
          tabIndex={-1}
          color="orange"
          role="alert"
          withCloseButton
          closeButtonLabel="Zatvori obavijest"
          onClose={() => setCheckNotFound(null)}
        >
          Kategorija „{checkNotFound}” nije pronađena na osvježenom popisu. Nije spremljena.
        </Alert>
      )}
      {uncertain && !dialog && (
        <Alert color="orange" role="alert">
          <Stack gap="xs">
            <Text>Ishod spremanja nije poznat.</Text>
            <Button
              type="button"
              w="fit-content"
              mih={44}
              loading={checking}
              onClick={() => void checkSaved(uncertain)}
            >
              Provjeri popis
            </Button>
          </Stack>
        </Alert>
      )}

      {categories.length === 0 ? (
        <Card>
          <Text c="gray.7">
            Nema dodanih kategorija. Dodajte prvu kategoriju odabirom „Nova kategorija”.
          </Text>
        </Card>
      ) : (
        <>
          <Card p={0} visibleFrom="sm">
            <Table verticalSpacing="sm" horizontalSpacing="md" highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Naziv</Table.Th>
                  <Table.Th>Broj plovila</Table.Th>
                  <Table.Th ta="right">Radnje</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {categories.map((category) => {
                  const inUse = category.vessel_count > 0
                  return (
                    <Table.Tr key={category.id}>
                      <Table.Td className={styles.wrap}>
                        <Text fw={500}>{category.name}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text>{category.vessel_count}</Text>
                        {inUse && (
                          <Text size="xs" c="gray.7">
                            Kategorija u uporabi ne može se obrisati.
                          </Text>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Group gap="xs" justify="flex-end" wrap="nowrap">
                          <Button
                            type="button"
                            variant="light"
                            mih={44}
                            disabled={checking}
                            onClick={() => openDialog({ kind: 'edit', category })}
                          >
                            Uredi
                          </Button>
                          {!inUse && (
                            <Button
                              type="button"
                              variant="light"
                              color="red"
                              mih={44}
                              className={styles.deleteButton}
                              disabled={checking}
                              onClick={() => openDialog({ kind: 'delete', category })}
                            >
                              Obriši
                            </Button>
                          )}
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  )
                })}
              </Table.Tbody>
            </Table>
          </Card>

          <Stack gap="sm" hiddenFrom="sm">
            {categories.map((category) => {
              const inUse = category.vessel_count > 0
              return (
                <Card key={category.id}>
                  <Stack gap="xs">
                    <Text fw={600} className={styles.wrap}>
                      {category.name}
                    </Text>
                    <Text size="sm" c="gray.7">
                      Plovila: {category.vessel_count}
                    </Text>
                    {inUse && (
                      <Text size="xs" c="gray.7">
                        Kategorija u uporabi ne može se obrisati.
                      </Text>
                    )}
                    <Group gap="xs" grow>
                      <Button
                        type="button"
                        variant="light"
                        mih={44}
                        disabled={checking}
                        onClick={() => openDialog({ kind: 'edit', category })}
                      >
                        Uredi
                      </Button>
                      {!inUse && (
                        <Button
                          type="button"
                          variant="light"
                          color="red"
                          mih={44}
                          className={styles.deleteButton}
                          disabled={checking}
                          onClick={() => openDialog({ kind: 'delete', category })}
                        >
                          Obriši
                        </Button>
                      )}
                    </Group>
                  </Stack>
                </Card>
              )
            })}
          </Stack>
        </>
      )}

      {dialog && dialog.kind !== 'delete' && (
        <Modal
          opened
          onClose={() => openDialog(null)}
          title={dialog.kind === 'add' ? 'Nova kategorija' : 'Izmjena kategorije'}
          classNames={{ title: styles.dialogTitle }}
          closeOnClickOutside={!dialogBusy}
          closeOnEscape={!dialogBusy}
          withCloseButton={!dialogBusy}
          closeButtonProps={{ 'aria-label': 'Zatvori dijalog', size: 44 }}
          returnFocus={false}
        >
          <form onSubmit={handleEditSubmit} noValidate className={styles.form}>
            <Fieldset variant="unstyled" disabled={updateMutation.isPending}>
              <Stack gap="md">
                {dialog.kind === 'edit' && (
                  <Text>
                    Promjena naziva vrijedi za sva povezana plovila. Broj plovila:{' '}
                    {dialog.category.vessel_count}.
                  </Text>
                )}
                {dialog.kind === 'add' && uncertain && (
                  <Alert color="orange" role="alert">
                    <Stack gap="xs">
                      <Text>Ishod spremanja nije poznat.</Text>
                      <Button
                        type="button"
                        w="fit-content"
                        mih={44}
                        loading={checking}
                        onClick={() => void checkSaved(uncertain)}
                      >
                        Provjeri popis
                      </Button>
                    </Stack>
                  </Alert>
                )}
                <TextInput
                  placeholder={dialog.kind === 'add' ? 'Unesite naziv nove kategorije' : undefined}
                  disabled={dialog.kind === 'add' && !!uncertain}
                  ref={editInputRef}
                  name="name"
                  label="Naziv"
                  required
                  maxLength={MAX_NAME_LENGTH}
                  data-autofocus
                  value={editName}
                  onChange={(event) => {
                    setEditName(event.currentTarget.value)
                    if (editClientError) setEditClientError(null)
                    if (editServerFieldError) updateMutation.reset()
                  }}
                  error={editClientError ?? editServerFieldError}
                />
                {editGeneralError && !uncertain && !editClientError && (
                  <Alert color="red" role="alert">
                    {editGeneralError}
                  </Alert>
                )}
                <Group justify="flex-end" gap="xs">
                  <Button type="button" variant="default" mih={44} onClick={() => openDialog(null)}>
                    Odustani
                  </Button>
                  <Button
                    type="submit"
                    mih={44}
                    disabled={dialog.kind === 'add' && !!uncertain}
                    loading={updateMutation.isPending}
                  >
                    {updateMutation.isPending
                      ? 'Spremanje…'
                      : dialog.kind === 'add'
                        ? 'Dodaj kategoriju'
                        : 'Spremi'}
                  </Button>
                </Group>
              </Stack>
            </Fieldset>
          </form>
        </Modal>
      )}

      {dialog?.kind === 'delete' && (
        <Modal
          opened
          onClose={() => openDialog(null)}
          title="Brisanje kategorije"
          classNames={{ title: styles.dialogTitle }}
          closeOnClickOutside={!dialogBusy}
          closeOnEscape={!dialogBusy}
          withCloseButton={!dialogBusy}
          closeButtonProps={{ 'aria-label': 'Zatvori dijalog', size: 44 }}
          returnFocus={false}
        >
          <form onSubmit={handleDeleteConfirm}>
            <Stack gap="md">
              <Text className={styles.wrap}>
                Obrisati kategoriju <strong>„{dialog.category.name}”</strong>?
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
                  onClick={() => openDialog(null)}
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

function CategoriesPage() {
  const { user } = useAuth()
  const categoriesQuery = useQuery({
    queryKey: platformKeys.categories(),
    queryFn: ({ signal }) => getPlatformCategories(signal),
    refetchOnWindowFocus: false,
    retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status < 500),
  })

  const denied =
    categoriesQuery.error instanceof ApiError && [401, 403].includes(categoriesQuery.error.status)

  const warning = categoriesQuery.isPaused ? (
    <PausedLoad previousResults={Boolean(categoriesQuery.data)} />
  ) : categoriesQuery.isError ? (
    <LoadError
      title="Kategorije plovila"
      message={
        categoriesQuery.data && !denied
          ? 'Podatke nije moguće osvježiti. Prikazani su posljednji učitani podaci.'
          : undefined
      }
      pending={categoriesQuery.isFetching}
      retry={() => void categoriesQuery.refetch()}
    />
  ) : null

  if (!categoriesQuery.data || denied) {
    return warning ?? <PageLoader />
  }

  return (
    <CategoriesContent key={user?.id} categories={categoriesQuery.data} refreshWarning={warning} />
  )
}

export default CategoriesPage
