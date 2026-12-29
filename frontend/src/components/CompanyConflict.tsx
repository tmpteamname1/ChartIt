import { Alert, Button, Group, Stack, Text } from '@mantine/core'
import { useState } from 'react'
import { ApiError } from '../api/client'
import type { CompanyInput } from '../api/platform'

const labels = { name: 'Naziv', oib: 'OIB', address: 'Adresa', email: 'E-pošta', phone: 'Telefon' }

export function useCompanyDraft<K extends keyof CompanyInput>(saved: Pick<CompanyInput, K> | null) {
  type Fields = Partial<Record<K, string>>
  const [draft, setDraft] = useState<Fields>({})
  const [original, setOriginal] = useState<Fields>({})
  const [conflicts, setConflicts] = useState<Fields>({})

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
    setConflicts(error.data.current as Fields)
    return true
  }

  const fields = Object.keys(conflicts) as K[]
  const conflict = fields.length > 0 && (
    <Alert color="orange" role="alert" title="Netko je u međuvremenu izmijenio iste podatke.">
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
