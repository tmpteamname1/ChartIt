import { Alert, Group, Loader, Text } from '@mantine/core'
import { useOnline } from '../utils/useOnline'

export function PausedLoad({ previousResults = false }: { previousResults?: boolean }) {
  return (
    <Alert role="status" color="orange">
      {previousResults
        ? 'Nema internetske veze. Prikazani su prethodni rezultati. Novi će se učitati kad se veza obnovi.'
        : 'Nema internetske veze. Učitavanje će se nastaviti kad se veza obnovi.'}
    </Alert>
  )
}

// U-01: loading the whole page; the header and menu stay usable (docs/dizajn/58).
function PageLoader() {
  const online = useOnline()
  if (!online) return <PausedLoad />

  return (
    <Group gap="xs" role="status" mt="xl">
      <Loader size="sm" />
      <Text c="dimmed">Učitavanje podataka…</Text>
    </Group>
  )
}

export default PageLoader
