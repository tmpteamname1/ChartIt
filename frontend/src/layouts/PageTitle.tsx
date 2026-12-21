import { useDocumentTitle } from '@mantine/hooks'
import { skipToken, useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router'
import { ApiError } from '../api/client'
import { catalogKeys, type NamedRef } from '../api/catalog'

export default function PageTitle({ title }: { title: string }) {
  useDocumentTitle(`${title} – ChartIt`)
  return null
}

// The detail page owns the request. Observe its existing cache entry without fetching.
export function CatalogTitle({ kind }: { kind: 'vessel' | 'company' }) {
  const { id } = useParams()
  const numericId = Number(id)
  const { data, error } = useQuery<NamedRef>({
    queryKey: catalogKeys[kind](numericId),
    queryFn: skipToken,
  })
  const fallback = kind === 'vessel' ? 'Detalji plovila' : 'Podaci o tvrtki'
  // Match the detail routes even if an invalid address aliases a cached numeric ID.
  const valid =
    (kind === 'vessel' ? /^[1-9]\d*$/.test(id ?? '') : /^\d+$/.test(id ?? '')) &&
    Number.isSafeInteger(numericId) &&
    numericId > 0
  const missing = error instanceof ApiError && error.status === 404
  return <PageTitle title={valid && !missing && data?.name ? data.name : fallback} />
}
