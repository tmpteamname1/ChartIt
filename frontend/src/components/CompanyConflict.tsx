import { Alert, Button, Group, Stack, Text } from '@mantine/core'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client'
import type { CompanyInput } from '../api/platform'

const labels = { name: 'Naziv', oib: 'OIB', address: 'Adresa', email: 'E-pošta', phone: 'Telefon' }

export function useCompanyDraft<K extends keyof CompanyInput>(saved: Pick<CompanyInput, K> | null) {
  type Fields = Partial<Record<K, string>>
  const [draft, setDraft] = useState<Fields>({})
  const [original, setOriginal] = useState<Fields>({})
  const [conflicts, setConflicts] = useState<Fields>({})
  const [conflictSeq, setConflictSeq] = useState(0)
  const conflictRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (conflictSeq === 0) return
    conflictRef.current?.focus({ preventScroll: true })
    conflictRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [conflictSeq])

  function change(field: K, value: string) {
    setDraft((prev) => ({ ...prev, [field]: value }))
    if (saved) setOriginal((prev) => ({ ...prev, [field]: prev[field] ?? saved[field] }))
  }

  function reset() {
    setDraft({})
    setOriginal({})
    setConflicts({})
  }

  function handleConflict(error: unknown) {
    if (!(error instanceof ApiError) || error.code !== 'company_changed') return false
    const current = error.data.current
    if (!current || typeof current !== 'object' || Array.isArray(current)) return false
    if (Object.keys(current).length === 0) return false
    setConflicts(current as Fields)
    setConflictSeq((seq) => seq + 1)
    return true
  }

  const fields = Object.keys(conflicts) as K[]
  const conflict = fields.length > 0 && (
    <Alert
      ref={conflictRef}
      tabIndex={-1}
      color="orange"
      role="alert"
      title="Netko je u međuvremenu izmijenio iste podatke."
    >
      <Stack gap="xs" style={{ overflowWrap: 'anywhere' }}>
        {fields.map((field) => (
          <Text key={field}>
            {labels[field]} · Spremljeno: {conflicts[field]} · Vaš unos: {draft[field]}
          </Text>
        ))}
        <Group>
          <Button
            type="button"
            variant="default"
            onClick={() => {
              setDraft((prev) => ({ ...prev, ...conflicts }))
              setOriginal((prev) => ({ ...prev, ...conflicts }))
              setConflicts({})
            }}
          >
            Preuzmi spremljeno
          </Button>
          <Button
            type="button"
            onClick={() => {
              setOriginal((prev) => ({ ...prev, ...conflicts }))
              setConflicts({})
            }}
          >
            Zadrži moj unos za spremanje
          </Button>
        </Group>
      </Stack>
    </Alert>
  )
  const dirty = (Object.keys(draft) as K[]).some(
    (field) => draft[field]?.trim() !== original[field],
  )
  return { draft, original, reset, change, dirty, conflict, handleConflict }
}
