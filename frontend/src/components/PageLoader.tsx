import { Alert, Group, Loader, Text } from '@mantine/core'
import { useNetwork } from '@mantine/hooks'

export function PausedLoad() {
  return (
    <Alert role="status" color="orange">
      Nema internetske veze. Učitavanje će se nastaviti kad se veza obnovi.
    </Alert>
  )
}

// U-01: loading the whole page; the header and menu stay usable (docs/dizajn/58).
function PageLoader() {
  const { online } = useNetwork()
  if (!online) return <PausedLoad />

  return (
    <Group gap="xs" role="status" mt="xl">
      <Loader size="sm" />
      <Text c="dimmed">Učitavanje podataka...</Text>
    </Group>
  )
}

export default PageLoader
