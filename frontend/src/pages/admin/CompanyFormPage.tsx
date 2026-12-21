import { Title } from '@mantine/core'
import { useParams } from 'react-router'

function CompanyFormPage() {
  const { id } = useParams()
  return <Title order={1}>{id ? 'Tvrtka' : 'Nova tvrtka'}</Title>
}

export default CompanyFormPage
