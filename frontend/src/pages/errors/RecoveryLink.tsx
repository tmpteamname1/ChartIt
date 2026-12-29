import { Button } from '@mantine/core'
import { Link } from 'react-router'
import { useAuth } from '../../auth/AuthContext'

export default function RecoveryLink() {
  const { user } = useAuth()
  const [to, label] =
    user?.role === 'ADMINISTRATOR'
      ? ['/administracija/tvrtke', 'Na popis tvrtki']
      : user?.role === 'VLASNIK' || user?.role === 'DJELATNIK'
        ? ['/tvrtka/raspored', 'Na raspored']
        : user?.role === 'KORISNIK'
          ? ['/moje-rezervacije', 'Moje rezervacije']
          : ['/', 'Na pretragu plovila']
  return (
    <Button component={Link} to={to}>
      {label}
    </Button>
  )
}
