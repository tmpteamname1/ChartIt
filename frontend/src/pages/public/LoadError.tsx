import { Alert, Button, Stack } from '@mantine/core'

export function LoadError({
  retry,
  pending,
  message = 'Podatke nije moguće učitati. Pokušajte ponovno kasnije.',
}: {
  retry: () => void
  pending?: boolean
  message?: string
}) {
  return (
    <Alert color="red" role="alert">
      <Stack gap="xs" align="start">
        {message}
        <Button size="md" mih={44} loading={pending} variant="light" onClick={() => retry()}>
          Pokušaj ponovno
        </Button>
      </Stack>
    </Alert>
  )
}
