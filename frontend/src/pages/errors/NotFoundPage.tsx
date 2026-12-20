import { Button, EmptyState } from '@mantine/core'
import { IconMapQuestion } from '@tabler/icons-react'
import { Link } from 'react-router'
import PageTitle from '../../layouts/PageTitle'

function NotFoundPage() {
  return (
    <>
      <PageTitle title="Stranica ne postoji" />
      <EmptyState mt="xl" icon={<IconMapQuestion aria-hidden />}>
        <EmptyState.Title order={1}>Stranica ne postoji</EmptyState.Title>
        <EmptyState.Description>
          Provjerite adresu ili se vratite na početnu stranicu.
        </EmptyState.Description>
        <Button component={Link} to="/">
          Na početnu
        </Button>
      </EmptyState>
    </>
  )
}

export default NotFoundPage
