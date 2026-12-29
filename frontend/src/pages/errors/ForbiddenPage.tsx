import { EmptyState } from '@mantine/core'
import { IconLock } from '@tabler/icons-react'
import RecoveryLink from './RecoveryLink'
import PageTitle from '../../layouts/PageTitle'

function ForbiddenPage() {
  return (
    <>
      <PageTitle title="Nemate pristup" />
      <EmptyState mt="xl" icon={<IconLock aria-hidden />}>
        <EmptyState.Title order={1}>Nemate pristup</EmptyState.Title>
        <EmptyState.Description>
          Ova stranica nije dostupna vašoj korisničkoj ulozi.
        </EmptyState.Description>
        <RecoveryLink />
      </EmptyState>
    </>
  )
}

export default ForbiddenPage
