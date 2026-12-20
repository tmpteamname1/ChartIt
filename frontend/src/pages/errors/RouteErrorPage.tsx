import { Button, EmptyState } from '@mantine/core'
import { IconAlertTriangle } from '@tabler/icons-react'
import PageTitle from '../../layouts/PageTitle'

// Last resort when a page crashes while rendering; shown without the layout, which may be what failed.
function RouteErrorPage() {
  return (
    <>
      <PageTitle title="Nešto je pošlo po zlu" />
      <EmptyState mt="xl" icon={<IconAlertTriangle aria-hidden />} color="red">
        <EmptyState.Title order={1}>Nešto je pošlo po zlu</EmptyState.Title>
        <EmptyState.Description>
          Došlo je do neočekivane greške. Pokušajte ponovno učitati stranicu.
        </EmptyState.Description>
        <EmptyState.Actions>
          <Button onClick={() => window.location.reload()}>Učitaj ponovno</Button>
          <Button variant="light" component="a" href="/">
            Na početnu
          </Button>
        </EmptyState.Actions>
      </EmptyState>
    </>
  )
}

export default RouteErrorPage
