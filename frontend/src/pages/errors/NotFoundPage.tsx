import { EmptyState } from '@mantine/core'
import { IconMapQuestion } from '@tabler/icons-react'
import RecoveryLink from './RecoveryLink'
import PageTitle from '../../layouts/PageTitle'

function NotFoundPage() {
  return (
    <>
      <PageTitle title="Stranica ne postoji" />
      <EmptyState mt="xl" icon={<IconMapQuestion aria-hidden />}>
        <EmptyState.Title order={1}>Stranica ne postoji</EmptyState.Title>
        <EmptyState.Description>
          Na ovoj adresi nema stranice. Provjerite adresu ili nastavite na dostupnom popisu.
        </EmptyState.Description>
        <RecoveryLink />
      </EmptyState>
    </>
  )
}

export default NotFoundPage
