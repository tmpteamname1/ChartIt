import { UnavailablePage } from '../../components/UnavailablePage'
import { useParams } from 'react-router'

function CompanyFormPage() {
  const { id } = useParams()
  return <UnavailablePage title={id ? 'Tvrtka' : 'Nova tvrtka'} back="search" />
}

export default CompanyFormPage
