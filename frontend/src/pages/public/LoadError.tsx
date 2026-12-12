import { Alert, Button, Stack } from '@mantine/core'

export function LoadError({ retry, pending }: { retry: () => void; pending?: boolean }) {
  return (
    <Alert color="red" role="alert">
      <Stack gap="xs" align="start">
        Podatke nije moguće učitati. Pokušajte ponovno kasnije.
        <Button size="md" mih={44} loading={pending} variant="light" onClick={() => retry()}>
          Pokušaj ponovno
        </Button>
      </Stack>
    </Alert>
  )
}
