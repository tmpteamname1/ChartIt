import { Alert, Button, Stack } from '@mantine/core'

export function LoadError({
  title,
  retry,
  pending,
  message = 'Podatke nije moguće učitati. Pokušajte ponovno kasnije.',
}: {
  title?: string
  retry: () => void
  pending?: boolean
  message?: string
}) {
  return (
    <Alert title={title} color="red" role="alert">
      <Stack gap="xs" align="start">
        {message}
        <Button type="button" loading={pending} variant="light" onClick={() => retry()}>
          Pokušaj ponovno
        </Button>
      </Stack>
    </Alert>
  )
}
