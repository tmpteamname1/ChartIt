import { Alert, Group, Loader, Text } from '@mantine/core'
import { useSyncExternalStore } from 'react'

function subscribeOnline(onChange: () => void) {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

function useOnline() {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  )
}

export function PausedLoad() {
  return (
    <Alert role="status" color="orange">
      Nema internetske veze. Učitavanje će se nastaviti kad se veza obnovi.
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
