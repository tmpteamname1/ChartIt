import { Button, Container, EmptyState } from '@mantine/core'
import { IconAlertTriangle } from '@tabler/icons-react'
import PageTitle from '../../layouts/PageTitle'

// Last resort when a page crashes while rendering; shown without the layout, which may be what failed.
function RouteErrorPage() {
  return (
    <>
      <PageTitle title="Nešto je pošlo po zlu" />
      <Container component="main" size="sm" px="md" py="xl">
        <EmptyState icon={<IconAlertTriangle aria-hidden />} color="red">
          <EmptyState.Title order={1}>Nešto je pošlo po zlu</EmptyState.Title>
          <EmptyState.Description>
            Prikaz se nije učitao. Ako se greška ponovi, vratite se na početnu i provjerite
            spremljene podatke prije ponovnog slanja.
          </EmptyState.Description>
          <EmptyState.Actions style={{ justifyContent: 'center' }}>
            <Button onClick={() => window.location.reload()}>Učitaj ponovno</Button>
            <Button variant="light" component="a" href="/">
              Na početnu
            </Button>
          </EmptyState.Actions>
        </EmptyState>
      </Container>
    </>
  )
}

export default RouteErrorPage
