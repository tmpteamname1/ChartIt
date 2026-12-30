import { Button, Card, Stack, Text, Title } from '@mantine/core'
import { IconArrowLeft, IconInfoCircle } from '@tabler/icons-react'
import { Link } from 'react-router'

const destinations = {
  search: ['/', 'Natrag na pretragu'],
  fleet: ['/tvrtka/flota', 'Natrag na flotu'],
  requests: ['/tvrtka/zahtjevi', 'Natrag na zahtjeve'],
  reservations: ['/tvrtka/rezervacije', 'Natrag na rezervacije tvrtke'],
}

// Keep the existing route and role guard until the corresponding screen is ready.
export function UnavailablePage({
  title,
  back,
}: {
  title: string
  back: keyof typeof destinations
}) {
  const [to, label] = destinations[back]
  return (
    <Stack gap="lg">
      <Title order={1}>{title}</Title>
      <Card p="lg">
        <Stack align="flex-start" gap="sm">
          <IconInfoCircle size={32} color="var(--mantine-color-blue-7)" aria-hidden />
          <Text fw={600}>Ova stranica još nije dostupna.</Text>
          <Button
            component={Link}
            to={to}
            variant="light"
            leftSection={<IconArrowLeft size={18} aria-hidden />}
          >
            {label}
          </Button>
        </Stack>
      </Card>
    </Stack>
  )
}
